//! Shared app state and the server DTO the UI renders.
use crate::error::{AppError, Result};
use crate::http::Http;
use crate::process::{LaunchSpec, Manager, Snapshot, Status};
use crate::store::{self, AppData, AppPaths, Instance};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;

pub struct AppState {
    pub paths: AppPaths,
    pub http: Http,
    pub data: Mutex<AppData>,
    pub procs: Arc<Manager>,
    pub jobs: Mutex<HashMap<String, CancellationToken>>,
    pub sys: Mutex<sysinfo::System>,
    pub quitting: Mutex<bool>,
    /// Servers with a backup, update or pre-generation running (id -> plain-English reason).
    pub busy: Mutex<HashMap<String, String>>,
    /// Auto-sleep: when each server became empty, and the last state shown to the UI.
    pub idle: Mutex<HashMap<String, i64>>,
    pub sleep_view: Mutex<HashMap<String, crate::sleep::SleepState>>,
    pub pregen: Mutex<HashMap<String, crate::commands4::PregenRun>>,
    /// Set when app.json was damaged and reset at start; shown once in the app.
    pub recovery: Mutex<Option<String>>,
}

/// Marks a server busy until dropped (so auto-sleep waits).
pub struct BusyGuard { st: Arc<AppState>, id: String }
impl Drop for BusyGuard { fn drop(&mut self) { self.st.busy.lock().unwrap().remove(&self.id); } }
pub fn busy(st: &Arc<AppState>, id: &str, why: &str) -> BusyGuard {
    st.busy.lock().unwrap().insert(id.to_string(), why.to_string());
    BusyGuard { st: st.clone(), id: id.to_string() }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerDto {
    pub id: String,
    pub name: String,
    pub icon_id: String,
    pub icon_data: Option<String>,
    pub status: Status,
    pub software: String,
    pub version: String,
    pub build: Option<u32>,
    pub players_online: usize,
    pub players: Vec<String>,
    pub players_max: u32,
    pub ram_mb: u32,
    pub java_port: u16,
    pub motd: String,
    pub started_at: Option<u64>,
    pub java_version: String,
    pub java_major: u32,
    pub folder: String,
    pub crash: Option<String>,
    pub stop_overdue: bool,
    pub eula_accepted: bool,
    pub join_method: String,
    pub user_started: bool,
}

impl AppState {
    pub fn new(paths: AppPaths, procs: Arc<Manager>) -> Result<Self> {
        std::fs::create_dir_all(&paths.app_dir)?;
        let (data, recovered) = store::load_app_or_recover(&paths);
        let http = Http::new(paths.cache())?;
        Ok(Self {
            paths,
            http,
            data: Mutex::new(data),
            procs,
            jobs: Mutex::new(HashMap::new()),
            sys: Mutex::new(sysinfo::System::new()),
            quitting: Mutex::new(false),
            busy: Mutex::new(HashMap::new()),
            idle: Mutex::new(HashMap::new()),
            sleep_view: Mutex::new(HashMap::new()),
            pregen: Mutex::new(HashMap::new()),
            recovery: Mutex::new(recovered.map(|r| r.note())),
        })
    }

    pub fn save(&self) -> Result<()> {
        let d = self.data.lock().unwrap().clone();
        store::save_app(&self.paths, &d)
    }

    /// Folder of a registered server. The id must be one we know: the UI never sends paths.
    pub fn server_dir(&self, id: &str) -> Result<PathBuf> {
        let d = self.data.lock().unwrap();
        d.servers.iter().find(|s| s.id == id).map(|s| PathBuf::from(&s.dir))
            .ok_or_else(|| AppError::NotFound("That server no longer exists.".into()))
    }

    pub fn instance(&self, id: &str) -> Result<(PathBuf, Instance)> {
        let dir = self.server_dir(id)?;
        let i = store::load_instance(&dir)?;
        Ok((dir, i))
    }

    pub fn runtime_java(&self, i: &Instance) -> Result<PathBuf> {
        let rt = crate::java::installed(&self.paths.runtimes())
            .into_iter()
            .find(|r| Some(&r.id) == i.runtime_id.as_ref())
            .or_else(|| crate::java::find_installed(&self.paths.runtimes(), i.java_major))
            .ok_or_else(|| AppError::JavaMissing(crate::javafix::missing_text(i.java_major)))?;
        Ok(PathBuf::from(rt.java))
    }

    pub fn launch_spec(&self, dir: &Path, i: &Instance) -> Result<LaunchSpec> {
        if !crate::eula::state(dir, i).accepted() {
            return Err(AppError::EulaNeeded(crate::eula::NOT_ACCEPTED.into()));
        }
        let tail = launch_tail(i);
        let main = valid_launch(&tail).ok_or_else(|| AppError::Invalid("This server's start command in instance.json isn't one the app recognises.".into()))?;
        if !dir.join(&main).is_file() {
            return Err(AppError::NotFound(format!("{} is missing from this server's folder.", main.replace('/', "\\"))));
        }
        Ok(LaunchSpec {
            program: self.runtime_java(i)?,
            args: launch_args(i),
            cwd: dir.to_path_buf(),
            probe: supports_tick_query(i),
            stop_cmd: stop_command(&i.software).into(),
        })
    }

    pub fn dto(&self, dir: &Path, i: &Instance, s: &Snapshot) -> ServerDto {
        let icon_data = if i.custom_icon {
            std::fs::read(dir.join("server-icon.png")).ok().map(|b| {
                use base64::Engine;
                format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(b))
            })
        } else { None };
        let rt = crate::java::installed(&self.paths.runtimes()).into_iter().find(|r| Some(&r.id) == i.runtime_id.as_ref());
        ServerDto {
            id: i.id.clone(),
            name: i.name.clone(),
            icon_id: i.icon_id.clone(),
            icon_data,
            status: s.status,
            software: i.software.clone(),
            version: i.mc_version.clone(),
            build: i.build,
            players_online: s.players.len(),
            players: s.players.clone(),
            players_max: i.max_players,
            ram_mb: i.ram_mb,
            java_port: i.java_port,
            motd: i.motd.clone(),
            started_at: s.started_at,
            java_version: match rt { Some(r) => format!("Java {} ({})", r.major, r.release), None => format!("Java {}", i.java_major) },
            java_major: i.java_major,
            folder: dir.to_string_lossy().into(),
            crash: s.crash.clone(),
            stop_overdue: s.stop_overdue,
            eula_accepted: crate::eula::state(dir, i).accepted(),
            join_method: i.join_method.clone(),
            user_started: i.user_started,
        }
    }
}

