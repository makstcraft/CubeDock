//! Phase 3B commands: clone, worlds, storage, pre-generation, auto-sleep, updates.
use crate::commands2::spawn_job;
use crate::error::{AppError, Result};
use crate::process::Status;
use crate::state::AppState;
use crate::store::{self, ServerRef};
use serde::Serialize;
use std::sync::Arc;
use tauri::{AppHandle, State};

pub(crate) type St<'a> = State<'a, Arc<AppState>>;

pub(crate) async fn is_stopped(st: &AppState, id: &str) -> bool {
    matches!(st.procs.snapshot(id).await.status, Status::Stopped | Status::Crashed)
}

// ---------- clone ----------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClonePreview { size: u64, free: Option<u64>, port: u16, stopped: bool, folder: String }

#[tauri::command]
pub async fn clone_preview(st: St<'_>, id: String) -> Result<ClonePreview> {
    let (dir, _) = st.instance(&id)?;
    let d2 = dir.clone();
    let size = tokio::task::spawn_blocking(move || crate::clone::size(&d2)).await.unwrap_or(0);
    let base = { let d = st.data.lock().unwrap(); store::servers_dir(&st.paths, &d.settings) };
    let port = crate::ports::next_java_port(&crate::create::registered_ports(&st)).ok_or_else(|| AppError::Other("No free network port found.".into()))?;
    Ok(ClonePreview { size, free: crate::create::free_bytes(&base), port, stopped: is_stopped(&st, &id).await, folder: base.to_string_lossy().into() })
}

/// Copy a stopped server into a new folder and register it. The original is only read.
#[tauri::command]
pub async fn clone_server(app: AppHandle, st: St<'_>, id: String, name: String) -> Result<String> {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() || name.chars().count() > 40 { return Err(AppError::Invalid("A name needs 1–40 characters.".into())); }
    let (src, inst) = st.instance(&id)?;
    if !is_stopped(&st, &id).await { return Err(AppError::Busy("Stop the server first, so the copy is a complete, saved world.".into())); }
    Ok(spawn_job(app, st.inner(), vec!["Checking space".into(), "Copying files".into(), "Setting up the copy".into()], move |st, cancel, emit| async move {
        emit(0, None, None);
        let base = { let d = st.data.lock().unwrap(); store::servers_dir(&st.paths, &d.settings) };
        let s2 = src.clone();
        let need = tokio::task::spawn_blocking(move || crate::clone::size(&s2)).await.unwrap_or(0);
        if let Some(free) = crate::create::free_bytes(&base) {
            if free < need + 1_000_000_000 {
                return Err(AppError::Other(format!("Not enough disk space: the copy needs {:.1} GB plus 1 GB spare, {:.1} GB is free.", need as f64 / 1e9, free as f64 / 1e9)));
            }
        }
        let dst = store::new_server_dir(&base, &crate::fsx::slug(&name))?;
        std::fs::create_dir_all(&dst)?;
        let res: Result<String> = async {
            let (s2, d2, c2, e2) = (src.clone(), dst.clone(), cancel.clone(), emit.clone());
            tokio::task::spawn_blocking(move || crate::clone::copy(&s2, &d2, |a, b| e2(1, Some(a), Some(b)), || c2.is_cancelled()))
                .await.map_err(|e| AppError::Other(e.to_string()))??;
            emit(2, None, None);
            let port = crate::ports::next_java_port(&crate::create::registered_ports(&st)).ok_or_else(|| AppError::Other("No free network port found.".into()))?;
            let props = dst.join("server.properties");
            if let Ok(t) = std::fs::read_to_string(&props) { crate::fsx::atomic_write(&props, crate::clone::fix_properties(&t, port).as_bytes())?; }
            let bst = dst.join("plugins/bStats/config.yml");
            if let Ok(t) = std::fs::read_to_string(&bst) { crate::fsx::atomic_write(&bst, crate::clone::fix_bstats(&t).as_bytes())?; }
            let new_id = uuid::Uuid::new_v4().to_string();
            let mut i = inst.clone();
            i.id = new_id.clone();
            i.name = name.clone();
            i.java_port = port;
            i.user_started = false;
            i.backup.last_scheduled = None;
            i.backup.auto_cleanup_ok = false;
            i.created_at = time::OffsetDateTime::now_utc().format(&time::format_description::well_known::Rfc3339).unwrap_or_default();
            store::save_instance(&dst, &i)?;
            st.data.lock().unwrap().servers.push(ServerRef { id: new_id.clone(), dir: dst.to_string_lossy().into() });
            st.save()?;
            Ok(new_id)
        }.await;
        match res {
            Ok(nid) => Ok(Some(nid)),
            Err(e) => {
                // Only the new folder is removed; it was made by this job.
                for _ in 0..40 { if std::fs::remove_dir_all(&dst).is_ok() || !dst.exists() { break; } tokio::time::sleep(std::time::Duration::from_millis(250)).await; }
                Err(e)
            }
        }
    }))
}

