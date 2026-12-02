//! Phase 2 commands: settings files, file browser, players, backups, import, metrics, updates.
use crate::backups::{self, Backup, BackupSettings};
use crate::create::Progress;
use crate::error::{AppError, Result};
use crate::players::{Action, PlayerRow};
use crate::process::{Status, TickInfo};
use crate::properties::{Change, Entry};
use crate::state::AppState;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio_util::sync::CancellationToken;

type St<'a> = State<'a, Arc<AppState>>;
pub(crate) type Emit = Arc<dyn Fn(usize, Option<u64>, Option<u64>) + Send + Sync>;

fn running(st: &AppState, id: &str) -> bool {
    tauri::async_runtime::block_on(st.procs.snapshot(id)).status == Status::Running
}

// ---------- backups (used by several commands) ------------------------------------------

/// Make a consistent backup. If the server runs: turn autosave off, flush the world to disk,
/// copy, then turn autosave back on (even if copying fails).
pub async fn consistent_backup(st: &Arc<AppState>, id: &str, reason: &str, note: Option<String>, emit: &(dyn Fn(u64, u64, &str) + Send + Sync)) -> Result<Backup> {
    let dir = st.server_dir(id)?;
    let bdir = backups::dir_for(&dir);
    let _busy = crate::state::busy(st, id, "A backup is running");
    // Refuse before starting when the disk clearly can't hold it (a zip is usually smaller; keep 1 GB spare).
    let d3 = dir.clone();
    let need = tokio::task::spawn_blocking(move || backups::estimate(&d3)).await.unwrap_or(0);
    if let Some(free) = crate::create::free_bytes(&dir) {
        if free < need + 1_000_000_000 {
            return Err(AppError::Other(format!("Not enough disk space for a backup: up to {} needed plus 1 GB spare, {} free. Free some space or remove old backups first.", gb(need), gb(free))));
        }
    }
    let live = st.procs.snapshot(id).await.status == Status::Running;
    if live {
        emit(0, 0, "Saving the world");
        let since = st.procs.seq(id).await;
        st.procs.send_quiet(id, "save-off").await?;
        st.procs.send_quiet(id, "save-all flush").await?;
        let ok = st.procs.wait_for_line(id, since, |m| m.contains("Saved the game") || m.contains("Saved the world"), Duration::from_secs(120)).await;
        if !ok {
            let _ = st.procs.send_quiet(id, "save-on").await;
            return Err(AppError::Other("The server didn't confirm saving the world within 2 minutes, so no backup was made.".into()));
        }
    }
    // LuckPerms' H2 database stays locked while the server runs (Windows refuses to read it), and
    // saving doesn't unlock it. Ask LuckPerms for a full export instead and back that file up;
    // restore it with `lp import cubedock-backup`. Stopped servers copy the database itself.
    let skip = if live { backups::lp_h2_files(&dir) } else { vec![] };
    if !skip.is_empty() {
        emit(0, 0, "Exporting roles");
        if let Err(e) = lp_export(st, id, &dir).await {
            let _ = st.procs.send_quiet(id, "save-on").await;
            return Err(e);
        }
    }
    let (d2, b2, r2) = (dir.clone(), bdir.clone(), reason.to_string());
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let task = tokio::task::spawn_blocking(move || backups::create_skipping(&d2, &b2, &r2, note, &skip, |a, b| { let _ = tx.send((a, b)); }, || false));
    while let Some((a, b)) = rx.recv().await { emit(a, b, "Copying files"); }
    let res = task.await.map_err(|e| AppError::Other(e.to_string()))?;
    if live { let _ = st.procs.send_quiet(id, "save-on").await; }
    if res.is_ok() {
        if let Ok((_, i)) = st.instance(id) { if let Err(e) = backups::prune(&bdir, &i.backup) { log::warn!("backup cleanup failed: {e}"); } }
    }
    res
}

