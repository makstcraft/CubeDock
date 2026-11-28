//! Safe version updater for every supported server software, its plugins and its mods.
//!
//! Order: check (what changes, what would break) → full backup (always, ignoring the
//! "Before update" switch, because rollback depends on it) → move the old software aside →
//! install the new software → update or turn off plugins/mods → start check → keep a rollback.
//! Rollback restores that backup (world included, so newer progress is lost) and puts the old
//! software back. Only newer versions are ever offered: a world is never opened by an older
//! Minecraft version, except by restoring the world from before the update.

use crate::commands2::spawn_job;
use crate::error::{AppError, Result};
use crate::process::Status;
use crate::state::AppState;
use crate::store::Instance;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, State};

type St<'a> = State<'a, Arc<AppState>>;

/// Files and folders that make up the installed server software (never the world or configs).
pub const SOFTWARE_FILES: &[&str] = &["server.jar", "libraries", "versions", "run.bat", "run.sh", "user_jvm_args.txt", "fabric-server-launch.jar", "quilt-server-launch.jar", ".fabric", ".quilt"];

/// True when `new` is a later loader/build label than `cur` ("Forge 60.1.18" vs "Forge 60.1.5").
pub fn newer_label(cur: Option<&str>, new: Option<&str>) -> bool {
    let num = |s: &str| s.split_whitespace().last().unwrap_or("").to_string();
    match (cur, new) {
        (Some(c), Some(n)) => crate::sources::cmp_version(&num(n), &num(c)) == std::cmp::Ordering::Greater,
        _ => false,
    }
}

/// Minecraft versions an update may move to: strictly newer releases only, newest first.
pub fn newer_versions(current: &str, all: &[String], max: usize) -> Vec<String> {
    let mut v: Vec<String> = all.iter().filter(|x| crate::sources::cmp_version(x, current) == std::cmp::Ordering::Greater).cloned().collect();
    v.sort_by(|a, b| crate::sources::cmp_version(b, a));
    v.dedup();
    v.truncate(max);
    v
}

/// Whether an update to `target` is allowed at all (never older, never sideways to the same build).
pub fn allowed_target(current: &str, target: &str) -> bool {
    crate::sources::cmp_version(target, current) != std::cmp::Ordering::Less
}

