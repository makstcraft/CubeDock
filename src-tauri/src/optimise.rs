//! Phase 3E: one-click "Optimise server".
//!
//! Only mods from the reviewed allowlist below are ever installed (approved by the owner on
//! 2026-11-28). Nothing is picked by Modrinth category or search. Each entry runs on the server
//! only and leaves gameplay unchanged with its default config. A dependency that isn't on the
//! allowlist blocks that item. Plugin servers get no plugins: every "lag" plugin reviewed
//! changes gameplay (removes items or mobs, stacks entities).
//!
//! Applying: server stopped → full backup → install the allowlisted mods (sha512) → memory
//! (optional) → gameplay settings (only those the user ticked) → start check → record what
//! was added in `<server>/.si/optimise.json`. If the start check fails, everything added is
//! taken back out. Undo removes only what this added (files whose hash still matches, memory
//! and settings still at the value it set). The world is never restored, so newer progress stays.

use crate::commands2::{safety_backup, spawn_job};
use crate::error::{AppError, Result};
use crate::modrinth;
use crate::process::Status;
use crate::state::AppState;
use crate::store::Instance;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, State};

type St<'a> = State<'a, Arc<AppState>>;

/// One reviewed optimisation mod.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Entry {
    /// Modrinth project id (not slug: ids never change).
    pub id: &'static str,
    pub title: &'static str,
    pub licence: &'static str,
    pub does: &'static str,
    /// Measuring tool, not an optimisation: offered, never ticked by default.
    pub optional: bool,
}

pub const FERRITECORE: Entry = Entry { id: "uXXizFIs", title: "FerriteCore", licence: "MIT", does: "Stores the same game data in less memory.", optional: false };
pub const LITHIUM: Entry = Entry { id: "gvQqBUqZ", title: "Lithium", licence: "LGPL-3.0", does: "Faster game code for physics, mob AI and block ticking. Its stated goal is to keep every vanilla mechanic exactly the same.", optional: false };
pub const KRYPTON: Entry = Entry { id: "fQEb0iXm", title: "Krypton", licence: "LGPL-3.0", does: "Faster networking code. It doesn't touch the game itself.", optional: false };
// ModernFix was removed 2026-11-28 (owner): it also changes bug behaviour, so it isn't a pure
// performance mod. Records that already list it are still undone from the record itself.
pub const SPARK: Entry = Entry { id: "l6YH9Als", title: "spark", licence: "GPL-3.0", does: "Measures what slows the server down (/spark profiler, /spark tps). It doesn't change anything itself.", optional: true };

/// The allowlist per software. Each mod is still checked live for this exact Minecraft version.
pub fn allowlist(software: &str) -> &'static [Entry] {
    match software {
        "Fabric" | "Quilt" => &[FERRITECORE, LITHIUM, KRYPTON, SPARK],
        "NeoForge" => &[FERRITECORE, LITHIUM, SPARK],
        "Forge" => &[FERRITECORE, SPARK],
        _ => &[],
    }
}

pub fn on_allowlist(software: &str, project_id: &str) -> bool { allowlist(software).iter().any(|e| e.id == project_id) }

/// Why this software gets no mods.
pub fn no_mods_reason(software: &str) -> Option<&'static str> {
    Some(match software {
        "Fabric" | "Quilt" | "NeoForge" | "Forge" => return None,
        "Paper" | "Purpur" | "Folia" => "This server software is already optimised. CubeDock found no plugin that makes it faster without changing gameplay (lag plugins remove items or mobs), so it adds none. Memory and the optional settings below still apply.",
        "Spigot" | "CraftBukkit" => "CubeDock found no plugin that makes this software faster without changing gameplay (lag plugins remove items or mobs), so it adds none. Paper is faster, but CubeDock never switches your server software. Memory and the optional settings below still apply.",
        "Velocity" => "Velocity is a proxy: it has no world to optimise. Only its memory can be checked.",
        "Vanilla" => "Plain Minecraft can't load mods or plugins, so nothing can be added. CubeDock never switches your server software. Memory and the optional settings below still apply.",
        _ => "CubeDock can't tell what this server software loads, so it adds nothing. Memory and the optional settings below still apply.",
    })
}

// ---------- memory -------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryAdvice {
    pub current_mb: u32,
    pub recommended_mb: u32,
    /// Most this PC can give without starving Windows.
    pub cap_mb: u32,
    /// True when the plan proposes a change.
    pub change: bool,
    pub reason: String,
}