/// Run `lp export` and wait until the file is written (its size stops changing), up to 2 minutes.
async fn lp_export(st: &Arc<AppState>, id: &str, dir: &std::path::Path) -> Result<()> {
    let out = dir.join("plugins").join("LuckPerms").join(format!("{}.json.gz", backups::LP_EXPORT));
    // LuckPerms refuses to overwrite; the old file is our own previous export.
    if out.exists() { std::fs::remove_file(&out)?; }
    st.procs.send_quiet(id, &format!("lp export {}", backups::LP_EXPORT)).await?;
    let (mut last, mut same) = (None, 0);
    for _ in 0..240 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let len = std::fs::metadata(&out).map(|m| m.len()).ok().filter(|l| *l > 0);
        same = if len.is_some() && len == last { same + 1 } else { 0 };
        // Unchanged for 2 seconds and readable: done.
        if same >= 4 && std::fs::File::open(&out).is_ok() { return Ok(()); }
        last = len;
    }
    Err(AppError::Other("LuckPerms didn't finish exporting roles within 2 minutes, so no backup was made.".into()))
}

fn gb(b: u64) -> String { format!("{:.1} GB", b as f64 / 1e9) }

/// Set once at startup so background helpers can send events.
pub(crate) static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SafetyProgress { id: String, step: String, done: u64, total: u64, finished: bool }

/// Automatic backup before a risky change, if the user left that option on.
/// Sends `server://safety-backup` events so a save can show real progress instead of a
/// silent wait (a large world can take a minute or more to zip).
pub(crate) async fn safety_backup(st: &Arc<AppState>, id: &str, reason: &str) -> Result<()> {
    let (_, i) = st.instance(id)?;
    let on = match reason { "Before config edit" => i.backup.before_config, "Before update" => i.backup.before_update, "Before mod change" => i.backup.before_mods, _ => true };
    if !on { return Ok(()); }
    let send = |step: &str, done: u64, total: u64, finished: bool| {
        if let Some(app) = APP.get() { let _ = app.emit("server://safety-backup", SafetyProgress { id: id.to_string(), step: step.to_string(), done, total, finished }); }
    };
    let last = std::sync::Mutex::new(std::time::Instant::now() - Duration::from_secs(1));
    let emit = |done: u64, total: u64, step: &str| {
        // At most ~5 events a second.
        let mut l = last.lock().unwrap();
        if l.elapsed() >= Duration::from_millis(200) || (total > 0 && done >= total) { *l = std::time::Instant::now(); send(step, done, total, false); }
    };
    send("Checking disk space", 0, 0, false);
    let r = consistent_backup(st, id, reason, None, &emit).await;
    send("", 0, 0, true);
    r.map(|_| ())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupsView {
    folder: String, backups: Vec<Backup>, settings: BackupSettings, used_bytes: u64,
    /// Automatic backups the first cleanup would remove (shown until the owner approves it).
    pending_cleanup: Vec<Backup>,
    estimate_bytes: u64, free_bytes: Option<u64>,
}

#[tauri::command]
pub fn backups_list(st: St, id: String) -> Result<BackupsView> {
    let (dir, i) = st.instance(&id)?;
    let bdir = backups::dir_for(&dir);
    let l = backups::list(&bdir);
    let pending_cleanup = if i.backup.auto_cleanup_ok { vec![] } else {
        let mut all = backups::prune_plan(&l, i.backup.keep, i.backup.keep_auto, true, |b| backups::is_good(&bdir, b));
        backups::keep_rollback(&bdir, &mut all);
        let sched = backups::prune_plan(&l, i.backup.keep, i.backup.keep_auto, false, |b| backups::is_good(&bdir, b));
        all.into_iter().filter(|b| !sched.iter().any(|x| x.id == b.id)).collect()
    };
    Ok(BackupsView { folder: bdir.to_string_lossy().into(), used_bytes: l.iter().map(|b| b.size).sum(), pending_cleanup,
        estimate_bytes: backups::estimate(&dir), free_bytes: crate::create::free_bytes(&dir), backups: l, settings: i.backup })
}

/// The owner approved removing the automatic backups listed in `ids` (the preview they saw).
/// From then on, automatic backups beyond the keep count are cleaned up after each backup.
#[tauri::command]
pub fn backups_cleanup(st: St, id: String, ids: Vec<String>) -> Result<u32> {
    let (dir, mut i) = st.instance(&id)?;
    let bdir = backups::dir_for(&dir);
    let mut plan = backups::prune_plan(&backups::list(&bdir), i.backup.keep, i.backup.keep_auto, true, |b| backups::is_good(&bdir, b));
    backups::keep_rollback(&bdir, &mut plan);
    // Only delete what the owner saw and what the rules still allow.
    let mut n = 0;
    for b in plan.iter().filter(|b| ids.contains(&b.id)) { backups::delete(&bdir, &b.id)?; n += 1; }
    i.backup.auto_cleanup_ok = true;
    crate::store::save_instance(&dir, &i)?;
    Ok(n)
}

#[tauri::command]
pub fn backups_settings(st: St, id: String, settings: BackupSettings) -> Result<()> {
    if !(1..=168).contains(&settings.every_hours) || !(1..=100).contains(&settings.keep) || !(1..=100).contains(&settings.keep_auto) {
        return Err(AppError::Invalid("Backups: every 1–168 hours, keep 1–100.".into()));
    }
    let (dir, mut i) = st.instance(&id)?;
    // Approval of automatic cleanup is only given through backups_cleanup.
    i.backup = BackupSettings { last_scheduled: i.backup.last_scheduled, auto_cleanup_ok: i.backup.auto_cleanup_ok, ..settings };
    crate::store::save_instance(&dir, &i)
}

pub(crate) fn spawn_job<F, Fut>(app: AppHandle, st: &Arc<AppState>, steps: Vec<String>, f: F) -> String
where F: FnOnce(Arc<AppState>, CancellationToken, Emit) -> Fut + Send + 'static,
      Fut: std::future::Future<Output = Result<Option<String>>> + Send + 'static {
    let job_id = uuid::Uuid::new_v4().to_string();
    let cancel = CancellationToken::new();
    st.jobs.lock().unwrap().insert(job_id.clone(), cancel.clone());
    let st = st.clone();
    let jid = job_id.clone();
    tauri::async_runtime::spawn(async move {
        let a2 = app.clone();
        let j2 = jid.clone();
        let emit: Emit = Arc::new(move |step, done, total| {
            let _ = a2.emit("job://progress", Progress { job_id: j2.clone(), step, steps: steps.clone(), done, total, note: None });
        });
        let r = f(st.clone(), cancel, emit).await;
        st.jobs.lock().unwrap().remove(&jid);
        let payload = match r {
            Ok(sid) => serde_json::json!({"jobId": jid, "ok": true, "serverId": sid, "error": null}),
            Err(e) => serde_json::json!({"jobId": jid, "ok": false, "serverId": null, "error": e}),
        };
        let _ = app.emit("job://done", payload);
    });
    job_id
}

