//! IPC commands. Each one validates its input; the UI only ever passes server ids, never paths.
use crate::create::{self, CreateRequest};
use crate::error::{AppError, Result};
use crate::process::{Leftover, LogLine};
use crate::sources::VersionInfo;
use crate::state::{AppState, ServerDto};
use crate::store::{Settings, WizardDraft};
use serde::Serialize;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tokio_util::sync::CancellationToken;

type St<'a> = State<'a, Arc<AppState>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    dev: bool,
    data_dir: String,
    servers_dir: String,
}

#[tauri::command]
pub fn app_info(app: AppHandle, st: St) -> AppInfo {
    let d = st.data.lock().unwrap();
    AppInfo {
        // The app's version from tauri.conf.json (what the installer and updater use), not Cargo's.
        version: app.package_info().version.to_string(),
        dev: cfg!(debug_assertions),
        data_dir: st.paths.app_dir.to_string_lossy().into(),
        servers_dir: crate::store::servers_dir(&st.paths, &d.settings).to_string_lossy().into(),
    }
}

/// The one-time note when app.json was damaged and reset at start; None afterwards.
#[tauri::command]
pub fn settings_recovery_note(st: St) -> Option<String> { st.recovery.lock().unwrap().take() }

#[tauri::command]
pub fn get_settings(st: St) -> Settings { st.data.lock().unwrap().settings.clone() }

#[tauri::command]
pub fn set_settings(st: St, settings: Settings) -> Result<Settings> {
    if !matches!(settings.theme.as_str(), "dark" | "light") || !matches!(settings.motion.as_str(), "system" | "reduce") {
        return Err(AppError::Invalid("Unknown theme or motion setting.".into()));
    }
    if let Some(d) = &settings.servers_dir {
        let p = std::path::Path::new(d);
        if !p.is_absolute() || !p.is_dir() {
            return Err(AppError::Invalid("Choose an existing folder for servers.".into()));
        }
    }
    if !matches!(settings.close_action.as_str(), "ask" | "tray" | "quit") {
        return Err(AppError::Invalid("Unknown close setting.".into()));
    }
    if settings.dismissed_tips.len() > 200 || settings.dismissed_tips.iter().any(|t| t.len() > 40 || !t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')) {
        return Err(AppError::Invalid("Unknown tip.".into()));
    }
    st.data.lock().unwrap().settings = settings.clone();
    st.save()?;
    Ok(settings)
}

#[tauri::command]
pub fn get_draft(st: St) -> Option<WizardDraft> { st.data.lock().unwrap().draft.clone() }

#[tauri::command]
pub fn set_draft(st: St, draft: Option<WizardDraft>) -> Result<()> {
    if let Some(d) = &draft {
        if d.name.chars().count() > 40 || d.step > 7 || d.tpl.len() > 32 || d.icon.len() > 32 {
            return Err(AppError::Invalid("Bad draft.".into()));
        }
    }
    st.data.lock().unwrap().draft = draft;
    st.save()
}

#[tauri::command]
pub fn system_memory() -> crate::platform::MemoryInfo { crate::platform::memory() }