/// A guideline, not a measurement: a base per software type, plus a little per player slot
/// over 5. Kept under the PC's memory minus 4 GB for Windows.
pub fn memory_advice(software: &str, current_mb: u32, max_players: u32, total_mb: u64) -> MemoryAdvice {
    let base: u32 = match software {
        "Velocity" => 512,
        "Fabric" | "Quilt" | "Forge" | "NeoForge" => 4096,
        _ => 2048,
    };
    let per = if software == "Velocity" { 0 } else { 128 };
    let want = base + max_players.saturating_sub(5).min(100) * per;
    let want = want.div_ceil(512) * 512;
    let cap = ((total_mb.saturating_sub(4096)) as u32 / 512 * 512).max(1024);
    let rec = want.min(cap);
    let (change, reason) = if current_mb > cap {
        (true, format!("The server may use more than this PC can spare. Windows needs about 4 GB of its {} GB.", total_mb / 1024))
    } else if current_mb + 512 <= rec {
        (true, format!("A guideline for {software} with up to {max_players} players is about {:.1} GB. Too little memory makes the server pause to free it.", rec as f32 / 1024.0))
    } else {
        (false, "The current memory is enough for this software and player limit.".to_string())
    };
    let reason = if want > cap && change { format!("{reason} This PC can't spare the full {:.1} GB, so the plan stays at {:.1} GB.", want as f32 / 1024.0, cap as f32 / 1024.0) } else { reason };
    MemoryAdvice { current_mb, recommended_mb: if change { rec } else { current_mb }, cap_mb: cap, change, reason }
}

// ---------- settings that change gameplay --------------------------------------------------

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GameplaySetting {
    pub key: String,
    pub label: String,
    pub current: String,
    pub suggested: String,
    pub effect: String,
}

/// Lower distances only when they are above the suggestion. Never ticked by default.
pub fn gameplay_settings(props: &[(String, String)]) -> Vec<GameplaySetting> {
    let get = |k: &str, d: u32| props.iter().find(|(a, _)| a == k).and_then(|(_, v)| v.trim().parse::<u32>().ok()).unwrap_or(d);
    let mut out = vec![];
    let view = get("view-distance", 10);
    if view > 8 {
        out.push(GameplaySetting { key: "view-distance".into(), label: "View distance".into(), current: view.to_string(), suggested: "8".into(),
            effect: "Players see fewer chunks around them, so far-away land appears later.".into() });
    }
    let sim = get("simulation-distance", 10);
    if sim > 6 {
        out.push(GameplaySetting { key: "simulation-distance".into(), label: "Simulation distance".into(), current: sim.to_string(), suggested: "6".into(),
            effect: "Crops, mobs, redstone and farms only work closer to players. Farms built far from where players stand may stop.".into() });
    }
    out
}

// ---------- the record of what was applied -----------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AddedMod { pub project_id: String, pub title: String, pub file_name: String, pub sha512: String }

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PropChange { pub key: String, pub before: Option<String>, pub after: String }

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemChange { pub before: u32, pub after: u32 }

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    pub schema: u32,
    pub applied_at: String,
    pub mods: Vec<AddedMod>,
    #[serde(default)]
    pub memory: Option<MemChange>,
    #[serde(default)]
    pub props: Vec<PropChange>,
    /// "ok", "skipped: …" or "failed: …".
    #[serde(default)]
    pub check: String,
}