// ---------- worlds ---------------------------------------------------------------------------

pub(crate) fn level_name(dir: &std::path::Path) -> String {
    let t = std::fs::read_to_string(dir.join("server.properties")).unwrap_or_default();
    crate::properties::parse(&t).into_iter().find(|(k, _)| k == "level-name").map(|(_, v)| v).filter(|v| !v.is_empty()).unwrap_or_else(|| "world".into())
}

fn has_worlds(software: &str) -> bool { software != "Velocity" }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldsView { supported: bool, current: String, stopped: bool, worlds: Vec<crate::worlds::WorldInfo> }

#[tauri::command]
pub async fn worlds_list(st: St<'_>, id: String) -> Result<WorldsView> {
    let (dir, i) = st.instance(&id)?;
    let cur = level_name(&dir);
    let stopped = is_stopped(&st, &id).await;
    let d2 = dir.clone(); let c2 = cur.clone();
    let worlds = if has_worlds(&i.software) { tokio::task::spawn_blocking(move || crate::worlds::list(&d2, &c2)).await.unwrap_or_default() } else { vec![] };
    Ok(WorldsView { supported: has_worlds(&i.software), current: cur, stopped, worlds })
}

async fn world_guard(st: &AppState, id: &str) -> Result<(std::path::PathBuf, crate::store::Instance)> {
    let (dir, i) = st.instance(id)?;
    if !has_worlds(&i.software) { return Err(AppError::Invalid("Velocity is a proxy and has no world.".into())); }
    if !is_stopped(st, id).await { return Err(AppError::Busy("Stop the server first. Worlds are only changed while it is stopped.".into())); }
    Ok((dir, i))
}

fn set_props(dir: &std::path::Path, pairs: &[(&str, String)]) -> Result<()> {
    let p = dir.join("server.properties");
    let t = std::fs::read_to_string(&p).unwrap_or_default();
    crate::fsx::atomic_write(&p, crate::props::set_values(&t, pairs).as_bytes())
}

/// Use another world folder (existing, or a new one Minecraft creates on the next start).
#[tauri::command]
pub async fn world_switch(st: St<'_>, id: String, name: String, seed: Option<String>) -> Result<()> {
    let st = st.inner().clone();
    let (dir, _) = world_guard(&st, &id).await?;
    if !crate::worlds::valid_name(&name) { return Err(AppError::Invalid("World names use letters, numbers, spaces, - and _ (up to 64).".into())); }
    let exists = dir.join(&name).join("level.dat").is_file();
    if !exists && dir.join(&name).exists() { return Err(AppError::Invalid("A folder with that name exists but is not a world.".into())); }
    if let Some(s) = &seed { if s.len() > 64 || s.contains(['\n', '\r']) { return Err(AppError::Invalid("Seed: one line, up to 64 characters.".into())); } }
    crate::commands2::safety_backup(&st, &id, "Before world change").await?;
    let mut pairs = vec![("level-name", name)];
    if !exists { pairs.push(("level-seed", seed.unwrap_or_default())); }
    set_props(&dir, &pairs)
}

fn parse_dim(d: &str) -> Result<crate::worlds::Dim> {
    use crate::worlds::Dim;
    match d { "overworld" => Ok(Dim::Overworld), "nether" => Ok(Dim::Nether), "end" => Ok(Dim::End), _ => Err(AppError::Invalid("Unknown dimension.".into())) }
}