#[tauri::command]
pub fn backup_now(app: AppHandle, st: St, id: String, note: Option<String>) -> Result<String> {
    st.server_dir(&id)?;
    let note = note.map(|n| n.chars().take(200).collect::<String>()).filter(|n| !n.trim().is_empty());
    Ok(spawn_job(app, st.inner(), vec!["Saving the world".into(), "Copying files".into()], move |st, _c, emit| async move {
        consistent_backup(&st, &id, "Manual", note, &move |a, b, phase| emit(if phase == "Copying files" { 1 } else { 0 }, Some(a), Some(b))).await?;
        Ok(None)
    }))
}

#[tauri::command]
pub fn backup_restore(app: AppHandle, st: St, id: String, backup_id: String) -> Result<String> {
    st.server_dir(&id)?;
    Ok(spawn_job(app, st.inner(), vec!["Stopping the server".into(), "Saving the current state as a backup".into(), "Restoring files".into()], move |st, _c, emit| async move {
        emit(0, None, None);
        if st.procs.snapshot(&id).await.pid.is_some() {
            let _ = st.procs.stop(&id, None).await;
            if !st.procs.wait_all_stopped_one(&id, Duration::from_secs(120)).await {
                return Err(AppError::Other("The server didn't stop, so nothing was restored. Stop it (or force stop) and try again.".into()));
            }
        }
        emit(1, None, None);
        consistent_backup(&st, &id, "Before restore", None, &|_, _, _| {}).await?;
        emit(2, None, None);
        let dir = st.server_dir(&id)?;
        let bdir = backups::dir_for(&dir);
        let e2 = emit.clone();
        tokio::task::spawn_blocking(move || backups::restore(&dir, &bdir, &backup_id, |a, b| e2(2, Some(a as u64), Some(b as u64)))).await.map_err(|e| AppError::Other(e.to_string()))??;
        Ok(None)
    }))
}

