//! IPC for Phase 3C: roles (LuckPerms).

use crate::error::{AppError, Result};
use crate::process::Status;
use crate::roles::{self, Role};
use crate::state::AppState;
use serde::Serialize;
use std::sync::Arc;
use std::time::Duration;
use tauri::State;

type St<'a> = State<'a, Arc<AppState>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RolesView {
    supported: bool, reason: Option<String>, installed: bool, running: bool, loaded: bool,
    roles: Vec<Role>, applied: Vec<Role>, members: Vec<(String, String)>, ops: Vec<String>,
    catalog: &'static [roles::Cmd], presets: Vec<Role>,
}

fn lp_installed(dir: &std::path::Path, software: &str) -> bool {
    crate::modrinth::load_records(dir).items.iter().any(|r| r.project_id == roles::LUCKPERMS_PROJECT && crate::modrinth::file_on_disk(dir, software, &r.file_name).map(|(_, on)| on).unwrap_or(false))
}

fn ops(dir: &std::path::Path) -> Vec<String> {
    std::fs::read(dir.join("ops.json")).ok().and_then(|b| serde_json::from_slice::<Vec<serde_json::Value>>(&b).ok()).unwrap_or_default()
        .iter().filter_map(|v| v.get("name").and_then(|n| n.as_str()).map(|n| n.to_string())).collect()
}

/// Send a console command and return the lines that followed within `wait`.
async fn ask(st: &AppState, id: &str, cmd: &str, wait: Duration) -> Result<Vec<String>> {
    let since = st.procs.seq(id).await;
    st.procs.send(id, cmd).await?;
    tokio::time::sleep(wait).await;
    Ok(st.procs.lines_since(id, since).await)
}

/// Whether LuckPerms has loaded in the running server (its commands answer).
async fn lp_loaded(st: &AppState, id: &str) -> bool {
    st.procs.snapshot(id).await.status == Status::Running
        && st.procs.log(id).await.iter().any(|l| l.msg.contains("[LuckPerms]") && (l.msg.contains("Enabling") || l.msg.contains("Successfully enabled")))
}

#[tauri::command]
pub async fn roles_get(st: St<'_>, id: String) -> Result<RolesView> {
    let (dir, i) = st.instance(&id)?;
    let sup = roles::supported(&i.software);
    let s = roles::load(&dir);
    Ok(RolesView {
        supported: sup.is_ok(), reason: sup.err().map(str::to_string), installed: lp_installed(&dir, &i.software),
        running: st.procs.snapshot(&id).await.status == Status::Running, loaded: lp_loaded(&st, &id).await,
        roles: s.roles, applied: s.applied, members: s.members, ops: ops(&dir), catalog: roles::CATALOG, presets: roles::presets(),
    })
}

fn check_roles(list: &[Role]) -> Result<()> {
    let mut keys = std::collections::HashSet::new();
    for r in list {
        if roles::slug(&r.key).as_deref() != Some(r.key.as_str()) { return Err(AppError::Invalid(format!("“{}” isn't a usable role name.", r.name))); }
        if !keys.insert(r.key.clone()) { return Err(AppError::Invalid(format!("Two roles are called “{}”.", r.name))); }
        if r.name.trim().is_empty() || r.name.chars().count() > 24 { return Err(AppError::Invalid("Role names are 1–24 characters.".into())); }
        if r.weight > 1000 { return Err(AppError::Invalid("Role level must be 0–1000.".into())); }
        if let Some(n) = r.nodes.iter().find(|n| !roles::valid_node(n)) { return Err(AppError::Invalid(format!("“{n}” isn't a valid permission."))); }
        if r.nodes.len() > 300 { return Err(AppError::Invalid("A role can have up to 300 commands.".into())); }
    }
    if list.len() > 20 { return Err(AppError::Invalid("Up to 20 roles.".into())); }
    Ok(())
}