fn record_path(dir: &Path) -> PathBuf { dir.join(".si").join("optimise.json") }
pub fn load_applied(dir: &Path) -> Option<Applied> { std::fs::read(record_path(dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()) }
fn save_applied(dir: &Path, a: &Applied) -> Result<()> {
    std::fs::create_dir_all(dir.join(".si"))?;
    crate::fsx::atomic_write_json(&record_path(dir), a)
}

/// Merge a new apply into an earlier record, so Undo still covers both.
pub fn merge(old: Option<Applied>, new: Applied) -> Applied {
    let Some(mut o) = old else { return new };
    for m in new.mods { if !o.mods.iter().any(|x| x.file_name == m.file_name) { o.mods.push(m); } }
    o.memory = match (o.memory, new.memory) { (Some(a), Some(b)) => Some(MemChange { before: a.before, after: b.after }), (a, b) => b.or(a) };
    for p in new.props {
        match o.props.iter_mut().find(|x| x.key == p.key) { Some(x) => x.after = p.after, None => o.props.push(p) }
    }
    o.applied_at = new.applied_at;
    o.check = new.check;
    o
}

// ---------- plan ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanItem {
    pub project_id: String,
    pub title: String,
    pub licence: String,
    pub does: String,
    pub optional: bool,
    /// "add", "installed", "no-version", "conflict", "blocked".
    pub state: String,
    pub note: Option<String>,
    pub version_number: Option<String>,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub software: String,
    pub mc_version: String,
    pub max_players: u32,
    pub total_mb: u64,
    pub cpu_threads: usize,
    pub running: bool,
    pub eula: bool,
    pub no_mods_reason: Option<String>,
    pub items: Vec<PlanItem>,
    pub memory: MemoryAdvice,
    pub gameplay: Vec<GameplaySetting>,
    pub has_properties: bool,
    pub applied: Option<Applied>,
}

/// Classify one allowlisted entry from Modrinth's answer (pure, for tests).
pub fn classify(software: &str, e: &Entry, r: std::result::Result<Vec<modrinth::Pick>, AppError>) -> (PlanItem, Vec<modrinth::Pick>) {
    let mut item = PlanItem { project_id: e.id.into(), title: e.title.into(), licence: e.licence.into(), does: e.does.into(), optional: e.optional,
        state: "add".into(), note: None, version_number: None, size: 0 };
    match r {
        Ok(picks) => {
            if let Some(p) = picks.iter().find(|p| !on_allowlist(software, &p.project_id)) {
                item.state = "blocked".into();
                item.note = Some(format!("It needs {}, which isn't on CubeDock's reviewed list, so it's left out.", p.title));
                return (item, vec![]);
            }
            if let Some(p) = picks.iter().find(|p| p.version_type != "release") {
                item.state = "no-version".into();
                item.note = Some(format!("Only a test version ({}) exists for this Minecraft version, so it's left out.", p.version_number));
                return (item, vec![]);
            }
            if let Some(p) = picks.iter().find(|p| p.project_id == e.id) { item.version_number = Some(p.version_number.clone()); }
            item.size = picks.iter().map(|p| p.size).sum();
            (item, picks)
        }
        Err(AppError::Busy(_)) => { item.state = "installed".into(); item.note = Some("Already installed. Undo won't remove it.".into()); (item, vec![]) }
        Err(AppError::NotFound(_)) => { item.state = "no-version".into(); item.note = Some("No release for this Minecraft version yet.".into()); (item, vec![]) }
        Err(AppError::Invalid(m)) => { item.state = "conflict".into(); item.note = Some(m); (item, vec![]) }
        Err(e) => { item.state = "no-version".into(); item.note = Some(format!("Couldn't check: {e}")); (item, vec![]) }
    }
}

async fn build_plan(st: &AppState, id: &str) -> Result<(Plan, Vec<(String, Vec<modrinth::Pick>)>)> {
    let (dir, i) = st.instance(id)?;
    let running = !matches!(st.procs.snapshot(id).await.status, Status::Stopped | Status::Crashed);
    let have = modrinth::load_records(&dir).items;
    let mut items = vec![];
    let mut picks = vec![];
    for e in allowlist(&i.software) {
        let r = modrinth::plan(&st.http, &i.software, &i.mc_version, e.id, &have).await;
        if let Err(AppError::Network { .. }) = &r { return Err(r.err().unwrap()); }
        let (item, p) = classify(&i.software, e, r);
        if item.state == "add" { picks.push((e.id.to_string(), p)); }
        items.push(item);
    }
    let props_text = std::fs::read_to_string(dir.join("server.properties")).ok();
    let has_properties = props_text.is_some() && i.software != "Velocity";
    let gameplay = props_text.filter(|_| has_properties).map(|t| gameplay_settings(&crate::properties::parse(&t))).unwrap_or_default();
    let threads = { let mut s = st.sys.lock().unwrap(); s.refresh_cpu_list(sysinfo::CpuRefreshKind::nothing()); s.cpus().len().max(1) };
    let total = crate::platform::memory().total_mb;
    Ok((Plan {
        software: i.software.clone(), mc_version: i.mc_version.clone(), max_players: i.max_players, total_mb: total, cpu_threads: threads,
        running, eula: crate::updater::eula_ok(&dir, &i), no_mods_reason: no_mods_reason(&i.software).map(String::from), items,
        memory: memory_advice(&i.software, i.ram_mb, i.max_players, total), gameplay, has_properties, applied: load_applied(&dir),
    }, picks))
}