/// What a reset of one dimension removes (shown before asking).
#[tauri::command]
pub fn world_reset_preview(st: St, id: String, world: String, dim: String) -> Result<Vec<(String, u64)>> {
    let (dir, _) = st.instance(&id)?;
    let d = parse_dim(&dim)?;
    if !crate::worlds::valid_name(&world) { return Err(AppError::Invalid("Unknown world.".into())); }
    Ok(crate::worlds::reset_targets(&dir, &world, d).into_iter().map(|p| (p.strip_prefix(&dir).unwrap_or(&p).to_string_lossy().replace('\\', "/"), crate::worlds::dir_size(&p))).collect())
}

/// Back up, then move one dimension's terrain to the Recycle Bin so it generates fresh.
#[tauri::command]
pub async fn world_reset(app: AppHandle, st: St<'_>, id: String, world: String, dim: String) -> Result<String> {
    let d = parse_dim(&dim)?;
    if !crate::worlds::valid_name(&world) { return Err(AppError::Invalid("Unknown world.".into())); }
    world_guard(&st, &id).await?;
    Ok(spawn_job(app, st.inner(), vec!["Backing up".into(), "Removing terrain".into()], move |st, _c, emit| async move {
        let (dir, _) = world_guard(&st, &id).await?;
        emit(0, None, None);
        crate::commands2::consistent_backup(&st, &id, "Before world change", Some(format!("Before resetting {dim} of {world}")), &|_, _, _| {}).await?;
        emit(1, None, None);
        let targets = crate::worlds::reset_targets(&dir, &world, d);
        tokio::task::spawn_blocking(move || -> Result<()> {
            for t in targets { trash::delete(&t).map_err(|e| AppError::Other(format!("Could not move {} to the Recycle Bin: {e}", t.display())))?; }
            Ok(())
        }).await.map_err(|e| AppError::Other(e.to_string()))??;
        Ok(None)
    }))
}

/// Copy a world from a folder or .zip into this server under `name`. Does not switch to it.
#[tauri::command]
pub async fn world_import(app: AppHandle, st: St<'_>, id: String, source: String, name: String) -> Result<String> {
    let (dir, _) = st.instance(&id)?;
    if !crate::worlds::valid_name(&name) { return Err(AppError::Invalid("World names use letters, numbers, spaces, - and _ (up to 64).".into())); }
    if dir.join(&name).exists() { return Err(AppError::Invalid("This server already has a folder with that name.".into())); }
    let src = std::path::PathBuf::from(&source);
    if !src.is_absolute() || !src.exists() { return Err(AppError::Invalid("Choose an existing folder or .zip file.".into())); }
    if src.starts_with(&dir) { return Err(AppError::Invalid("That folder is already inside this server.".into())); }
    Ok(spawn_job(app, st.inner(), vec!["Checking".into(), "Copying the world".into()], move |_st, cancel, emit| async move {
        emit(0, None, None);
        let staging = dir.join(".si").join("world-import");
        let _ = std::fs::remove_dir_all(&staging);
        std::fs::create_dir_all(&staging)?;
        let res: Result<()> = async {
            let (s2, st2, c2, e2) = (src.clone(), staging.clone(), cancel.clone(), emit.clone());
            tokio::task::spawn_blocking(move || {
                if s2.is_dir() { crate::import::copy_tree(&s2, &st2, |a, b| e2(1, Some(a), Some(b)), || c2.is_cancelled()) }
                else { crate::fsx::safe_unzip(&s2, &st2, |a, b| e2(1, Some(a as u64), Some(b as u64)), || c2.is_cancelled()) }
            }).await.map_err(|e| AppError::Other(e.to_string()))??;
            let root = crate::worlds::find_level_root(&staging).ok_or_else(|| AppError::Invalid("No world found: there is no level.dat in that folder or archive.".into()))?;
            crate::fsx::rename_retry(&root, &dir.join(&name), std::time::Duration::from_secs(30)).await?;
            Ok(())
        }.await;
        let _ = std::fs::remove_dir_all(&staging);
        res.map(|_| None)
    }))
}