/// Save the role definitions (not yet on the server: `roles_apply` does that).
#[tauri::command]
pub fn roles_save(st: St, id: String, roles: Vec<Role>) -> Result<()> {
    let (dir, _) = st.instance(&id)?;
    check_roles(&roles)?;
    let mut s = roles::load(&dir);
    // Members of a removed role lose it when the change is applied.
    s.members.retain(|(_, k)| roles.iter().any(|r| &r.key == k));
    s.roles = roles;
    roles::save(&dir, &s)
}

async fn require_lp(st: &AppState, id: &str) -> Result<(std::path::PathBuf, crate::store::Instance)> {
    let (dir, i) = st.instance(id)?;
    roles::supported(&i.software).map_err(|e| AppError::Invalid(e.into()))?;
    if !lp_installed(&dir, &i.software) { return Err(AppError::Invalid("LuckPerms isn't installed on this server yet.".into())); }
    if !lp_loaded(st, id).await { return Err(AppError::Busy("Start the server (with LuckPerms loaded) to change roles: LuckPerms runs inside it.".into())); }
    Ok((dir, i))
}

/// Bring the server's app-made LuckPerms groups in line with the saved roles.
#[tauri::command]
pub async fn roles_apply(st: St<'_>, id: String) -> Result<u32> {
    let (dir, _) = require_lp(&st, &id).await?;
    let mut s = roles::load(&dir);
    let existing = roles::parse_groups(&ask(&st, &id, "lp listgroups", Duration::from_millis(1500)).await?);
    let cmds = roles::sync_commands(&s.roles, &s.applied, &existing)
        .map_err(|g| AppError::Invalid(format!("LuckPerms already has a group called “{g}” that this app didn't make. It won't be changed; rename that role in the app.")))?;
    let removed: Vec<String> = s.applied.iter().filter(|a| !s.roles.iter().any(|r| r.key == a.key)).map(|a| a.key.clone()).collect();
    for c in &cmds { st.procs.send(&id, c).await?; tokio::time::sleep(Duration::from_millis(120)).await; }
    s.applied = s.roles.clone();
    s.members.retain(|(_, k)| !removed.contains(k));
    roles::save(&dir, &s)?;
    Ok(cmds.len() as u32)
}

/// LuckPerms only finds players by name after they joined once, so the app always uses the UUID
/// (Mojang for Java players, the Floodgate form for Bedrock ".name" players).
async fn uuid_of(st: &AppState, dir: &std::path::Path, player: &str) -> Result<String> {
    let props = std::fs::read_to_string(dir.join("server.properties")).unwrap_or_default();
    let online = !props.lines().any(|l| l.trim() == "online-mode=false");
    Ok(crate::players::resolve(&st.http, player, online).await?.uuid)
}