#[tauri::command]
pub async fn list_servers(app: AppHandle, st: St<'_>) -> Result<Vec<ServerDto>> {
    crate::tray::refresh(&app);
    let refs = st.data.lock().unwrap().servers.clone();
    let mut out = vec![];
    for r in refs {
        let dir = std::path::PathBuf::from(&r.dir);
        if let Ok(i) = crate::store::load_instance(&dir) {
            let s = st.procs.snapshot(&r.id).await;
            out.push(st.dto(&dir, &i, &s));
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn list_versions(st: St<'_>, software: String) -> Result<Vec<VersionInfo>> {
    crate::sources::list_versions(&st.http, &software).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePreview {
    java_major: u32,
    java_installed: bool,
    port: u16,
    folder: String,
    download_bytes: Option<u64>,
    build: Option<u32>,
    java_jdk: bool,
    build_label: Option<String>,
}

#[tauri::command]
pub async fn preview_create(st: St<'_>, software: String, version: String, name: String, custom_jar: Option<String>) -> Result<CreatePreview> {
    let (java_major, jdk, size, build, build_label) = match &custom_jar {
        Some(p) if software == "Custom JAR" => {
            let c = crate::installers::check_custom_jar(std::path::Path::new(p))?;
            (crate::installers::available_java(c.java_major), false, None, None, Some(format!("Your file · sha256 {}…", &c.sha256[..12])))
        }
        _ => {
            let r = crate::sources::resolve(&st.http, &software, &version).await?;
            (r.java_major, r.needs_jdk, r.size, r.build, r.build_label)
        }
    };
    let taken = create::registered_ports(&st);
    let port = crate::ports::next_java_port(&taken).ok_or_else(|| AppError::Other("No free port".into()))?;
    let base = { let d = st.data.lock().unwrap(); crate::store::servers_dir(&st.paths, &d.settings) };
    let folder = base.join(crate::fsx::slug(&name));
    let rts = st.paths.runtimes();
    Ok(CreatePreview {
        java_major,
        java_installed: if jdk { crate::java::find_installed_jdk(&rts, java_major).is_some() } else { crate::java::find_installed(&rts, java_major).is_some() },
        java_jdk: jdk,
        port,
        folder: folder.to_string_lossy().into(),
        download_bytes: size,
        build,
        build_label,
    })
}

/// Check the template's plugins/mods against Modrinth for this software and version.
#[tauri::command]
pub async fn template_check(st: St<'_>, template: String, software: String, version: String) -> Result<Vec<crate::templates::CheckRow>> {
    crate::templates::check(&st.http, &template, &software, &version).await
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct JobDone { job_id: String, ok: bool, server_id: Option<String>, error: Option<AppError> }

#[tauri::command]
pub fn create_server(app: AppHandle, st: St, req: CreateRequest) -> Result<String> {
    create::validate(&req, crate::platform::memory().total_mb)?;
    let job_id = uuid::Uuid::new_v4().to_string();
    let cancel = CancellationToken::new();
    st.jobs.lock().unwrap().insert(job_id.clone(), cancel.clone());
    let st = st.inner().clone();
    let jid = job_id.clone();
    tauri::async_runtime::spawn(async move {
        let a2 = app.clone();
        let r = create::run(st.clone(), jid.clone(), req, cancel, move |p| { let _ = a2.emit("job://progress", p); }).await;
        st.jobs.lock().unwrap().remove(&jid);
        let done = match r {
            Ok(id) => {
                st.data.lock().unwrap().draft = None;
                let _ = st.save();
                JobDone { job_id: jid, ok: true, server_id: Some(id), error: None }
            }
            Err(e) => JobDone { job_id: jid, ok: false, server_id: None, error: Some(e) },
        };
        let _ = app.emit("job://done", done);
    });
    Ok(job_id)
}

#[tauri::command]
pub fn cancel_job(st: St, job_id: String) -> bool {
    match st.jobs.lock().unwrap().get(&job_id) { Some(c) => { c.cancel(); true } None => false }
}

/// The port in server.properties, if there is a valid one (Velocity uses velocity.toml instead).
pub fn properties_port(dir: &std::path::Path, software: &str) -> Option<u16> {
    if software == "Velocity" { return None; }
    let text = std::fs::read_to_string(dir.join("server.properties")).ok()?;
    crate::properties::parse(&text).into_iter().find(|(k, _)| k == "server-port")?.1.trim().parse::<u16>().ok().filter(|p| *p >= 1024)
}

#[cfg(test)]
mod port_tests {
    #[test]
    fn cpu_threads_is_cached_and_matches_sysinfo() {
        let n = super::cpu_threads();
        let t = std::time::Instant::now();
        for _ in 0..1000 { assert_eq!(super::cpu_threads(), n); }
        assert!(t.elapsed() < std::time::Duration::from_millis(50), "must not query the OS per call");
        let mut s = sysinfo::System::new();
        s.refresh_cpu_list(sysinfo::CpuRefreshKind::nothing());
        assert_eq!(n, s.cpus().len().max(1));
    }

    #[test]
    fn follows_server_properties_port() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(super::properties_port(t.path(), "Vanilla"), None, "no file");
        std::fs::write(t.path().join("server.properties"), "motd=x\nserver-port=25565\n").unwrap();
        assert_eq!(super::properties_port(t.path(), "Vanilla"), Some(25565));
        assert_eq!(super::properties_port(t.path(), "Velocity"), None);
        std::fs::write(t.path().join("server.properties"), "server-port=abc\n").unwrap();
        assert_eq!(super::properties_port(t.path(), "Paper"), None, "invalid value ignored");
        std::fs::write(t.path().join("server.properties"), "server-port=80\n").unwrap();
        assert_eq!(super::properties_port(t.path(), "Paper"), None, "privileged port ignored");
    }
}

#[tauri::command]
pub async fn start_server(st: St<'_>, id: String) -> Result<()> {
    let (dir, mut i) = st.instance(&id)?;
    // The server listens on server.properties' port. If someone changed it there (or the file came
    // from elsewhere), follow the file so the port check and the address CubeDock shows are right.
    if let Some(p) = properties_port(&dir, &i.software) {
        if p != i.java_port { i.java_port = p; crate::store::save_instance(&dir, &i)?; }
    }
    if !crate::ports::tcp_free(i.java_port) {
        return Err(AppError::Busy(format!("Port {} is already used by another program, so the server can't start. Close that program, or change this server's port.", i.java_port)));
    }
    let spec = st.launch_spec(&dir, &i)?;
    st.procs.start(&id, spec).await?;
    if !i.user_started {
        let mut i = i;
        i.user_started = true;
        crate::store::save_instance(&dir, &i)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn stop_server(st: St<'_>, id: String) -> Result<()> { st.server_dir(&id)?; st.procs.stop(&id, None).await }

#[tauri::command]
pub async fn restart_server(st: St<'_>, id: String) -> Result<()> {
    let (dir, i) = st.instance(&id)?;
    let spec = st.launch_spec(&dir, &i)?;
    st.procs.stop(&id, Some(spec)).await
}

#[tauri::command]
pub async fn force_stop_server(st: St<'_>, id: String) -> Result<()> { st.server_dir(&id)?; st.procs.force_stop(&id).await }

#[tauri::command]
pub async fn send_command(st: St<'_>, id: String, text: String) -> Result<()> { st.server_dir(&id)?; st.procs.send(&id, &text).await }

/// Console lines from this session, or the end of logs/latest.log when the server hasn't run yet.
#[tauri::command]
pub async fn server_log(st: St<'_>, id: String) -> Result<Vec<LogLine>> {
    let dir = st.server_dir(&id)?;
    let live = st.procs.log(&id).await;
    if !live.is_empty() { return Ok(live); }
    let text = std::fs::read_to_string(dir.join("logs").join("latest.log")).unwrap_or_default();
    let lines: Vec<&str> = text.lines().collect();
    Ok(lines[lines.len().saturating_sub(500)..].iter().map(|l| crate::process::parse_line(l, false)).collect())
}

/// Earlier console sessions of a server, newest first.
#[tauri::command]
pub fn console_sessions(st: St, id: String) -> Result<Vec<crate::sessions::SessionMeta>> { Ok(crate::sessions::list(&st.server_dir(&id)?)) }

#[tauri::command]
pub fn console_session(st: St, id: String, session: String) -> Result<Vec<LogLine>> { crate::sessions::read(&st.server_dir(&id)?, &session) }

/// Text of a crash report in the server's crash-reports folder.
#[tauri::command]
pub fn crash_report(st: St, id: String, name: String) -> Result<String> { crate::sessions::read_crash_report(&st.server_dir(&id)?, &name) }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics { ram_mb: Option<u64>, cpu_pct: Option<f32>, cpu_threads: usize, disk_bytes: u64, disk_free_bytes: Option<u64> }

fn dir_size(p: &std::path::Path) -> u64 {
    let Ok(rd) = std::fs::read_dir(p) else { return 0 };
    rd.flatten().map(|e| match e.file_type() {
        Ok(t) if t.is_dir() => dir_size(&e.path()),
        Ok(t) if t.is_file() => e.metadata().map(|m| m.len()).unwrap_or(0),
        _ => 0,
    }).sum()
}

/// Logical CPU count, read once. sysinfo's `refresh_cpu_list` took 0.5–0.7 s per call on Windows;
/// doing it on every metrics poll (each server, every few seconds) kept a core busy and, under the
/// shared `sys` lock, starved other commands.
pub fn cpu_threads() -> usize {
    static N: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
    *N.get_or_init(|| std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1).max(1))
}

#[tauri::command]
pub async fn server_metrics(st: St<'_>, id: String) -> Result<Metrics> {
    let dir = st.server_dir(&id)?;
    let pid = st.procs.snapshot(&id).await.pid;
    let (ram, cpu, threads) = {
        let mut sys = st.sys.lock().unwrap();
        let threads = cpu_threads();
        match pid {
            Some(pid) => {
                let p = sysinfo::Pid::from_u32(pid);
                sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[p]), true);
                match sys.process(p) {
                    // sysinfo reports CPU per core (100% = one core); show share of the whole PC.
                    Some(x) => (Some(x.memory() / 1_048_576), Some(x.cpu_usage() / threads as f32), threads),
                    None => (None, None, threads),
                }
            }
            None => (None, None, threads),
        }
    };
    let size = cached_dir_size(&dir).await;
    let free = cached_free_space(&dir);
    Ok(Metrics { ram_mb: ram, cpu_pct: cpu, cpu_threads: threads, disk_bytes: size, disk_free_bytes: free })
}

/// Folder sizes change slowly but walking a world folder is costly, and the UI asks for every
/// server every few seconds. Sizes are reused for this long.
const SIZE_TTL: std::time::Duration = std::time::Duration::from_secs(60);
const FREE_TTL: std::time::Duration = std::time::Duration::from_secs(15);

fn size_cache() -> &'static std::sync::Mutex<std::collections::HashMap<std::path::PathBuf, (std::time::Instant, u64)>> {
    static C: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<std::path::PathBuf, (std::time::Instant, u64)>>> = std::sync::OnceLock::new();
    C.get_or_init(Default::default)
}

async fn cached_dir_size(dir: &std::path::Path) -> u64 {
    if let Some((at, v)) = size_cache().lock().unwrap().get(dir) { if at.elapsed() < SIZE_TTL { return *v; } }
    let d2 = dir.to_path_buf();
    let size = tokio::task::spawn_blocking(move || dir_size(&d2)).await.unwrap_or(0);
    size_cache().lock().unwrap().insert(dir.to_path_buf(), (std::time::Instant::now(), size));
    size
}

/// Free space on the disk holding `dir`, from a disk list refreshed at most every FREE_TTL.
fn cached_free_space(dir: &std::path::Path) -> Option<u64> {
    type Disks = Vec<(std::path::PathBuf, u64)>;
    static C: std::sync::OnceLock<std::sync::Mutex<Option<(std::time::Instant, Disks)>>> = std::sync::OnceLock::new();
    let mut g = C.get_or_init(Default::default).lock().unwrap();
    if g.as_ref().is_none_or(|(at, _)| at.elapsed() >= FREE_TTL) {
        let disks = sysinfo::Disks::new_with_refreshed_list();
        *g = Some((std::time::Instant::now(), disks.list().iter().map(|x| (x.mount_point().to_path_buf(), x.available_space())).collect()));
    }
    g.as_ref().unwrap().1.iter().filter(|(m, _)| dir.starts_with(m)).max_by_key(|(m, _)| m.as_os_str().len()).map(|(_, f)| *f)
}

#[cfg(test)]
mod metrics_cache_tests {
    #[tokio::test]
    async fn dir_size_is_cached() {
        let d = std::env::temp_dir().join(format!("cd-size-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("a"), [0u8; 100]).unwrap();
        assert_eq!(super::cached_dir_size(&d).await, 100);
        std::fs::write(d.join("b"), [0u8; 50]).unwrap();
        assert_eq!(super::cached_dir_size(&d).await, 100, "second call within the TTL reuses the size");
        std::fs::remove_dir_all(&d).unwrap();
    }
}

/// Move the server folder to the Recycle Bin and forget it. The server must be stopped.
#[tauri::command]
pub async fn delete_server(st: St<'_>, id: String, keep_backups: bool, stop_first: bool) -> Result<()> {
    let dir = st.server_dir(&id)?;
    ensure_stopped(&st, &id, stop_first).await?;
    let bdir = crate::backups::dir_for(&dir);
    let d2 = dir.clone();
    tokio::task::spawn_blocking(move || trash::delete(&d2)).await
        .map_err(|e| AppError::Other(e.to_string()))?
        .map_err(|e| AppError::Other(format!("Couldn't move the folder to the Recycle Bin: {e}")))?;
    st.data.lock().unwrap().servers.retain(|s| s.id != id);
    st.save()?;
    if !keep_backups && bdir.is_dir() {
        // Also to the Recycle Bin, so this can still be undone from Windows.
        let b2 = bdir.clone();
        tokio::task::spawn_blocking(move || trash::delete(&b2)).await
            .map_err(|e| AppError::Other(e.to_string()))?
            .map_err(|e| AppError::Other(format!("The server was deleted, but its backups couldn't be moved to the Recycle Bin: {e}")))?;
    }
    Ok(())
}

/// Stop the server safely when asked; otherwise refuse while it runs.
async fn ensure_stopped(st: &AppState, id: &str, stop_first: bool) -> Result<()> {
    if st.procs.snapshot(id).await.pid.is_none() { return Ok(()); }
    if !stop_first { return Err(AppError::Busy("Stop the server first.".into())); }
    st.procs.stop(id, None).await?;
    if !st.procs.wait_all_stopped_one(id, Duration::from_secs(90)).await {
        return Err(AppError::Busy("The server is still saving after 90 seconds, so nothing was changed. Try again, or use Force stop first.".into()));
    }
    Ok(())
}

/// Forget a server in this app only. Its folder, world and backups stay exactly as they are,
/// and Import can bring it back later (as a copy).
#[tauri::command]
pub async fn unregister_server(st: St<'_>, id: String, stop_first: bool) -> Result<()> {
    st.server_dir(&id)?;
    ensure_stopped(&st, &id, stop_first).await?;
    st.data.lock().unwrap().servers.retain(|s| s.id != id);
    st.save()
}

#[tauri::command]
pub fn rename_server(st: St, id: String, name: String) -> Result<()> {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() || name.chars().count() > 40 || name.chars().any(|c| c.is_control()) {
        return Err(AppError::Invalid("A name needs 1–40 characters.".into()));
    }
    let (dir, mut i) = st.instance(&id)?;
    i.name = name;
    crate::store::save_instance(&dir, &i)
}

#[tauri::command]
pub fn open_server_folder(app: AppHandle, st: St, id: String) -> Result<()> {
    let dir = st.server_dir(&id)?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| AppError::Other(e.to_string()))
}

/// Only these fixed links can be opened from the UI.
#[tauri::command]
pub fn open_link(app: AppHandle, which: String) -> Result<()> {
    let url = match which.as_str() {
        "eula" => "https://aka.ms/MinecraftEULA",
        _ => return Err(AppError::Invalid("Unknown link.".into())),
    };
    app.opener().open_url(url, None::<&str>).map_err(|e| AppError::Other(e.to_string()))
}

/// True for `https://github.com/makstcraft/CubeDock` and pages under it, nothing else.
/// Release notes and the About screen may link there; any other address is refused.
pub fn is_project_link(url: &str) -> bool {
    const BASE: &str = "https://github.com/makstcraft/CubeDock";
    let Some(rest) = url.strip_prefix(BASE) else { return false };
    (rest.is_empty() || rest.starts_with('/') || rest.starts_with('#') || rest.starts_with('?'))
        && url.len() <= 300
        && url.chars().all(|c| c.is_ascii_graphic())
        && !url.contains('\\')
}

#[tauri::command]
pub fn open_project_link(app: AppHandle, url: String) -> Result<()> {
    if !is_project_link(&url) { return Err(AppError::Invalid("Only links to CubeDock's GitHub page can be opened.".into())); }
    app.opener().open_url(url, None::<&str>).map_err(|e| AppError::Other(e.to_string()))
}

#[cfg(test)]
mod project_link_tests {
    use super::is_project_link;
    #[test]
    fn only_cubedock_github_links() {
        assert!(is_project_link("https://github.com/makstcraft/CubeDock"));
        assert!(is_project_link("https://github.com/makstcraft/CubeDock/releases/tag/v0.2.2"));
        assert!(is_project_link("https://github.com/makstcraft/CubeDock/blob/main/PRIVACY.md"));
        assert!(!is_project_link("https://github.com/makstcraft/CubeDockEvil"));
        assert!(!is_project_link("https://github.com/makstcraft/CubeDock.evil.example/x"));
        assert!(!is_project_link("http://github.com/makstcraft/CubeDock"));
        assert!(!is_project_link("https://github.com/makstcraft/CubeDock/ x"));
        assert!(!is_project_link("https://github.com/makstcraft/CubeDock/..\\..\\x"));
        assert!(!is_project_link("file:///C:/Windows"));
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeDto { id: String, vendor: String, major: u32, release: String, used_by: Vec<String> }

#[tauri::command]
pub fn list_runtimes(st: St) -> Vec<RuntimeDto> {
    let refs = st.data.lock().unwrap().servers.clone();
    let insts: Vec<_> = refs.iter().filter_map(|r| crate::store::load_instance(std::path::Path::new(&r.dir)).ok()).collect();
    crate::java::installed(&st.paths.runtimes()).into_iter().map(|r| RuntimeDto {
        used_by: insts.iter().filter(|i| i.runtime_id.as_ref() == Some(&r.id)).map(|i| i.name.clone()).collect(),
        id: r.id, vendor: r.vendor, major: r.major, release: r.release,
    }).collect()
}

#[tauri::command]
pub fn remove_runtime(st: St, id: String) -> Result<()> {
    let rts = list_runtimes(st.clone());
    let r = rts.iter().find(|r| r.id == id).ok_or_else(|| AppError::NotFound("No such runtime.".into()))?;
    if !r.used_by.is_empty() {
        return Err(AppError::Busy(format!("Java {} is used by {}.", r.major, r.used_by.join(", "))));
    }
    let dir = crate::fsx::resolve_inside(&st.paths.runtimes(), &id)?;
    std::fs::remove_dir_all(dir)?;
    Ok(())
}

#[tauri::command]
pub async fn find_leftovers(st: St<'_>) -> Result<Vec<Leftover>> {
    let refs = st.data.lock().unwrap().servers.clone();
    // Servers this app session started are not leftovers, even if the window was reloaded.
    let ours = st.procs.any_active().await;
    Ok(refs.iter().filter(|r| !ours.contains(&r.id)).filter_map(|r| crate::process::check_leftover(&r.id, std::path::Path::new(&r.dir))).collect())
}

/// End a leftover server process from an earlier session. The app has no console connection
/// to it, so it can't be asked to save first; the UI warns about that before calling this.
#[tauri::command]
pub async fn end_leftover(st: St<'_>, server_id: String) -> Result<()> {
    if st.procs.any_active().await.contains(&server_id) {
        return Err(AppError::Busy("CubeDock is running this server. Use Stop instead, so the world is saved.".into()));
    }
    let dir = st.server_dir(&server_id)?;
    let l = crate::process::check_leftover(&server_id, &dir).ok_or_else(|| AppError::NotFound("That process has already ended.".into()))?;
    if !crate::platform::kill_pid(l.pid) {
        return Err(AppError::Other("Windows wouldn't end that process.".into()));
    }
    let _ = std::fs::remove_file(crate::process::run_record_path(&dir));
    Ok(())
}

#[tauri::command]
pub async fn active_servers(st: St<'_>) -> Result<Vec<String>> { Ok(st.procs.any_active().await) }

/// Stop every running server gracefully, then quit. If `force`, end them immediately instead.
#[tauri::command]
pub async fn quit_app(app: AppHandle, st: St<'_>, force: bool) -> Result<bool> {
    let ok = stop_all(&st, force, Duration::from_secs(if force { 15 } else { 90 })).await;
    if ok {
        *st.quitting.lock().unwrap() = true;
        app.exit(0);
    }
    Ok(ok)
}

/// Stop every running server (graceful `stop`, or force) and wait until all have exited.
pub async fn stop_all(st: &crate::state::AppState, force: bool, timeout: Duration) -> bool {
    for id in &st.procs.any_active().await {
        if force { let _ = st.procs.force_stop(id).await; } else { let _ = st.procs.stop(id, None).await; }
    }
    st.procs.wait_all_stopped(timeout).await
}

#[tauri::command]
pub fn window_action(app: AppHandle, action: String) -> Result<()> {
    let w = app.get_webview_window("main").ok_or_else(|| AppError::Other("No window".into()))?;
    let r = match action.as_str() {
        "minimize" => w.minimize(),
        "toggleMaximize" => if w.is_maximized().unwrap_or(false) { w.unmaximize() } else { w.maximize() },
        "hide" => w.hide(),
        "toggleFullscreen" => w.set_fullscreen(!w.is_fullscreen().unwrap_or(false)),
        "close" => w.close(),
        _ => return Err(AppError::Invalid("Unknown window action".into())),
    };
    r.map_err(|e| AppError::Other(e.to_string()))
}