/// Zip the world (and Bukkit's Nether/End folders) to a file the owner chose.
#[tauri::command]
pub async fn world_export(app: AppHandle, st: St<'_>, id: String, world: String, dest: String) -> Result<String> {
    let (dir, _) = world_guard(&st, &id).await?;
    if !crate::worlds::valid_name(&world) { return Err(AppError::Invalid("Unknown world.".into())); }
    let d = std::path::PathBuf::from(&dest);
    let ok = d.is_absolute() && d.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) && d.parent().is_some_and(|p| p.is_dir()) && !d.starts_with(&dir);
    if !ok { return Err(AppError::Invalid("Choose where to save the .zip (outside the server folder).".into())); }
    Ok(spawn_job(app, st.inner(), vec!["Packing the world".into()], move |_st, cancel, emit| async move {
        tokio::task::spawn_blocking(move || crate::worlds::export(&dir, &world, &d, |a, b| emit(0, Some(a), Some(b)), || cancel.is_cancelled()))
            .await.map_err(|e| AppError::Other(e.to_string()))??;
        Ok(None)
    }))
}

// ---------- storage --------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerUse { id: String, name: String, world: u64, backups: u64, logs: u64, software: u64, other: u64, total: u64 }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageReport { servers: Vec<ServerUse>, runtimes: u64, cache: u64, items: Vec<crate::storage::Item>, free: Option<u64> }

#[tauri::command]
pub async fn storage_report(st: St<'_>) -> Result<StorageReport> {
    let st = st.inner().clone();
    let refs = st.data.lock().unwrap().servers.clone();
    let busy = !st.jobs.lock().unwrap().is_empty();
    let mut list = vec![];
    for r in refs {
        let Ok((dir, i)) = st.instance(&r.id) else { continue };
        let running = !is_stopped(&st, &r.id).await;
        list.push((r.id, i.name, dir, running));
    }
    let paths = st.paths.clone();
    let base = { let d = st.data.lock().unwrap(); store::servers_dir(&st.paths, &d.settings) };
    tokio::task::spawn_blocking(move || {
        use crate::storage::size;
        let mut servers = vec![]; let mut items = vec![];
        for (id, name, dir, running) in list {
            let level = level_name(&dir);
            let world: u64 = crate::worlds::world_folders(&dir, &level).iter().map(|p| size(p)).sum();
            let logs = size(&dir.join("logs")) + size(&dir.join("crash-reports")) + size(&dir.join(".si").join("sessions"));
            let software = ["libraries", "versions", "cache", "server.jar"].iter().map(|p| size(&dir.join(p))).sum::<u64>();
            let total = size(&dir);
            let backups = size(&crate::backups::dir_for(&dir));
            items.extend(crate::storage::server_items(&id, &name, &dir, &level, running));
            servers.push(ServerUse { id, name, world, backups, logs, software, other: total.saturating_sub(world + logs + software), total });
        }
        items.extend(crate::storage::app_items(&paths.cache(), busy));
        StorageReport { servers, runtimes: size(&paths.runtimes()), cache: size(&paths.cache()), items, free: crate::create::free_bytes(&base) }
    }).await.map_err(|e| AppError::Other(e.to_string()))
}