/// JVM arguments. Paper: its officially recommended flags with -Xms = -Xmx (as Paper's docs
/// advise). Vanilla: a 1 GB starting heap growing to the chosen maximum.
pub fn launch_args(i: &Instance) -> Vec<String> {
    let mut a = vec![];
    if matches!(i.software.as_str(), "Paper" | "Purpur" | "Folia" | "Velocity") {
        a.push(format!("-Xms{}M", i.ram_mb));
        a.push(format!("-Xmx{}M", i.ram_mb));
        a.extend(i.jvm_flags.iter().filter(|f| f.starts_with("-XX:") || f.starts_with("-D")).cloned());
    } else {
        a.push(format!("-Xms{}M", i.ram_mb.min(1024)));
        a.push(format!("-Xmx{}M", i.ram_mb));
    }
    a.extend(launch_tail(i));
    a
}

/// Arguments after the JVM flags. Velocity has no server.properties: its port is passed with
/// `--port`, which overrides `bind` in velocity.toml. Velocity doesn't accept `nogui`.
pub fn launch_tail(i: &Instance) -> Vec<String> {
    if i.software == "Velocity" {
        return vec!["-jar".into(), "server.jar".into(), "--port".into(), i.java_port.to_string()];
    }
    i.launch.clone().unwrap_or_else(|| vec!["-jar".into(), "server.jar".into(), "nogui".into()])
}