#[tauri::command]
pub async fn optimise_plan(st: St<'_>, id: String) -> Result<Plan> { Ok(build_plan(&st, &id).await?.0) }

// ---------- apply and undo -----------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    /// Allowlisted project ids the user kept ticked.
    pub mods: Vec<String>,
    pub memory: bool,
    /// Gameplay setting keys the user ticked (never ticked by default).
    pub gameplay: Vec<String>,
}

fn set_props(dir: &Path, pairs: &[(&str, String)]) -> Result<()> {
    let p = dir.join("server.properties");
    let text = std::fs::read_to_string(&p)?;
    crate::fsx::atomic_write(&p, crate::props::set_values(&text, pairs).as_bytes())
}

/// Take out what `a` added: files whose hash still matches, memory and settings still at the
/// value it set. Returns what was kept because it changed since.
pub fn undo_record(dir: &Path, software: &str, a: &Applied) -> Result<Vec<String>> {
    let mut kept = vec![];
    for m in &a.mods {
        // A file that's already gone needs nothing.
        if let Ok((path, _)) = modrinth::file_on_disk(dir, software, &m.file_name) {
            if modrinth::sha512_file(&path).ok().as_deref() == Some(m.sha512.as_str()) { modrinth::remove(dir, software, &m.file_name)?; }
            else { kept.push(format!("{} (the file changed since, so it was left)", m.title)); }
        }
    }
    if let Some(mc) = &a.memory {
        let mut i: Instance = crate::store::load_instance(dir)?;
        if i.ram_mb == mc.after { i.ram_mb = mc.before; crate::store::save_instance(dir, &i)?; }
        else { kept.push("Memory (you changed it since)".into()); }
    }
    if !a.props.is_empty() {
        let text = std::fs::read_to_string(dir.join("server.properties")).unwrap_or_default();
        let now = crate::properties::parse(&text);
        let mut back: Vec<(&str, String)> = vec![];
        for p in &a.props {
            let cur = now.iter().find(|(k, _)| *k == p.key).map(|(_, v)| v.as_str());
            match (&p.before, cur == Some(p.after.as_str())) {
                (Some(b), true) => back.push((p.key.as_str(), b.clone())),
                _ => kept.push(format!("{} (changed since)", p.key)),
            }
        }
        if !back.is_empty() { set_props(dir, &back)?; }
    }
    let _ = std::fs::remove_file(record_path(dir));
    Ok(kept)
}

fn now_iso() -> String { time::OffsetDateTime::now_utc().format(&time::format_description::well_known::Rfc3339).unwrap_or_default() }