/// True when this backup was made while the server ran with LuckPerms: its roles are in an
/// export file that must be brought back with `lp import`.
#[tauri::command]
pub fn backup_roles_export_only(st: St, id: String, backup_id: String) -> Result<bool> {
    let dir = st.server_dir(&id)?;
    Ok(backups::has_lp_export_only(&backups::dir_for(&dir), &backup_id))
}

#[tauri::command]
pub fn backup_delete(st: St, id: String, backup_id: String) -> Result<()> {
    let dir = st.server_dir(&id)?;
    backups::delete(&backups::dir_for(&dir), &backup_id)
}

/// Runs in the background: scheduled backups and the tick-time probe.
pub fn start_background(st: Arc<AppState>) {
    let s1 = st.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            // Each probe adds 4 lines to the server's own log file, so keep it infrequent.
            tokio::time::sleep(Duration::from_secs(10)).await;
            for id in s1.procs.any_active().await { s1.procs.probe(&id).await; }
        }
    });
    let s2 = st.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(15)).await;
            sleep_tick(&s2).await;
        }
    });
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let refs = st.data.lock().unwrap().servers.clone();
            for r in refs {
                let Ok((dir, mut i)) = st.instance(&r.id) else { continue };
                if !i.backup.scheduled || !dir.join("world").exists() { continue; }
                let now = time::OffsetDateTime::now_utc().unix_timestamp();
                let due = i.backup.last_scheduled.is_none_or(|t| now - t >= i.backup.every_hours as i64 * 3600);
                if !due { continue; }
                match consistent_backup(&st, &r.id, "Scheduled", None, &|_, _, _| {}).await {
                    Ok(_) => {
                        i.backup.last_scheduled = Some(now);
                        let _ = crate::store::save_instance(&dir, &i);
                    }
                    Err(e) => log::warn!("scheduled backup failed for {}: {e}", r.id),
                }
            }
        }
    });
}

// ---------- server.properties ------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PropsView { entries: Vec<Entry>, running: bool }

#[tauri::command]
pub fn props_get(st: St, id: String) -> Result<PropsView> {
    let dir = st.server_dir(&id)?;
    let text = std::fs::read_to_string(dir.join("server.properties")).map_err(|_| AppError::NotFound("server.properties doesn't exist yet. Start the server once to create it.".into()))?;
    Ok(PropsView { entries: crate::properties::entries(&text), running: running(&st, &id) })
}

#[tauri::command]
pub async fn props_save(st: St<'_>, id: String, changes: Vec<Change>) -> Result<bool> {
    let st = st.inner().clone();
    let (dir, mut i) = st.instance(&id)?;
    let path = dir.join("server.properties");
    let text = std::fs::read_to_string(&path)?;
    let others: Vec<u16> = crate::create::registered_ports(&st).into_iter().filter(|p| *p != i.java_port).collect();
    crate::properties::validate(&text, &changes, &others)?;
    safety_backup(&st, &id, "Before config edit").await?;
    // Re-read in case the server rewrote the file while the backup ran.
    let text = std::fs::read_to_string(&path)?;
    crate::fsx::atomic_write(&path, crate::properties::apply(&text, &changes).as_bytes())?;
    for c in &changes {
        match c.key.as_str() {
            "server-port" => i.java_port = c.value.parse().unwrap_or(i.java_port),
            "max-players" => i.max_players = c.value.parse().unwrap_or(i.max_players),
            "motd" => i.motd = c.value.clone(),
            _ => {}
        }
    }
    crate::store::save_instance(&dir, &i)?;
    Ok(st.procs.snapshot(&id).await.status == Status::Running)
}

// ---------- other config files --------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigFile { path: String, format: crate::configs::Format }