/// Remove exactly the ticked items. Each is checked again here; anything now blocked is skipped.
#[tauri::command]
pub async fn storage_clean(app: AppHandle, st: St<'_>, keys: Vec<String>) -> Result<String> {
    if keys.is_empty() || keys.len() > 500 { return Err(AppError::Invalid("Choose what to remove.".into())); }
    Ok(spawn_job(app, st.inner(), vec!["Removing".into()], move |st, _c, emit| async move {
        let mut freed = 0u64;
        let total = keys.len() as u64;
        for (n, key) in keys.iter().enumerate() {
            emit(0, Some(n as u64), Some(total));
            let sid = key.split('|').next().unwrap_or("");
            let (dir, level, running) = if sid == "app" { (None, String::new(), false) } else {
                let Ok((d, _)) = st.instance(sid) else { continue };
                let lv = level_name(&d);
                (Some(d), lv, !is_stopped(&st, sid).await)
            };
            // Re-check what may be in use right now.
            if sid == "app" && st.jobs.lock().unwrap().len() > 1 { continue; }
            if running && key.ends_with("|cache") { continue; }
            let recycle = key.contains("|world|");
            let paths = crate::storage::paths_for(key, dir.as_deref(), &st.paths.cache(), &level);
            let bytes: u64 = paths.iter().map(|p| crate::storage::size(p)).sum();
            let res = tokio::task::spawn_blocking(move || -> std::io::Result<()> {
                for p in paths {
                    if recycle { trash::delete(&p).map_err(|e| std::io::Error::other(e.to_string()))?; }
                    else if p.is_dir() { std::fs::remove_dir_all(&p)?; } else if p.exists() { std::fs::remove_file(&p)?; }
                }
                Ok(())
            }).await.map_err(|e| AppError::Other(e.to_string()))?;
            match res { Ok(()) => freed += bytes, Err(e) => log::warn!("storage clean {key}: {e}") }
        }
        Ok(Some(freed.to_string()))
    }))
}

// ---------- pre-generation (Chunky) ----------------------------------------------------------

/// Live pre-generation state per server (from Chunky's own console lines).
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct PregenLive { pub status: String, pub progress: Option<crate::pregen::Progress>, pub message: Option<String> }

pub struct PregenRun { pub live: PregenLive, pub _awake: Option<crate::platform::awake::Hold>, pub _busy: Option<crate::state::BusyGuard>, pub hist: Option<crate::pregen::History>, pub flushed: u64 }

fn run_entry<'a>(m: &'a mut std::collections::HashMap<String, PregenRun>, id: &str) -> &'a mut PregenRun {
    m.entry(id.to_string()).or_insert_with(|| PregenRun { live: PregenLive::default(), _awake: None, _busy: None, hist: None, flushed: 0 })
}

/// Change the job's history (kept in memory, written at most every 15 s and on every mark).
fn with_hist(st: &Arc<AppState>, id: &str, dir: &std::path::Path, f: impl FnOnce(&mut crate::pregen::History) -> bool) {
    let mut m = st.pregen.lock().unwrap();
    let e = run_entry(&mut m, id);
    let h = e.hist.get_or_insert_with(|| crate::pregen::load_history(dir));
    let force = f(h);
    let now = crate::pregen::now();
    if force || now >= e.flushed + 15 { crate::pregen::save_history(dir, h); e.flushed = now; }
}
fn mark(st: &Arc<AppState>, id: &str, dir: &std::path::Path, kind: &str) { with_hist(st, id, dir, |h| { h.mark(crate::pregen::now(), kind); true }); }
fn live_status(st: &Arc<AppState>, id: &str) -> String { st.pregen.lock().unwrap().get(id).map(|e| e.live.status.clone()).unwrap_or_default() }

fn set_live(st: &Arc<AppState>, id: &str, status: &str, msg: Option<String>) {
    let mut m = st.pregen.lock().unwrap();
    let e = run_entry(&mut m, id);
    e.live.status = status.into();
    if msg.is_some() { e.live.message = msg; }
    // Hold sleep prevention and block auto-sleep only while generating.
    if status == "running" {
        if e._awake.is_none() { e._awake = Some(crate::platform::awake::hold()); }
        if e._busy.is_none() { e._busy = Some(crate::state::busy(st, id, "Pre-generation is running")); }
    } else { e._awake = None; e._busy = None; }
}