/// Give a player one app role (or none). Optionally remove OP, only when the owner confirmed it.
#[tauri::command]
pub async fn role_assign(st: St<'_>, id: String, player: String, role: Option<String>, remove_op: bool) -> Result<()> {
    let (dir, _) = require_lp(&st, &id).await?;
    let uuid = uuid_of(&st, &dir, &player).await?;
    let mut s = roles::load(&dir);
    if let Some(k) = &role { if !s.applied.iter().any(|r| &r.key == k) { return Err(AppError::Invalid("Apply the roles to the server first.".into())); } }
    for r in &s.applied {
        if role.as_deref() != Some(r.key.as_str()) { st.procs.send(&id, &format!("lp user {uuid} parent remove {}", roles::group(&r.key))).await?; }
    }
    if let Some(k) = &role { st.procs.send(&id, &format!("lp user {uuid} parent add {}", roles::group(k))).await?; }
    if remove_op && crate::players::valid_name(&player) && !player.starts_with('.') { st.procs.send(&id, &format!("deop {player}")).await?; }
    let low = player.to_lowercase();
    s.members.retain(|(p, _)| p != &low);
    if let Some(k) = role { s.members.push((low, k)); }
    roles::save(&dir, &s)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckRow { node: String, allowed: Option<bool> }

/// Ask LuckPerms whether `player` has each node of the catalog (LuckPerms' own check).
#[tauri::command]
pub async fn roles_check(st: St<'_>, id: String, player: String) -> Result<Vec<CheckRow>> {
    let (dir, _) = require_lp(&st, &id).await?;
    let uuid = uuid_of(&st, &dir, &player).await?;
    let mut out = vec![];
    for c in roles::CATALOG.iter().filter(|c| c.node.starts_with("minecraft.")) {
        let lines = ask(&st, &id, &format!("lp user {uuid} permission check {}", c.node), Duration::from_millis(700)).await?;
        out.push(CheckRow { node: c.node.into(), allowed: lines.iter().find_map(|l| roles::parse_check(l)) });
    }
    Ok(out)
}

// ---------- notifications ---------------------------------------------------------------------

use crate::notify::{self, Event, NotifySettings};
use tauri::AppHandle;

/// Last status seen per server, so a crash is reported once.
static LAST: std::sync::Mutex<Vec<(String, Status)>> = std::sync::Mutex::new(Vec::new());
/// Discord sends go one at a time, in order, with Discord's own wait on 429.
static DISCORD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub fn notify_status(app: &AppHandle, st: &Arc<AppState>, id: &str, status: Status) {
    let prev = {
        let mut l = LAST.lock().unwrap();
        let prev = l.iter().find(|(i, _)| i == id).map(|x| x.1);
        l.retain(|(i, _)| i != id);
        l.push((id.to_string(), status));
        prev
    };
    if status == Status::Crashed && prev != Some(Status::Crashed) { dispatch(app, st, id, Event::Crash); }
}

pub fn notify_lines(app: &AppHandle, st: &Arc<AppState>, id: &str, lines: &[crate::process::LogLine]) {
    for l in lines.iter().filter(|l| !l.mine) {
        if let Some((joined, name)) = crate::process::player_event(&l.msg) {
            dispatch(app, st, id, if joined { Event::Join(name) } else { Event::Leave(name) });
        }
    }
}

fn dispatch(app: &AppHandle, st: &Arc<AppState>, id: &str, ev: Event) {
    let Ok((_, i)) = st.instance(id) else { return };
    let (title, body) = ev.text(&i.name);
    if i.notify.windows && ev.wanted(&i.notify.windows_events) {
        use tauri_plugin_notification::NotificationExt;
        if let Err(e) = app.notification().builder().title(&title).body(&body).show() { log::warn!("Windows alert failed: {e}"); }
    }
    if i.notify.discord && ev.wanted(&i.notify.discord_events) {
        let (st, id) = (st.clone(), id.to_string());
        tauri::async_runtime::spawn(async move { let _ = send_discord(&st, &id, &body).await; });
    }
}

async fn send_discord(st: &AppState, id: &str, text: &str) -> Result<()> {
    let url = notify::webhook_get(id).ok_or_else(|| AppError::NotFound("No Discord webhook saved for this server.".into()))?;
    let _one = DISCORD.lock().await;
    for _ in 0..3 {
        let (code, wait) = st.http.post_status(&url, &notify::discord_body(text)).await?;
        match code {
            200..=299 => return Ok(()),
            429 => tokio::time::sleep(Duration::from_secs_f64(wait.unwrap_or(2.0).clamp(0.5, 60.0))).await,
            404 | 401 => {
                // Discord says this webhook no longer exists: stop using it.
                if let Ok((dir, mut i)) = st.instance(id) { i.notify.discord = false; let _ = crate::store::save_instance(&dir, &i); }
                return Err(AppError::Invalid("Discord says this webhook doesn't exist any more, so Discord messages were turned off. Make a new webhook and save it.".into()));
            }
            c => return Err(AppError::Other(format!("Discord didn't accept the message (HTTP {c})."))),
        }
    }
    Err(AppError::Other("Discord asked to slow down; try again in a minute.".into()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotifyView { settings: NotifySettings, webhook_saved: bool }

#[tauri::command]
pub fn notify_get(st: St, id: String) -> Result<NotifyView> {
    let (_, i) = st.instance(&id)?;
    Ok(NotifyView { settings: i.notify, webhook_saved: notify::webhook_get(&id).is_some() })
}

#[tauri::command]
pub fn notify_set(st: St, id: String, settings: NotifySettings) -> Result<()> {
    let (dir, mut i) = st.instance(&id)?;
    if settings.discord && notify::webhook_get(&id).is_none() { return Err(AppError::Invalid("Save a Discord webhook first.".into())); }
    i.notify = settings;
    crate::store::save_instance(&dir, &i)
}

#[tauri::command]
pub fn notify_webhook_save(st: St, id: String, url: String) -> Result<()> {
    st.instance(&id)?;
    if !notify::valid_webhook(&url) { return Err(AppError::Invalid("That isn't a Discord webhook link. In Discord: Server Settings → Integrations → Webhooks → Copy Webhook URL.".into())); }
    notify::webhook_set(&id, url.trim()).map_err(AppError::Other)
}

#[tauri::command]
pub fn notify_webhook_clear(st: St, id: String) -> Result<()> {
    let (dir, mut i) = st.instance(&id)?;
    notify::webhook_clear(&id);
    i.notify.discord = false;
    crate::store::save_instance(&dir, &i)
}

/// Send a test alert to Windows or Discord.
#[tauri::command]
pub async fn notify_test(app: AppHandle, st: St<'_>, id: String, target: String) -> Result<()> {
    let (_, i) = st.instance(&id)?;
    let text = format!("Test from CubeDock for {}. Notifications work.", notify::clean(&i.name));
    match target.as_str() {
        "windows" => { use tauri_plugin_notification::NotificationExt; app.notification().builder().title("CubeDock").body(&text).show().map_err(|e| AppError::Other(e.to_string())) }
        "discord" => send_discord(&st, &id, &text).await,
        _ => Err(AppError::Invalid("Unknown target.".into())),
    }
}

// ---------- player stats ----------------------------------------------------------------------

pub fn stats_lines(st: &Arc<AppState>, id: &str, lines: &[crate::process::LogLine]) {
    let evs: Vec<(bool, String)> = lines.iter().filter(|l| !l.mine).filter_map(|l| crate::process::player_event(&l.msg)).collect();
    if evs.is_empty() { return; }
    let Ok(dir) = st.server_dir(id) else { return };
    let mut s = crate::stats::load(&dir);
    let now = crate::pregen::now();
    for (joined, name) in evs { if joined { s.join(&name, now) } else { s.leave(&name, now) } }
    crate::stats::save(&dir, &s);
}

pub fn stats_status(st: &Arc<AppState>, id: &str, status: Status) {
    if !matches!(status, Status::Stopped | Status::Crashed) { return; }
    let Ok(dir) = st.server_dir(id) else { return };
    let mut s = crate::stats::load(&dir);
    if s.players.iter().any(|p| p.sessions.last().is_some_and(|x| x.leave.is_none())) { s.close_all(crate::pregen::now()); crate::stats::save(&dir, &s); }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatsRow { name: String, uuid: Option<String>, online: bool, tracked: Option<crate::stats::Tracked>, game: Option<crate::stats::Game> }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatsView {
    tracking_since: Option<u64>, rows: Vec<StatsRow>, level: String, world_files: bool,
    companion_supported: bool, companion_reason: Option<String>, companion_installed: bool, companion_current: bool, allow_others: bool, running: bool,
}

fn companion_path(dir: &std::path::Path) -> std::path::PathBuf { dir.join("plugins").join(crate::stats::COMPANION_FILE) }
fn companion_cfg(dir: &std::path::Path) -> std::path::PathBuf { dir.join("plugins").join("ServerInstanceStats").join("config.yml") }

#[tauri::command]
pub async fn stats_get(st: St<'_>, id: String) -> Result<StatsView> {
    let (dir, i) = st.instance(&id)?;
    let snap = st.procs.snapshot(&id).await;
    let level = crate::commands4::level_name(&dir);
    let store = crate::stats::load(&dir);
    let world = crate::stats::read_world(&dir, &level);
    let mut rows: Vec<StatsRow> = vec![];
    for t in &store.players {
        let cache = crate::stats::usercache(&dir);
        let uuid = cache.iter().find(|(_, n)| n.eq_ignore_ascii_case(&t.name)).map(|x| x.0.clone());
        let game = uuid.as_ref().and_then(|u| world.iter().find(|w| &w.0 == u)).map(|w| w.2.clone());
        rows.push(StatsRow { name: t.name.clone(), online: snap.players.iter().any(|p| p.eq_ignore_ascii_case(&t.name)), uuid, tracked: Some(t.clone()), game });
    }
    for (u, n, g) in world {
        if rows.iter().any(|r| r.uuid.as_deref() == Some(u.as_str())) { continue; }
        let name = n.unwrap_or_else(|| format!("Unknown ({}…)", &u[..8]));
        rows.push(StatsRow { online: snap.players.iter().any(|p| p.eq_ignore_ascii_case(&name)), name, uuid: Some(u), tracked: None, game: Some(g) });
    }
    let cs = crate::stats::companion_supported(&i.software);
    let installed = companion_path(&dir).is_file();
    let current = installed && std::fs::read(companion_path(&dir)).is_ok_and(|b| b == crate::stats::COMPANION_JAR);
    let allow_others = std::fs::read_to_string(companion_cfg(&dir)).map(|t| !t.lines().any(|l| l.trim() == "allow-view-others: false")).unwrap_or(true);
    Ok(StatsView {
        tracking_since: store.tracking_since, rows, world_files: !crate::stats::stats_dirs(&dir, &level).is_empty(), level,
        companion_supported: cs.is_ok(), companion_reason: cs.err().map(str::to_string), companion_installed: installed, companion_current: current, allow_others, running: snap.status == Status::Running,
    })
}

/// Delete the app's own tracking (one player, or everyone). Minecraft's files aren't touched.
#[tauri::command]
pub fn stats_delete(st: St, id: String, player: Option<String>) -> Result<()> {
    let (dir, _) = st.instance(&id)?;
    let mut s = crate::stats::load(&dir);
    match player {
        Some(p) => s.players.retain(|x| !x.name.eq_ignore_ascii_case(&p)),
        None => { s.players.clear(); s.tracking_since = None; }
    }
    crate::stats::save(&dir, &s);
    Ok(())
}

/// Copy the bundled /stats plugin into plugins/ (after the owner confirmed; backup first).
#[tauri::command]
pub async fn companion_install(st: St<'_>, id: String) -> Result<()> {
    let (dir, i) = st.instance(&id)?;
    crate::stats::companion_supported(&i.software).map_err(|e| AppError::Invalid(e.into()))?;
    if st.procs.snapshot(&id).await.status != Status::Stopped && companion_path(&dir).is_file() { return Err(AppError::Busy("Stop the server to replace the plugin (Windows locks it while it runs).".into())); }
    crate::commands2::safety_backup(st.inner(), &id, "Before mod change").await?;
    std::fs::create_dir_all(dir.join("plugins"))?;
    crate::fsx::atomic_write(&companion_path(&dir), crate::stats::COMPANION_JAR)?;
    Ok(())
}

#[tauri::command]
pub fn companion_set_others(st: St, id: String, allow: bool) -> Result<()> {
    let (dir, _) = st.instance(&id)?;
    std::fs::create_dir_all(companion_cfg(&dir).parent().unwrap())?;
    crate::fsx::atomic_write(&companion_cfg(&dir), crate::stats::companion_config(allow).as_bytes())
}