#[tauri::command]
pub async fn optimise_apply(app: AppHandle, st: St<'_>, id: String, choice: Choice) -> Result<String> {
    let (_, i) = st.instance(&id)?;
    if !matches!(st.procs.snapshot(&id).await.status, Status::Stopped | Status::Crashed) {
        return Err(AppError::Busy("Stop the server first. Windows keeps mod files locked while it runs, and the start check needs it stopped.".into()));
    }
    if choice.mods.iter().any(|m| !on_allowlist(&i.software, m)) { return Err(AppError::Invalid("That mod isn't on the reviewed list.".into())); }
    let allowed_keys = ["view-distance", "simulation-distance"];
    if choice.gameplay.iter().any(|k| !allowed_keys.contains(&k.as_str())) { return Err(AppError::Invalid("That setting can't be changed here.".into())); }
    let steps = vec!["Backing up".into(), "Checking versions".into(), "Downloading and verifying".into(), "Changing settings".into(), "Test start".into()];
    Ok(spawn_job(app, st.inner(), steps, move |st, cancel, emit| async move {
        emit(0, None, None);
        safety_backup(&st, &id, "Before optimisation").await?;
        emit(1, None, None);
        let (plan, picks) = build_plan(&st, &id).await?;
        let (dir, mut inst) = st.instance(&id)?;
        let mut rec = Applied { schema: 1, applied_at: now_iso(), ..Default::default() };
        let chosen: Vec<&modrinth::Pick> = picks.iter().filter(|(pid, _)| choice.mods.contains(pid)).flat_map(|(_, p)| p.iter()).collect();
        emit(2, Some(0), Some(chosen.len() as u64));
        let mut fail: Option<AppError> = None;
        for (n, p) in chosen.iter().enumerate() {
            if let Err(e) = modrinth::install_pick(&st.http, &st.paths.cache(), &dir, &inst.software, p, &cancel).await { fail = Some(e); break; }
            rec.mods.push(AddedMod { project_id: p.project_id.clone(), title: p.title.clone(), file_name: p.file_name.clone(), sha512: p.sha512.clone() });
            emit(2, Some(n as u64 + 1), Some(chosen.len() as u64));
        }
        emit(3, None, None);
        if fail.is_none() && choice.memory && plan.memory.change {
            rec.memory = Some(MemChange { before: inst.ram_mb, after: plan.memory.recommended_mb });
            inst.ram_mb = plan.memory.recommended_mb;
            if let Err(e) = crate::store::save_instance(&dir, &inst) { fail = Some(e); }
        }
        if fail.is_none() && plan.has_properties {
            let text = std::fs::read_to_string(dir.join("server.properties")).unwrap_or_default();
            let now = crate::properties::parse(&text);
            let mut pairs: Vec<(&str, String)> = vec![];
            for g in plan.gameplay.iter().filter(|g| choice.gameplay.contains(&g.key)) {
                rec.props.push(PropChange { key: g.key.clone(), before: now.iter().find(|(k, _)| *k == g.key).map(|(_, v)| v.clone()), after: g.suggested.clone() });
                pairs.push((g.key.as_str(), g.suggested.clone()));
            }
            if !pairs.is_empty() { if let Err(e) = set_props(&dir, &pairs) { fail = Some(e); } }
        }
        if let Some(e) = fail {
            let _ = undo_record(&dir, &inst.software, &rec);
            return Err(AppError::Other(format!("{e} Everything this added was taken back out. Your backup “Before optimisation” is in Backups.")));
        }
        if rec.mods.is_empty() && rec.memory.is_none() && rec.props.is_empty() { return Ok(None); }
        emit(4, None, None);
        rec.check = if !crate::updater::eula_ok(&dir, &inst) {
            "skipped: the Minecraft EULA hasn't been accepted for this server, so it can't be started".into()
        } else {
            match start_check(&st, &id, &dir, &inst, &cancel).await {
                Ok(()) => "ok".into(),
                Err(e) => {
                    let _ = undo_record(&dir, &inst.software, &rec);
                    return Err(AppError::Other(format!("The server didn't start with the changes ({e}), so everything this added was taken back out.")));
                }
            }
        };
        save_applied(&dir, &merge(load_applied(&dir), rec))?;
        Ok(None)
    }))
}