/// Called for every console line: follows Chunky's messages for the saved job's world.
pub fn pregen_observe(st: &Arc<AppState>, id: &str, lines: &[crate::process::LogLine]) {
    use crate::pregen::Event;
    for l in lines {
        if l.mine { continue; }
        let Some(ev) = crate::pregen::parse(&l.msg) else { continue };
        let Ok(dir) = st.server_dir(id) else { return };
        let mut saved = crate::pregen::load(&dir);
        let status = live_status(st, id);
        // While starting, take Chunky's own name for the world (Paper 26.x answers with keys like
        // minecraft:overworld) so every later message and command matches.
        if let (Event::WorldSet(w), "starting", Some(j)) = (&ev, status.as_str(), saved.job.as_mut()) {
            if j.world != *w { j.world = w.clone(); crate::pregen::save(&dir, &saved); with_hist(st, id, &dir, |h| { h.world = w.clone(); true }); }
            continue;
        }
        let Some(job) = saved.job.clone() else { continue };
        let ours = |w: &str| w == job.world;
        match ev {
            Event::Update(p) if ours(&p.world) => {
                if status != "running" { set_live(st, id, "running", None); }
                with_hist(st, id, &dir, |h| { h.push(crate::pregen::Sample { t: crate::pregen::now(), pct: p.percent, chunks: p.chunks, rate: p.rate }); false });
                if let Some(e) = st.pregen.lock().unwrap().get_mut(id) { e.live.progress = Some(p); }
            }
            // Cancel was pressed while the backup ran: cancel the task Chunky just started.
            Event::Started(w) if ours(&w) && status == "cancelling" => {
                saved.active = true; crate::pregen::save(&dir, &saved);
                let (st2, id2) = (st.clone(), id.to_string());
                tauri::async_runtime::spawn(async move { let _ = st2.procs.send(&id2, &format!("chunky cancel {w}")).await; });
            }
            Event::Started(w) | Event::Continued(w) if ours(&w) => {
                let kind = if status == "starting" { "started" } else { "continued" };
                saved.active = true; saved.paused = false; crate::pregen::save(&dir, &saved);
                set_live(st, id, "running", Some(String::new())); mark(st, id, &dir, kind);
            }
            Event::Done(p) if ours(&p.world) => { saved.active = false; crate::pregen::save(&dir, &saved); if let Some(e) = st.pregen.lock().unwrap().get_mut(id) { e.live.progress = Some(p); } set_live(st, id, "done", Some("Finished.".into())); mark(st, id, &dir, "done"); }
            Event::Paused(w) if ours(&w) => { saved.paused = true; crate::pregen::save(&dir, &saved); set_live(st, id, "paused", None); mark(st, id, &dir, "paused"); }
            // Chunky also says "stopped" right after a cancel or finish: keep the end state.
            Event::Stopped(w) if ours(&w) && !matches!(status.as_str(), "cancelled" | "done" | "failed" | "cancelling") => { set_live(st, id, if saved.paused { "paused" } else { "saved" }, None); mark(st, id, &dir, "stopped"); }
            Event::Cancelled(w) if ours(&w) => { saved.active = false; saved.paused = false; crate::pregen::save(&dir, &saved); set_live(st, id, "cancelled", Some("Cancelled. Chunks already made stay in the world.".into())); mark(st, id, &dir, "cancelled"); }
            Event::AlreadyStarted => { set_live(st, id, "conflict", Some("Chunky already has a saved task for this world. Continue it, or cancel it first.".into())); }
            Event::NoTasks => {
                // Chunky has no task although the app expected one: never keep showing a job that isn't there.
                if let Some(new) = crate::pregen::on_no_tasks(&status, saved.active) {
                    saved.active = false; saved.paused = false; crate::pregen::save(&dir, &saved);
                    let msg = if new == "cancelled" { "Cancelled. Chunks already made stay in the world." } else { "Chunky has no saved task for this world, so it couldn’t carry on. Chunks already made stay in the world. Start a new pre-generation to continue." };
                    set_live(st, id, new, Some(msg.into())); mark(st, id, &dir, new);
                }
            }
            // Only after the owner pressed Cancel in the app (the app sent the cancel).
            Event::Confirm(cmd) if status == "cancelling" => {
                let (st2, id2) = (st.clone(), id.to_string());
                tauri::async_runtime::spawn(async move { let _ = st2.procs.send(&id2, &cmd).await; });
            }
            _ => {}
        }
    }
}