pub fn has_world(software: &str) -> bool { software != "Velocity" }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModChange {
    pub title: String,
    pub file_name: String,
    pub from: Option<String>,
    pub to: Option<String>,
    /// update | same | off (no compatible version: it will be turned off) | unknown (not from Modrinth: can't check)
    pub action: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Target { pub version: String, pub label: Option<String>, pub kind: String }

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePlan {
    pub software: String,
    pub current_version: String,
    pub current_label: Option<String>,
    pub supported: bool,
    pub reason: Option<String>,
    /// Newer build of the same Minecraft version, if any.
    pub same_version: Option<Target>,
    /// Newer Minecraft (or proxy) versions, newest first.
    pub newer: Vec<String>,
    pub has_world: bool,
    pub eula: bool,
    pub running: bool,
    pub rollback: Option<RollbackInfo>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    pub target: Target,
    pub java_from: u32,
    pub java_to: u32,
    pub changes: Vec<ModChange>,
    /// Items that would stop working (turned off) or can't be checked.
    pub breaks: Vec<String>,
    pub backup_estimate: u64,
    pub free: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RollbackInfo {
    pub backup_id: String,
    pub from_version: String,
    pub from_label: Option<String>,
    pub to_version: String,
    pub to_label: Option<String>,
    pub at: u64,
    /// ok | failed: … | skipped: …
    pub check: String,
    pub old: Instance,
}

fn rb_dir(dir: &Path) -> PathBuf { dir.join(".si").join("rollback") }
pub fn load_rollback(dir: &Path) -> Option<RollbackInfo> { std::fs::read(rb_dir(dir).join("info.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()) }
fn save_rollback(dir: &Path, r: &RollbackInfo) -> Result<()> { std::fs::create_dir_all(rb_dir(dir))?; crate::fsx::atomic_write_json(&rb_dir(dir).join("info.json"), r) }

fn label_of(i: &Instance) -> Option<String> { i.build_label.clone().or(i.build.map(|b| format!("build {b}"))) }
pub(crate) fn eula_ok(dir: &Path, i: &Instance) -> bool {
    i.eula_accepted_at.is_some() && std::fs::read_to_string(dir.join("eula.txt")).is_ok_and(|t| t.lines().any(|l| l.trim().eq_ignore_ascii_case("eula=true")))
}

/// Move the installed software into `to` (a fresh folder). Returns what was moved.
pub fn move_software(dir: &Path, to: &Path) -> Result<Vec<String>> {
    let _ = std::fs::remove_dir_all(to);
    std::fs::create_dir_all(to)?;
    let mut moved = vec![];
    for n in SOFTWARE_FILES {
        let p = dir.join(n);
        if p.exists() { std::fs::rename(&p, to.join(n))?; moved.push(n.to_string()); }
    }
    Ok(moved)
}

/// Remove the current software and put the moved-aside software back.
pub fn restore_software(dir: &Path, from: &Path) -> Result<()> {
    for n in SOFTWARE_FILES {
        let p = dir.join(n);
        if p.is_dir() { std::fs::remove_dir_all(&p)?; } else if p.exists() { std::fs::remove_file(&p)?; }
    }
    for n in SOFTWARE_FILES {
        let s = from.join(n);
        if s.exists() { std::fs::rename(&s, dir.join(n))?; }
    }
    Ok(())
}

async fn same_version_target(st: &AppState, i: &Instance) -> Option<Target> {
    if matches!(i.software.as_str(), "Vanilla" | "Spigot" | "CraftBukkit" | "Custom") { return None; }
    let r = crate::sources::resolve(&st.http, &i.software, &i.mc_version).await.ok()?;
    let newer = match (i.build, r.build) { (Some(c), Some(n)) => n > c, _ => newer_label(i.build_label.as_deref(), r.build_label.as_deref()) };
    newer.then(|| Target { version: i.mc_version.clone(), label: r.build_label.clone().or(r.build.map(|b| format!("build {b}"))), kind: "build".into() })
}

#[tauri::command]
pub async fn update_plan(st: St<'_>, id: String) -> Result<UpdatePlan> {
    let (dir, i) = st.instance(&id)?;
    let running = st.procs.snapshot(&id).await.status != Status::Stopped && st.procs.snapshot(&id).await.status != Status::Crashed;
    let base = UpdatePlan {
        software: i.software.clone(), current_version: i.mc_version.clone(), current_label: label_of(&i), supported: true, reason: None,
        same_version: None, newer: vec![], has_world: has_world(&i.software), eula: eula_ok(&dir, &i), running, rollback: load_rollback(&dir),
    };
    if i.software == "Custom" || i.custom_jar_sha256.is_some() {
        return Ok(UpdatePlan { supported: false, reason: Some("This server runs your own .jar file, so the app can't know which update fits it.".into()), ..base });
    }
    let same = same_version_target(&st, &i).await;
    let all: Vec<String> = crate::sources::list_versions(&st.http, &i.software).await.map(|v| v.into_iter().map(|x| x.id).collect()).unwrap_or_default();
    Ok(UpdatePlan { same_version: same, newer: newer_versions(&i.mc_version, &all, 12), ..base })
}

/// What updating to `version` would change. Nothing is modified.
#[tauri::command]
pub async fn update_preview(st: St<'_>, id: String, version: String) -> Result<UpdateCheck> {
    let (dir, i) = st.instance(&id)?;
    if !allowed_target(&i.mc_version, &version) { return Err(AppError::Invalid("Only newer versions can be installed. Going back to an older version is done with Roll back, which restores the old world.".into())); }
    let r = crate::sources::resolve(&st.http, &i.software, &version).await?;
    let kind = if version == i.mc_version { "build" } else { "minecraft" };
    if kind == "build" {
        let newer = match (i.build, r.build) { (Some(c), Some(n)) => n > c, _ => newer_label(i.build_label.as_deref(), r.build_label.as_deref()) };
        if !newer { return Err(AppError::Invalid("This server already has the newest build of this version.".into())); }
    }
    let changes = if kind == "minecraft" && crate::modrinth::loaders_for(&i.software).is_some() && i.software != "Velocity" { mod_changes(&st, &dir, &i.software, &version).await? } else { vec![] };
    let breaks = changes.iter().filter(|c| c.action == "off" || c.action == "unknown").map(|c| if c.action == "off" { format!("{}: no version for {version}, will be turned off", c.title) } else { format!("{}: not from Modrinth, can't be checked", c.title) }).collect();
    let d2 = dir.clone();
    let est = tokio::task::spawn_blocking(move || crate::backups::estimate(&d2)).await.unwrap_or(0);
    Ok(UpdateCheck {
        target: Target { version, label: r.build_label.clone().or(r.build.map(|b| format!("build {b}"))), kind: kind.into() },
        java_from: i.java_major, java_to: r.java_major, changes, breaks, backup_estimate: est, free: crate::create::free_bytes(&dir),
    })
}

async fn mod_changes(st: &AppState, dir: &Path, software: &str, version: &str) -> Result<Vec<ModChange>> {
    let recs = crate::modrinth::load_records(dir).items;
    let mut out = vec![];
    for it in crate::modrinth::list(dir, software)? {
        let base = it.file_name.trim_end_matches(".disabled").to_string();
        match recs.iter().find(|r| r.file_name == base) {
            Some(r) => match crate::modrinth::best_version(&st.http, software, version, &r.project_id).await? {
                Some((p, _)) if p.version_id == r.version_id => out.push(ModChange { title: r.title.clone(), file_name: base, from: Some(r.version_number.clone()), to: Some(p.version_number), action: "same".into() }),
                Some((p, _)) => out.push(ModChange { title: r.title.clone(), file_name: base, from: Some(r.version_number.clone()), to: Some(p.version_number), action: "update".into() }),
                None => out.push(ModChange { title: r.title.clone(), file_name: base, from: Some(r.version_number.clone()), to: None, action: "off".into() }),
            },
            None => out.push(ModChange { title: it.title.clone(), file_name: base, from: None, to: None, action: "unknown".into() }),
        }
    }
    Ok(out)
}

/// Back up, update the software (and plugins/mods for a new Minecraft version), then start-check.
#[tauri::command]
pub async fn update_run(app: AppHandle, st: St<'_>, id: String, version: String) -> Result<String> {
    let (_, i) = st.instance(&id)?;
    if st.procs.snapshot(&id).await.status != Status::Stopped && st.procs.snapshot(&id).await.status != Status::Crashed { return Err(AppError::Busy("Stop the server before updating it.".into())); }
    if !allowed_target(&i.mc_version, &version) { return Err(AppError::Invalid("Only newer versions can be installed.".into())); }
    let steps = vec!["Checking compatibility".into(), "Backing up everything".into(), "Installing Java if needed".into(), "Installing the new version".into(), "Updating plugins and mods".into(), "Checking that it starts".into()];
    Ok(spawn_job(app, st.inner(), steps, move |st, cancel, emit| async move {
        let _busy = crate::state::busy(&st, &id, "An update is running");
        let (dir, old) = st.instance(&id)?;
        emit(0, None, None);
        let r = crate::sources::resolve(&st.http, &old.software, &version).await?;
        let minecraft = version != old.mc_version;
        let changes = if minecraft && crate::modrinth::loaders_for(&old.software).is_some() && old.software != "Velocity" { mod_changes(&st, &dir, &old.software, &version).await? } else { vec![] };
        if cancel.is_cancelled() { return Err(AppError::Cancelled); }

        emit(1, None, None);
        let b = crate::commands2::consistent_backup(&st, &id, "Before update", Some(format!("Before updating to {} {version}", old.software)), &|_, _, _| {}).await?;

        emit(2, None, None);
        let rt = crate::java::ensure_image(&st.http, &st.paths.runtimes(), r.java_major, r.needs_jdk, &cancel, |_| {}).await?;

        emit(3, None, None);
        let aside = rb_dir(&dir).join("software-new");
        move_software(&dir, &aside)?;
        let mut inst = old.clone();
        inst.mc_version = version.clone();
        inst.build = r.build;
        inst.build_label = r.build_label.clone();
        inst.java_major = r.java_major;
        inst.jvm_flags = r.jvm_flags.clone();
        inst.launch = None;
        // Runtime for the server itself: a JRE of the same major is preferred when one exists.
        let run_rt = if r.needs_jdk { crate::java::ensure_image(&st.http, &st.paths.runtimes(), r.java_major, false, &cancel, |_| {}).await.unwrap_or(rt.clone()) } else { rt.clone() };
        inst.runtime_id = Some(run_rt.id.clone());
        let noop = |_: usize, _: Option<u64>, _: Option<u64>, _: Option<String>| {};
        let installed = crate::create::install_software(&st, &id, &dir, &old.software, &version, None, Some(&r), Path::new(&rt.java), &mut inst, &cancel, 0, &noop).await;
        if let Err(e) = installed {
            // Nothing else was touched yet: put the old software back exactly as it was.
            restore_software(&dir, &aside)?;
            let _ = std::fs::remove_dir_all(&aside);
            return Err(e);
        }
        // Keep the old software for rollback (only the latest update is kept).
        let keep = rb_dir(&dir).join("software");
        let _ = std::fs::remove_dir_all(&keep);
        std::fs::rename(&aside, &keep)?;
        crate::store::save_instance(&dir, &inst)?;
        let mut info = RollbackInfo { backup_id: b.id.clone(), from_version: old.mc_version.clone(), from_label: label_of(&old), to_version: version.clone(), to_label: label_of(&inst), at: crate::pregen::now(), check: "skipped: not checked yet".into(), old: old.clone() };
        save_rollback(&dir, &info)?;

        emit(4, None, None);
        for c in &changes {
            match c.action.as_str() {
                "update" => {
                    let recs = crate::modrinth::load_records(&dir).items;
                    let Some(rec) = recs.iter().find(|r| r.file_name == c.file_name) else { continue };
                    let Some((p, _)) = crate::modrinth::best_version(&st.http, &old.software, &version, &rec.project_id).await? else { continue };
                    let (path, on) = crate::modrinth::file_on_disk(&dir, &old.software, &c.file_name)?;
                    std::fs::remove_file(&path)?; // the old file is in the backup
                    crate::modrinth::install_pick(&st.http, &st.paths.cache(), &dir, &old.software, &p, &cancel).await?;
                    if !on { crate::modrinth::set_enabled(&dir, &old.software, &p.file_name, false)?; }
                }
                "off" => { crate::modrinth::set_enabled(&dir, &old.software, &c.file_name, false)?; }
                _ => {}
            }
        }

        emit(5, None, None);
        if !eula_ok(&dir, &inst) {
            info.check = "skipped: the Minecraft EULA hasn't been accepted for this server, so it can't be started".into();
            save_rollback(&dir, &info)?;
            return Ok(None);
        }
        let spec = st.launch_spec(&dir, &inst)?;
        st.procs.start(&id, spec).await?;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(15 * 60);
        let result = loop {
            let s = st.procs.snapshot(&id).await;
            match s.status {
                Status::Running => break Ok(()),
                Status::Crashed | Status::Stopped => break Err(s.crash.unwrap_or_else(|| "It stopped during start-up.".into())),
                _ => {}
            }
            if cancel.is_cancelled() { break Err("The start check was cancelled.".into()); }
            if tokio::time::Instant::now() > deadline { break Err("It didn't finish starting within 15 minutes.".into()); }
            tokio::time::sleep(Duration::from_millis(500)).await;
        };
        if st.procs.snapshot(&id).await.pid.is_some() {
            let _ = st.procs.stop(&id, None).await;
            if !st.procs.wait_all_stopped_one(&id, Duration::from_secs(120)).await { let _ = st.procs.force_stop(&id).await; }
        }
        match result {
            Ok(()) => { info.check = "ok".into(); save_rollback(&dir, &info)?; Ok(None) }
            Err(e) => {
                info.check = format!("failed: {e}");
                save_rollback(&dir, &info)?;
                Err(AppError::Other(format!("Updated, but the server didn't start: {e} You can roll back to {} {}.", old.software, old.mc_version)))
            }
        }
    }))
}

/// Undo the last update: restore its backup (world included) and put the old software back.
#[tauri::command]
pub async fn update_rollback(app: AppHandle, st: St<'_>, id: String) -> Result<String> {
    let (dir, _) = st.instance(&id)?;
    let info = load_rollback(&dir).ok_or_else(|| AppError::NotFound("There is no update to roll back.".into()))?;
    if !rb_dir(&dir).join("software").is_dir() { return Err(AppError::NotFound("The old software copy is missing, so rollback isn't possible.".into())); }
    if st.procs.snapshot(&id).await.pid.is_some() { return Err(AppError::Busy("Stop the server before rolling back.".into())); }
    let steps = vec!["Saving the current state as a backup".into(), "Restoring the world and settings".into(), "Putting the old version back".into()];
    Ok(spawn_job(app, st.inner(), steps, move |st, _cancel, emit| async move {
        let _busy = crate::state::busy(&st, &id, "Rolling back an update");
        emit(0, None, None);
        crate::commands2::consistent_backup(&st, &id, "Before restore", Some(format!("Before rolling back to {}", info.from_version)), &|_, _, _| {}).await?;
        emit(1, None, None);
        let (d2, bid) = (dir.clone(), info.backup_id.clone());
        tokio::task::spawn_blocking(move || crate::backups::restore(&d2, &crate::backups::dir_for(&d2), &bid, |_, _| {})).await.map_err(|e| AppError::Other(e.to_string()))??;
        emit(2, None, None);
        restore_software(&dir, &rb_dir(&dir).join("software"))?;
        // Only the software fields go back; name, ports, memory and other settings stay as they are now.
        let (_, mut cur) = st.instance(&id)?;
        let o = &info.old;
        cur.mc_version = o.mc_version.clone(); cur.build = o.build; cur.build_label = o.build_label.clone(); cur.java_major = o.java_major;
        cur.runtime_id = o.runtime_id.clone(); cur.jvm_flags = o.jvm_flags.clone(); cur.launch = o.launch.clone();
        crate::store::save_instance(&dir, &cur)?;
        let _ = std::fs::remove_dir_all(rb_dir(&dir));
        Ok(None)
    }))
}

/// Forget the rollback copy (frees the space the old software uses).
#[tauri::command]
pub fn update_forget_rollback(st: St, id: String) -> Result<()> {
    let (dir, _) = st.instance(&id)?;
    let _ = std::fs::remove_dir_all(rb_dir(&dir));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_newer_versions() {
        let all: Vec<String> = ["1.20.4", "1.21.10", "26.3", "1.21.1", "26.1"].iter().map(|s| s.to_string()).collect();
        assert_eq!(newer_versions("1.21.1", &all, 10), vec!["26.3", "26.1", "1.21.10"]);
        assert!(newer_versions("26.3", &all, 10).is_empty());
        assert!(!allowed_target("26.3", "1.21.10"), "never a downgrade");
        assert!(allowed_target("26.3", "26.3"));
        assert!(newer_label(Some("Forge 60.1.5"), Some("Forge 60.1.18")));
        assert!(!newer_label(Some("Fabric loader 0.20.1"), Some("Fabric loader 0.19.9")));
        assert!(!newer_label(None, Some("x 1")));
    }

    #[test]
    fn software_moves_aside_and_back_without_touching_the_world() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        std::fs::write(d.join("server.jar"), b"old").unwrap();
        std::fs::create_dir_all(d.join("libraries/a")).unwrap();
        std::fs::write(d.join("libraries/a/x.jar"), b"lib").unwrap();
        std::fs::create_dir_all(d.join("world")).unwrap();
        std::fs::write(d.join("world/level.dat"), b"w").unwrap();
        let aside = d.join(".si/rollback/software");
        let moved = move_software(d, &aside).unwrap();
        assert_eq!(moved, vec!["server.jar", "libraries"]);
        assert!(!d.join("server.jar").exists() && d.join("world/level.dat").exists());
        // The new install writes its own files.
        std::fs::write(d.join("server.jar"), b"new").unwrap();
        std::fs::create_dir_all(d.join("libraries/b")).unwrap();
        restore_software(d, &aside).unwrap();
        assert_eq!(std::fs::read(d.join("server.jar")).unwrap(), b"old");
        assert!(d.join("libraries/a/x.jar").exists() && !d.join("libraries/b").exists());
        assert_eq!(std::fs::read(d.join("world/level.dat")).unwrap(), b"w");
    }
}