#[tauri::command]
pub fn config_files(st: St, id: String) -> Result<Vec<ConfigFile>> {
    let dir = st.server_dir(&id)?;
    let mut out = vec![];
    for e in walkdir::WalkDir::new(&dir).max_depth(3).follow_links(false).into_iter().flatten() {
        if !e.file_type().is_file() { continue; }
        let rel = e.path().strip_prefix(&dir).unwrap().to_string_lossy().replace('\\', "/");
        let top = rel.split('/').next().unwrap_or("");
        if top.starts_with('.') { continue; }
        if matches!(top, "libraries" | "versions" | "cache" | "logs" | "world" | "world_nether" | "world_the_end" | ".si" | "crash-reports") { continue; }
        if rel == "server.properties" || rel == "instance.json" || rel.ends_with("-players.json") || rel.ends_with("-ips.json") || matches!(rel.as_str(), "ops.json" | "whitelist.json" | "usercache.json" | "version_history.json") { continue; }
        let f = crate::configs::format_of(&rel);
        if f == crate::configs::Format::Other { continue; }
        if e.metadata().map(|m| m.len()).unwrap_or(0) > crate::files::MAX_TEXT { continue; }
        out.push(ConfigFile { path: rel, format: f });
    }
    out.sort_by(|a, b| a.path.matches('/').count().cmp(&b.path.matches('/').count()).then(a.path.cmp(&b.path)));
    Ok(out)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigView { text: String, format: crate::configs::Format, scalars: Vec<crate::configs::Scalar> }

#[tauri::command]
pub fn config_read(st: St, id: String, path: String) -> Result<ConfigView> {
    let dir = st.server_dir(&id)?;
    let t = crate::files::read_text(&dir, &path)?;
    let text = t.text.ok_or_else(|| AppError::Invalid("This file can't be shown as text.".into()))?;
    let format = crate::configs::format_of(&path);
    Ok(ConfigView { scalars: crate::configs::scalars(&text, format), text, format })
}

#[tauri::command]
pub async fn config_set_values(st: St<'_>, id: String, path: String, values: Vec<(usize, String)>) -> Result<()> {
    let st = st.inner().clone();
    let dir = st.server_dir(&id)?;
    let fmt = crate::configs::format_of(&path);
    let mut text = crate::files::read_text(&dir, &path)?.text.ok_or_else(|| AppError::Invalid("Not a text file.".into()))?;
    for (line, v) in &values { text = crate::configs::set_scalar(&text, fmt, *line, v)?; }
    crate::configs::check_syntax(&text, fmt)?;
    safety_backup(&st, &id, "Before config edit").await?;
    crate::files::write_text(&dir, &path, &text, &history_dir(&dir))
}

#[tauri::command]
pub async fn config_save_raw(st: St<'_>, id: String, path: String, text: String) -> Result<()> {
    let st = st.inner().clone();
    let dir = st.server_dir(&id)?;
    crate::configs::check_syntax(&text, crate::configs::format_of(&path))?;
    if path.replace('\\', "/") == "server.properties" {
        let p = crate::properties::parse(&text);
        if let Some(msg) = p.iter().find_map(|(k, v)| crate::properties::unsafe_value(k, v)) {
            return Err(AppError::Invalid(msg.into()));
        }
    }
    safety_backup(&st, &id, "Before config edit").await?;
    crate::files::write_text(&dir, &path, &text, &history_dir(&dir))
}

fn history_dir(server_dir: &Path) -> PathBuf { backups::dir_for(server_dir).join("file-history") }

// ---------- files -------------------------------------------------------------------------

#[tauri::command]
pub fn files_list(st: St, id: String, path: String) -> Result<Vec<crate::files::Node>> { crate::files::list(&st.server_dir(&id)?, &path) }

#[tauri::command]
pub fn file_read(st: St, id: String, path: String) -> Result<crate::files::TextFile> { crate::files::read_text(&st.server_dir(&id)?, &path) }

#[tauri::command]
pub async fn file_write(st: St<'_>, id: String, path: String, text: String) -> Result<()> { config_save_raw(st, id, path, text).await }

#[tauri::command]
pub fn file_delete(st: St, id: String, path: String) -> Result<()> { crate::files::delete(&st.server_dir(&id)?, &path) }

// ---------- players ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayersView { rows: Vec<PlayerRow>, whitelist_on: bool, online_mode: bool, running: bool }

fn prop(dir: &Path, key: &str) -> Option<String> {
    crate::properties::parse(&std::fs::read_to_string(dir.join("server.properties")).unwrap_or_default()).into_iter().find(|(k, _)| k == key).map(|(_, v)| v)
}

#[tauri::command]
pub async fn players_list(st: St<'_>, id: String) -> Result<PlayersView> {
    let dir = st.server_dir(&id)?;
    let s = st.procs.snapshot(&id).await;
    Ok(PlayersView {
        rows: crate::players::rows(&dir, &s.players),
        whitelist_on: prop(&dir, "white-list").as_deref() == Some("true"),
        online_mode: prop(&dir, "online-mode").as_deref() != Some("false"),
        running: s.status == Status::Running,
    })
}

#[tauri::command]
pub async fn player_action(st: St<'_>, id: String, name: String, action: Action) -> Result<String> {
    let dir = st.server_dir(&id)?;
    let name = name.trim().trim_start_matches('@').to_string();
    let live = st.procs.snapshot(&id).await.status == Status::Running;
    let online_mode = prop(&dir, "online-mode").as_deref() != Some("false");
    if action == Action::Kick {
        if !live { return Err(AppError::Busy("Kicking only works while the server is running.".into())); }
        st.procs.send(&id, &crate::players::command(action, &name).unwrap()).await?;
        return Ok(name);
    }
    // Resolve first so typos are caught with a clear message, whatever the server state.
    let profile = crate::players::resolve(&st.http, &name, online_mode).await?;
    if live {
        if profile.name.starts_with(crate::players::BEDROCK_PREFIX) {
            return Err(AppError::Busy("Bedrock players can be added while the server is stopped. Stop it, then add them.".into()));
        }
        st.procs.send(&id, &crate::players::command(action, &profile.name).unwrap()).await?;
    } else {
        crate::players::apply_offline(&dir, action, &profile)?;
    }
    Ok(profile.name)
}

#[tauri::command]
pub async fn whitelist_set(st: St<'_>, id: String, on: bool) -> Result<()> {
    let dir = st.server_dir(&id)?;
    let path = dir.join("server.properties");
    let text = std::fs::read_to_string(&path)?;
    let v = if on { "true" } else { "false" };
    let mut ch = vec![Change { key: "white-list".into(), value: v.into() }];
    if crate::properties::parse(&text).iter().any(|(k, _)| k == "enforce-whitelist") { ch.push(Change { key: "enforce-whitelist".into(), value: v.into() }); }
    crate::fsx::atomic_write(&path, crate::properties::apply(&text, &ch).as_bytes())?;
    if st.procs.snapshot(&id).await.status == Status::Running {
        st.procs.send(&id, if on { "whitelist on" } else { "whitelist off" }).await?;
    }
    Ok(())
}

// ---------- metrics, memory, updates, import ------------------------------------------------

#[tauri::command]
pub async fn server_tick(st: St<'_>, id: String) -> Result<TickInfo> { st.server_dir(&id)?; Ok(st.procs.tick(&id).await) }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Budget { total_mb: u64, available_mb: u64, servers_mb: u64 }

/// Memory for the budget bar: what our server processes really use, and what's free.
#[tauri::command]
pub async fn memory_budget(st: St<'_>) -> Result<Budget> {
    let m = crate::platform::memory();
    let mut pids = vec![];
    for id in st.procs.any_active().await { if let Some(p) = st.procs.snapshot(&id).await.pid { pids.push(p); } }
    let mut sys = sysinfo::System::new();
    let ps: Vec<sysinfo::Pid> = pids.iter().map(|p| sysinfo::Pid::from_u32(*p)).collect();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&ps), true);
    let used: u64 = ps.iter().filter_map(|p| sys.process(*p)).map(|p| p.memory() / 1_048_576).sum();
    Ok(Budget { total_mb: m.total_mb, available_mb: m.available_mb, servers_mb: used })
}


#[tauri::command]
pub fn import_inspect(st: St, path: String) -> Result<crate::import::Report> {
    let p = PathBuf::from(&path);
    if !p.is_absolute() { return Err(AppError::Invalid("Choose a folder.".into())); }
    let taken = crate::create::registered_ports(&st);
    if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("zip")) {
        // Peek inside without extracting everything: unpack to a temp folder first.
        let tmp = st.paths.cache().join("import-peek");
        let _ = std::fs::remove_dir_all(&tmp);
        crate::fsx::safe_unzip(&p, &tmp, |_, _| {}, || false)?;
        let mut r = crate::import::inspect(&crate::import::server_root(&tmp), &taken)?;
        r.source = path;
        r.name = p.file_stem().map(|n| n.to_string_lossy().to_string()).unwrap_or(r.name);
        return Ok(r);
    }
    crate::import::inspect(&p, &taken)
}