/// Server status changed: continue a task after a (re)start, or note that the server went away.
pub fn pregen_on_status(st: &Arc<AppState>, id: &str, status: Status) {
    let Ok(dir) = st.server_dir(id) else { return };
    let saved = crate::pregen::load(&dir);
    if saved.job.is_none() { return; }
    let cur = live_status(st, id);
    if status == Status::Running {
        let Some(job) = saved.job.filter(|_| saved.active && !saved.paused) else { return };
        if matches!(cur.as_str(), "running" | "continuing" | "starting") { return; }
        set_live(st, id, "continuing", None);
        let (st2, id2) = (st.clone(), id.to_string());
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
            let _ = st2.procs.send(&id2, &format!("chunky continue {}", job.world)).await;
        });
    } else if matches!(status, Status::Stopped | Status::Crashed) && matches!(cur.as_str(), "running" | "continuing" | "starting" | "paused" | "cancelling") {
        set_live(st, id, if saved.paused { "paused" } else if saved.active { "saved" } else { "idle" }, None);
        if saved.active { mark(st, id, &dir, "offline"); }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PregenView {
    supported: bool, reason: Option<String>, installed: bool, running: bool, players: usize,
    level: String, job: Option<crate::pregen::Job>, live: PregenLive, free: Option<u64>, awake: bool,
    history: crate::pregen::History, now: u64,
}

fn chunky_installed(dir: &std::path::Path, software: &str) -> bool {
    crate::modrinth::load_records(dir).items.iter().any(|r| r.project_id == crate::pregen::CHUNKY_PROJECT && crate::modrinth::file_on_disk(dir, software, &r.file_name).map(|(_, on)| on).unwrap_or(false))
}

#[tauri::command]
pub async fn pregen_get(st: St<'_>, id: String) -> Result<PregenView> {
    let (dir, i) = st.instance(&id)?;
    let snap = st.procs.snapshot(&id).await;
    let saved = crate::pregen::load(&dir);
    let (mut live, history) = { let m = st.pregen.lock().unwrap(); let e = m.get(&id); (e.map(|e| e.live.clone()).unwrap_or_default(), e.and_then(|e| e.hist.clone())) };
    let history = history.unwrap_or_else(|| crate::pregen::load_history(&dir));
    if live.status.is_empty() { live.status = if saved.active { if saved.paused { "paused".into() } else { "saved".into() } } else { "idle".into() }; }
    let naming = crate::pregen::naming(&i.software);
    Ok(PregenView {
        supported: naming.is_some(), reason: naming.is_none().then(|| crate::pregen::unsupported_reason(&i.software).to_string()),
        installed: chunky_installed(&dir, &i.software), running: snap.status == Status::Running, players: snap.players.len(),
        level: level_name(&dir), job: saved.job, live, free: crate::create::free_bytes(&dir), awake: crate::platform::awake::active(),
        history, now: crate::pregen::now(),
    })
}

/// Start a new pre-generation: backup first, then Chunky's own commands.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pregen_start(app: AppHandle, st: St<'_>, id: String, dim: String, shape: String, cx: i64, cz: i64, radius: u32) -> Result<String> {
    let (dir, i) = st.instance(&id)?;
    let naming = crate::pregen::naming(&i.software).ok_or_else(|| AppError::Invalid(crate::pregen::unsupported_reason(&i.software).into()))?;
    if !chunky_installed(&dir, &i.software) { return Err(AppError::Invalid("Chunky isn't installed on this server yet.".into())); }
    if st.procs.snapshot(&id).await.status != Status::Running { return Err(AppError::Busy("Start the server first: Chunky runs inside it.".into())); }
    if !matches!(shape.as_str(), "square" | "circle") { return Err(AppError::Invalid("Shape must be square or circle.".into())); }
    if !(16..=100_000).contains(&radius) || cx.abs() > 29_000_000 || cz.abs() > 29_000_000 { return Err(AppError::Invalid("Radius 16–100,000 blocks; centre within the world.".into())); }
    let level = level_name(&dir);
    let world = crate::pregen::world_name(naming, &level, &dim).ok_or_else(|| AppError::Invalid("Unknown dimension.".into()))?;
    let need = crate::pregen::estimate_bytes(crate::pregen::chunk_count(&shape, radius)).1;
    if let Some(free) = crate::create::free_bytes(&dir) { if free < need + 2_000_000_000 { return Err(AppError::Other(format!("Not enough disk space: up to {:.1} GB may be needed plus 2 GB spare, {:.1} GB free.", need as f64 / 1e9, free as f64 / 1e9))); } }
    let job = crate::pregen::Job { world: world.clone(), dim, shape: shape.clone(), cx, cz, radius };
    Ok(spawn_job(app, st.inner(), vec!["Backing up the world".into(), "Starting Chunky".into()], move |st, _c, emit| async move {
        emit(0, None, None);
        // Not "active" until Chunky itself says the task started.
        crate::pregen::save(&dir, &crate::pregen::Saved { job: Some(job.clone()), active: false, paused: false });
        let fresh = crate::pregen::History { world: world.clone(), ..Default::default() };
        crate::pregen::save_history(&dir, &fresh);
        { let mut m = st.pregen.lock().unwrap(); let e = run_entry(&mut m, &id); e.hist = Some(fresh); e.live.progress = None; }
        set_live(&st, &id, "starting", Some(String::new()));
        if let Err(e) = crate::commands2::consistent_backup(&st, &id, "Before pre-generation", Some(format!("Before pre-generating {world}")), &|_, _, _| {}).await {
            set_live(&st, &id, "failed", Some(format!("The backup failed, so pre-generation didn’t start: {e}")));
            mark(&st, &id, &dir, "failed");
            return Err(e);
        }
        emit(1, None, None);
        if live_status(&st, &id) == "cancelling" {
            set_live(&st, &id, "cancelled", Some("Cancelled before Chunky started. Nothing was generated.".into()));
            mark(&st, &id, &dir, "cancelled");
            return Ok(None);
        }
        // Pattern set explicitly: "region" is Chunky's own default and recommended (fastest) order,
        // and the app's progress picture mirrors exactly that order.
        for c in [format!("chunky world {world}"), "chunky pattern region".into(), format!("chunky shape {shape}"), format!("chunky center {} {}", job.cx, job.cz), format!("chunky radius {}", job.radius), "chunky start".into()] {
            st.procs.send(&id, &c).await?;
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        }
        // Chunky normally confirms within a second; never show a job it didn't take.
        for _ in 0..40 {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            if live_status(&st, &id) != "starting" { return Ok(None); }
        }
        set_live(&st, &id, "failed", Some("Chunky didn’t confirm the start, so nothing is being generated. The Console shows its reply.".into()));
        mark(&st, &id, &dir, "failed");
        Ok(None)
    }))
}