/// Only two shapes are allowed, so a hand-edited instance.json can't inject JVM options:
/// `-jar <file>.jar [nogui|--port N]` or `@libraries/…/win_args.txt [nogui]`.
/// Returns the file that must exist, relative to the server folder.
pub fn valid_launch(tail: &[String]) -> Option<String> {
    let safe_rel = |p: &str| !p.is_empty() && !p.contains("..") && !p.contains(':') && !p.starts_with(['/', '\\'])
        && p.chars().all(|c| c.is_ascii_alphanumeric() || "._-/+".contains(c));
    let rest_ok = |r: &[String]| match r {
        [] => true,
        [n] => n == "nogui",
        [p, n] => p == "--port" && n.parse::<u16>().is_ok(),
        _ => false,
    };
    match tail {
        [j, f, rest @ ..] if j == "-jar" && f.ends_with(".jar") && safe_rel(f) && !f.contains('/') && rest_ok(rest) => Some(f.clone()),
        [a, rest @ ..] if a.starts_with("@libraries/") && a.ends_with("/win_args.txt") && safe_rel(&a[1..]) && rest_ok(rest) => Some(a[1..].to_string()),
        _ => None,
    }
}

/// `tick query` exists in Minecraft 1.20.3+ game servers. Proxies and Folia don't have it.
pub fn supports_tick_query(i: &Instance) -> bool {
    !matches!(i.software.as_str(), "Velocity" | "Folia") && crate::sources::cmp_version(&i.mc_version, "1.20.3") != std::cmp::Ordering::Less
}

/// Velocity's console stops with `shutdown`; every game server uses `stop`.
pub fn stop_command(software: &str) -> &'static str {
    if software == "Velocity" { "shutdown" } else { "stop" }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inst(sw: &str) -> Instance {
        Instance { schema: 1, id: "x".into(), name: "x".into(), icon_id: "oak".into(), custom_icon: false, software: sw.into(), mc_version: "26.3".into(), build: None, java_major: 25, runtime_id: None, ram_mb: 4096, max_players: 10, java_port: 25565, eula_accepted_at: None, created_at: "".into(), join_method: "lan".into(), template: "blank".into(), motd: "m".into(), jvm_flags: vec!["-XX:+UseG1GC".into(), "--evil".into()], installing: false, backup: Default::default(), sleep: Default::default(), notify: Default::default(), user_started: false, launch: None, build_label: None, custom_jar_sha256: None }
    }

    #[test]
    fn args() {
        assert_eq!(launch_args(&inst("Vanilla")), ["-Xms1024M", "-Xmx4096M", "-jar", "server.jar", "nogui"]);
        assert_eq!(launch_args(&inst("Paper")), ["-Xms4096M", "-Xmx4096M", "-XX:+UseG1GC", "-jar", "server.jar", "nogui"]);
        assert_eq!(launch_tail(&inst("Velocity")), ["-jar", "server.jar", "--port", "25565"]);
        let forge = Instance { launch: Some(vec!["@libraries/net/minecraftforge/forge/1.21.10-60.1.18/win_args.txt".into(), "nogui".into()]), ..inst("Forge") };
        assert_eq!(launch_args(&forge)[2], "@libraries/net/minecraftforge/forge/1.21.10-60.1.18/win_args.txt");
        assert!(!supports_tick_query(&inst("Velocity")) && supports_tick_query(&inst("Paper")));
    }

    #[test]
    fn launch_validation() {
        let v = |a: &[&str]| valid_launch(&a.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert_eq!(v(&["-jar", "server.jar", "nogui"]).as_deref(), Some("server.jar"));
        assert_eq!(v(&["-jar", "fabric-server-launch.jar", "nogui"]).as_deref(), Some("fabric-server-launch.jar"));
        assert_eq!(v(&["@libraries/net/neoforged/neoforge/21.10.64/win_args.txt", "nogui"]).as_deref(), Some("libraries/net/neoforged/neoforge/21.10.64/win_args.txt"));
        assert_eq!(v(&["-jar", "server.jar", "--port", "25577"]).as_deref(), Some("server.jar"));
        assert!(v(&["-javaagent:evil.jar", "-jar", "server.jar"]).is_none());
        assert!(v(&["-jar", "../x.jar"]).is_none());
        assert!(v(&["-jar", "sub/x.jar"]).is_none());
        assert!(v(&["@libraries/../../x/win_args.txt"]).is_none());
        assert!(v(&["-jar", "server.jar", "-Dx=y"]).is_none());
        assert!(v(&["-jar", "C:/x.jar"]).is_none());
    }
}