/// Start once, wait until it's ready, then stop it with a save.
async fn start_check(st: &Arc<AppState>, id: &str, dir: &Path, inst: &Instance, cancel: &tokio_util::sync::CancellationToken) -> std::result::Result<(), String> {
    let inst = crate::store::load_instance(dir).unwrap_or_else(|_| inst.clone());
    let spec = st.launch_spec(dir, &inst).map_err(|e| e.to_string())?;
    st.procs.start(id, spec).await.map_err(|e| e.to_string())?;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(15 * 60);
    let result = loop {
        let s = st.procs.snapshot(id).await;
        match s.status {
            Status::Running => break Ok(()),
            Status::Crashed | Status::Stopped => break Err(s.crash.unwrap_or_else(|| "it stopped during start-up".into())),
            _ => {}
        }
        if cancel.is_cancelled() { break Err("the start check was cancelled".into()); }
        if tokio::time::Instant::now() > deadline { break Err("it didn't finish starting within 15 minutes".into()); }
        tokio::time::sleep(Duration::from_millis(500)).await;
    };
    if st.procs.snapshot(id).await.pid.is_some() {
        let _ = st.procs.stop(id, None).await;
        if !st.procs.wait_all_stopped_one(id, Duration::from_secs(120)).await { let _ = st.procs.force_stop(id).await; }
    }
    result
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoResult { pub kept: Vec<String> }

#[tauri::command]
pub async fn optimise_undo(st: St<'_>, id: String) -> Result<UndoResult> {
    if !matches!(st.procs.snapshot(&id).await.status, Status::Stopped | Status::Crashed) {
        return Err(AppError::Busy("Stop the server first. Windows keeps mod files locked while it runs.".into()));
    }
    let (dir, i) = st.instance(&id)?;
    let a = load_applied(&dir).ok_or_else(|| AppError::NotFound("Nothing to undo.".into()))?;
    Ok(UndoResult { kept: undo_record(&dir, &i.software, &a)? })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pick(id: &str, vt: &str) -> modrinth::Pick {
        modrinth::Pick { project_id: id.into(), version_id: "v".into(), version_number: "1.0".into(), version_type: vt.into(), title: id.into(), file_name: format!("{id}.jar"), url: "u".into(), sha512: "ab".into(), size: 10, client_side: "optional".into(), requires: vec![], needed_by: None }
    }

    #[test]
    fn backup_reason_is_known() {
        // Found in the real app: backups refused an unlisted reason, so nothing was applied.
        assert!(crate::backups::REASONS.contains(&"Before optimisation"));
        assert!(crate::backups::AUTO_REASONS.contains(&"Before optimisation"));
    }

    #[test]
    fn allowlist_only_for_mod_loaders() {
        for s in ["Paper", "Purpur", "Folia", "Spigot", "CraftBukkit", "Velocity", "Vanilla", "Custom"] {
            assert!(allowlist(s).is_empty(), "{s}");
            assert!(no_mods_reason(s).is_some());
        }
        assert_eq!(allowlist("Forge").iter().map(|e| e.title).collect::<Vec<_>>(), ["FerriteCore", "spark"]);
        for s in ["Fabric", "Quilt", "Forge", "NeoForge"] {
            assert!(allowlist(s).iter().all(|e| e.id != "nmDcB62a"), "ModernFix removed: {s}");
            assert!(!on_allowlist(s, "nmDcB62a"));
        }
        assert!(allowlist("Fabric").contains(&KRYPTON));
        assert!(!allowlist("NeoForge").contains(&KRYPTON));
        assert!(allowlist("Fabric").iter().filter(|e| e.optional).all(|e| e.id == SPARK.id));
    }

    #[test]
    fn undo_still_removes_a_mod_no_longer_on_the_list() {
        // A record from before ModernFix left the list must still undo cleanly.
        let t = tempfile::tempdir().unwrap();
        let dir = t.path();
        std::fs::create_dir_all(dir.join("mods")).unwrap();
        std::fs::write(dir.join("mods/modernfix-fabric.jar"), b"mf").unwrap();
        let sha = modrinth::sha512_file(&dir.join("mods/modernfix-fabric.jar")).unwrap();
        let a = Applied { schema: 1, applied_at: "t".into(), check: "ok".into(), memory: None, props: vec![],
            mods: vec![AddedMod { project_id: "nmDcB62a".into(), title: "ModernFix".into(), file_name: "modernfix-fabric.jar".into(), sha512: sha }] };
        save_applied(dir, &a).unwrap();
        assert!(undo_record(dir, "Fabric", &a).unwrap().is_empty());
        assert!(!dir.join("mods/modernfix-fabric.jar").exists());
    }

    #[test]
    fn classify_blocks_unlisted_dependencies_and_betas() {
        let (i, p) = classify("Fabric", &LITHIUM, Ok(vec![pick(LITHIUM.id, "release"), pick("fabric-api", "release")]));
        assert_eq!(i.state, "blocked"); assert!(p.is_empty());
        let (i, _) = classify("Fabric", &LITHIUM, Ok(vec![pick(LITHIUM.id, "beta")]));
        assert_eq!(i.state, "no-version");
        let (i, p) = classify("Fabric", &LITHIUM, Ok(vec![pick(LITHIUM.id, "release")]));
        assert_eq!(i.state, "add"); assert_eq!(p.len(), 1);
        let (i, _) = classify("Fabric", &LITHIUM, Err(AppError::Busy("x".into())));
        assert_eq!(i.state, "installed");
        let (i, _) = classify("Fabric", &LITHIUM, Err(AppError::Invalid("clash".into())));
        assert_eq!(i.state, "conflict");
    }

    #[test]
    fn memory_follows_players_and_pc_limits() {
        let a = memory_advice("Fabric", 2048, 10, 32768);
        assert!(a.change); assert_eq!(a.recommended_mb, 4096 + 512 * 2);
        let a = memory_advice("Paper", 4096, 10, 32768);
        assert!(!a.change); assert_eq!(a.recommended_mb, 4096);
        // Small PC: never more than total - 4 GB.
        let a = memory_advice("Forge", 2048, 20, 8192);
        assert!(a.change); assert_eq!(a.recommended_mb, 4096); assert!(a.reason.contains("can't spare"));
        // Too much for this PC.
        let a = memory_advice("Paper", 12288, 5, 8192);
        assert!(a.change); assert_eq!(a.recommended_mb, 2048); assert_eq!(a.cap_mb, 4096);
        // Many players add memory, not mods.
        assert!(memory_advice("Paper", 1024, 40, 65536).recommended_mb > memory_advice("Paper", 1024, 5, 65536).recommended_mb);
        assert_eq!(allowlist("Paper").len(), 0);
    }

    #[test]
    fn gameplay_settings_only_when_higher() {
        let p = |v: &str, s: &str| vec![("view-distance".to_string(), v.to_string()), ("simulation-distance".to_string(), s.to_string())];
        assert_eq!(gameplay_settings(&p("10", "10")).len(), 2);
        assert!(gameplay_settings(&p("6", "4")).is_empty());
        assert_eq!(gameplay_settings(&[]).len(), 2); // Minecraft's defaults are 10
    }

    #[test]
    fn undo_removes_only_what_it_added() {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path();
        std::fs::create_dir_all(dir.join("mods")).unwrap();
        std::fs::write(dir.join("mods/added.jar"), b"added").unwrap();
        std::fs::write(dir.join("mods/changed.jar"), b"new contents").unwrap();
        std::fs::write(dir.join("mods/mine.jar"), b"user").unwrap();
        std::fs::create_dir_all(dir.join("world")).unwrap();
        std::fs::write(dir.join("world/level.dat"), b"progress").unwrap();
        std::fs::write(dir.join("server.properties"), "view-distance=8\nsimulation-distance=4\nmotd=x\n").unwrap();
        let sha = modrinth::sha512_file(&dir.join("mods/added.jar")).unwrap();
        let a = Applied { schema: 1, applied_at: "t".into(), check: "ok".into(), memory: None,
            mods: vec![AddedMod { project_id: "a".into(), title: "A".into(), file_name: "added.jar".into(), sha512: sha },
                       AddedMod { project_id: "c".into(), title: "C".into(), file_name: "changed.jar".into(), sha512: "old".into() }],
            props: vec![PropChange { key: "view-distance".into(), before: Some("10".into()), after: "8".into() },
                        PropChange { key: "simulation-distance".into(), before: Some("10".into()), after: "6".into() }] };
        save_applied(dir, &a).unwrap();
        let kept = undo_record(dir, "Fabric", &a).unwrap();
        assert!(!dir.join("mods/added.jar").exists());
        assert!(dir.join("mods/changed.jar").exists());
        assert!(dir.join("mods/mine.jar").exists());
        assert_eq!(std::fs::read(dir.join("world/level.dat")).unwrap(), b"progress");
        let props = std::fs::read_to_string(dir.join("server.properties")).unwrap();
        assert!(props.contains("view-distance=10"));
        assert!(props.contains("simulation-distance=4"), "user's later value kept");
        assert!(props.contains("motd=x"));
        assert_eq!(kept.len(), 2);
        assert!(load_applied(dir).is_none());
    }

    #[test]
    fn merge_keeps_first_before_values() {
        let a = Applied { schema: 1, memory: Some(MemChange { before: 2048, after: 4096 }), props: vec![PropChange { key: "view-distance".into(), before: Some("12".into()), after: "8".into() }], ..Default::default() };
        let b = Applied { schema: 1, memory: Some(MemChange { before: 4096, after: 5120 }), mods: vec![AddedMod { project_id: "x".into(), title: "X".into(), file_name: "x.jar".into(), sha512: "s".into() }], ..Default::default() };
        let m = merge(Some(a), b);
        assert_eq!(m.memory, Some(MemChange { before: 2048, after: 5120 }));
        assert_eq!(m.props[0].before.as_deref(), Some("12"));
        assert_eq!(m.mods.len(), 1);
    }
}