/// Pause, continue or cancel the saved task.
#[tauri::command]
pub async fn pregen_control(st: St<'_>, id: String, action: String) -> Result<()> {
    let st = st.inner().clone();
    let (dir, _) = st.instance(&id)?;
    let saved = crate::pregen::load(&dir);
    let job = saved.job.ok_or_else(|| AppError::NotFound("No pre-generation to control.".into()))?;
    if st.procs.snapshot(&id).await.status != Status::Running { return Err(AppError::Busy("Start the server first: Chunky runs inside it.".into())); }
    let cmd = match action.as_str() { "pause" => "pause", "continue" => "continue", "cancel" => "cancel", _ => return Err(AppError::Invalid("Unknown action.".into())) };
    let status = live_status(&st, &id);
    if status == "starting" || status == "cancelling" {
        // Chunky has no task yet (backup still running): remember the cancel; it's applied as soon as possible.
        if cmd == "cancel" { set_live(&st, &id, "cancelling", None); return Ok(()); }
        return Err(AppError::Busy("Wait a moment: the backup is still running and Chunky hasn't started yet.".into()));
    }
    if cmd == "cancel" { set_live(&st, &id, "cancelling", None); }
    st.procs.send(&id, &format!("chunky {cmd} {}", job.world)).await
}

/// Forget the app's record of a task (after Chunky said it has none), without touching the world.
#[tauri::command]
pub fn pregen_clear(st: St, id: String) -> Result<()> {
    let (dir, _) = st.instance(&id)?;
    crate::pregen::save(&dir, &crate::pregen::Saved::default());
    let _ = std::fs::remove_file(dir.join(".si/pregen-history.json"));
    st.pregen.lock().unwrap().remove(&id);
    Ok(())
}