#[tauri::command]
pub fn import_start(app: AppHandle, st: St, req: crate::import::ImportRequest) -> Result<String> {
    let job_id = uuid::Uuid::new_v4().to_string();
    let cancel = CancellationToken::new();
    st.jobs.lock().unwrap().insert(job_id.clone(), cancel.clone());
    let st = st.inner().clone();
    let jid = job_id.clone();
    tauri::async_runtime::spawn(async move {
        let a2 = app.clone();
        let r = crate::import::run(st.clone(), jid.clone(), req, cancel, move |p| { let _ = a2.emit("job://progress", p); }).await;
        st.jobs.lock().unwrap().remove(&jid);
        let payload = match r {
            Ok(sid) => serde_json::json!({"jobId": jid, "ok": true, "serverId": sid, "error": null}),
            Err(e) => serde_json::json!({"jobId": jid, "ok": false, "serverId": null, "error": e}),
        };
        let _ = app.emit("job://done", payload);
    });
    Ok(job_id)
}

/// Change a stopped server's memory (MB). Used by the overload warning and settings.
#[tauri::command]
pub fn set_memory(st: St, id: String, ram_mb: u32) -> Result<()> {
    let total = crate::platform::memory().total_mb;
    if ram_mb < 512 || ram_mb as u64 > total { return Err(AppError::Invalid("Memory must be between 0.5 GB and this PC's total memory.".into())); }
    let (dir, mut i) = st.instance(&id)?;
    i.ram_mb = ram_mb;
    crate::store::save_instance(&dir, &i)
}

/// One auto-sleep check for every server.
async fn sleep_tick(st: &Arc<AppState>) {
    let refs = st.data.lock().unwrap().servers.clone();
    let now = time::OffsetDateTime::now_utc().unix_timestamp();
    for r in refs {
        let Ok((_, i)) = st.instance(&r.id) else { continue };
        let snap = st.procs.snapshot(&r.id).await;
        let running = snap.status == Status::Running;
        let busy = st.busy.lock().unwrap().get(&r.id).cloned();
        let since = st.idle.lock().unwrap().get(&r.id).copied();
        let (view, act) = crate::sleep::decide(&i.sleep, crate::sleep::supported(&i.software), running, snap.players.len(), busy.as_deref(), since, now);
        match view.idle_since { Some(t) => { st.idle.lock().unwrap().insert(r.id.clone(), t); } None => { st.idle.lock().unwrap().remove(&r.id); } }
        st.sleep_view.lock().unwrap().insert(r.id.clone(), view);
        if act == crate::sleep::Action::Stop {
            st.procs.note(&r.id, &format!("Auto-sleep: nobody was online for {} minutes, so the server is saving and stopping. Players can't join until it is started again.", i.sleep.minutes)).await;
            if st.procs.stop(&r.id, None).await.is_ok() { st.idle.lock().unwrap().remove(&r.id); }
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SleepView { settings: crate::sleep::SleepSettings, state: Option<crate::sleep::SleepState>, supported: bool }

#[tauri::command]
pub fn sleep_get(st: St, id: String) -> Result<SleepView> {
    let (_, i) = st.instance(&id)?;
    Ok(SleepView { state: st.sleep_view.lock().unwrap().get(&id).cloned(), supported: crate::sleep::supported(&i.software), settings: i.sleep })
}

#[tauri::command]
pub fn sleep_set(st: St, id: String, settings: crate::sleep::SleepSettings) -> Result<()> {
    if !(5..=240).contains(&settings.minutes) { return Err(AppError::Invalid("Choose 5 to 240 minutes.".into())); }
    let (dir, mut i) = st.instance(&id)?;
    if settings.enabled && !crate::sleep::supported(&i.software) { return Err(AppError::Invalid("Auto-sleep isn't available on a proxy.".into())); }
    i.sleep = settings;
    st.idle.lock().unwrap().remove(&id);
    crate::store::save_instance(&dir, &i)
}
