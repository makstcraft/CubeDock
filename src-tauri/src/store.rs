//! App data on disk: settings, the list of servers and each server's instance.json.
//! Every file carries a `schema` number and is migrated forward on load.
use crate::error::{AppError, Result};
use crate::fsx::{atomic_write_json, dunce_canon};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

pub const SCHEMA: u32 = 1;

/// Where everything lives. Dev builds and tests point all of it at a throwaway folder
/// through `SI_DATA_DIR`; release uses %LOCALAPPDATA% and %USERPROFILE%.
#[derive(Debug, Clone)]
pub struct AppPaths {
    pub app_dir: PathBuf,
    pub default_servers_dir: PathBuf,
}

impl AppPaths {
    pub fn detect() -> Result<Self> {
        if let Ok(d) = std::env::var("SI_DATA_DIR") {
            let base = PathBuf::from(d);
            return Ok(Self { app_dir: base.join("app"), default_servers_dir: base.join("servers") });
        }
        if cfg!(debug_assertions) {
            // Development must never touch real worlds: default to <project>/.testdata.
            let raw = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join(".testdata");
            std::fs::create_dir_all(&raw)?;
            let base = crate::fsx::dunce_canon(&raw)?;
            return Ok(Self { app_dir: base.join("app"), default_servers_dir: base.join("servers") });
        }
        let local = dirs::data_local_dir().ok_or_else(|| AppError::Other("No local app data folder".into()))?;
        let home = dirs::home_dir().ok_or_else(|| AppError::Other("No user folder".into()))?;
        Ok(Self { app_dir: local.join("ServerInstance"), default_servers_dir: home.join("ServerInstance") })
    }
    pub fn app_json(&self) -> PathBuf { self.app_dir.join("app.json") }
    pub fn runtimes(&self) -> PathBuf { self.app_dir.join("runtimes") }
    pub fn cache(&self) -> PathBuf { self.app_dir.join("cache") }
    pub fn logs(&self) -> PathBuf { self.app_dir.join("logs") }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub theme: String,
    pub motion: String,
    pub game_reserve: bool,
    pub servers_dir: Option<String>,
    pub check_server_updates: bool,
    /// Beginner tips ("Noob mode"). Off by default.
    #[serde(default)]
    pub noob_mode: bool,
    /// Tips the owner closed.
    #[serde(default)]
    pub dismissed_tips: Vec<String>,
    /// Closing the window while servers run: "ask", "tray" (keep running) or "quit" (stop safely).
    #[serde(default = "default_close")]
    pub close_action: String,
}
fn default_close() -> String { "ask".into() }
impl Default for Settings {
    fn default() -> Self {
        Self { theme: "dark".into(), motion: "system".into(), game_reserve: true, servers_dir: None, check_server_updates: true, noob_mode: false, dismissed_tips: vec![], close_action: "ask".into() }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WizardDraft {
    pub step: u32,
    pub name: String,
    pub tpl: String,
    pub icon: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServerRef {
    pub id: String,
    /// Absolute folder of the server.
    pub dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppData {
    pub schema: u32,
    pub settings: Settings,
    pub servers: Vec<ServerRef>,
    pub draft: Option<WizardDraft>,
}
impl Default for AppData {
    fn default() -> Self { Self { schema: SCHEMA, settings: Settings::default(), servers: vec![], draft: None } }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Instance {
    pub schema: u32,
    pub id: String,
    pub name: String,
    pub icon_id: String,
    pub custom_icon: bool,
    /// "Vanilla" | "Paper" in Phase 1.
    pub software: String,
    pub mc_version: String,
    /// Paper build number; None for Vanilla.
    pub build: Option<u32>,
    pub java_major: u32,
    pub runtime_id: Option<String>,
    pub ram_mb: u32,
    pub max_players: u32,
    pub java_port: u16,
    pub eula_accepted_at: Option<String>,
    pub created_at: String,
    pub join_method: String,
    pub template: String,
    pub motd: String,
    /// Extra JVM flags from the software's official metadata (Paper publishes recommended ones).
    #[serde(default)]
    pub jvm_flags: Vec<String>,
    /// True while the install job hasn't finished. A server left in this state after an app
    /// crash is shown as "Setup didn't finish".
    #[serde(default)]
    pub installing: bool,
    #[serde(default)]
    pub backup: crate::backups::BackupSettings,
    /// Auto-sleep (off by default).
    #[serde(default)]
    pub sleep: crate::sleep::SleepSettings,
    /// Windows alerts. Old Discord fields are ignored (see notify.rs).
    #[serde(default)]
    pub notify: crate::notify::NotifySettings,
    /// The user has started this server at least once (the first start during setup doesn't count).
    #[serde(default)]
    pub user_started: bool,
    /// Program arguments after the JVM memory flags when they aren't the plain
    /// `-jar server.jar nogui`: Fabric/Quilt launcher jars, Forge/NeoForge `@…win_args.txt`.
    /// Checked by `state::valid_launch` before every start.
    #[serde(default)]
    pub launch: Option<Vec<String>>,
    /// Loader or build label ("Fabric loader 0.20.1", "Forge 60.1.18", "BuildTools #201").
    #[serde(default)]
    pub build_label: Option<String>,
    /// sha256 of a custom JAR the user supplied (no publisher hash exists for it).
    #[serde(default)]
    pub custom_jar_sha256: Option<String>,
}

pub fn instance_path(dir: &Path) -> PathBuf { dir.join("instance.json") }

/// Upgrade any older app.json to the current schema. Each step is one version.
pub fn migrate_app(mut v: Value) -> Result<Value> {
    let schema = v.get("schema").and_then(|s| s.as_u64()).unwrap_or(0) as u32;
    if schema > SCHEMA {
        return Err(AppError::Other(format!(
            "This data was made by a newer version of CubeDock (format {schema}). Update the app to open it."
        )));
    }
    if schema == 0 {
        // Pre-release files had no schema and no draft field.
        let o = v.as_object_mut().ok_or_else(|| AppError::Other("app.json is not an object".into()))?;
        o.entry("draft").or_insert(Value::Null);
        o.entry("servers").or_insert(Value::Array(vec![]));
        o.insert("schema".into(), Value::from(1));
    }
    Ok(v)
}

pub fn migrate_instance(mut v: Value) -> Result<Value> {
    let schema = v.get("schema").and_then(|s| s.as_u64()).unwrap_or(0) as u32;
    if schema > SCHEMA {
        return Err(AppError::Other(format!("Server made by a newer app version (format {schema}).")));
    }
    if schema == 0 {
        if let Some(o) = v.as_object_mut() {
            o.insert("schema".into(), Value::from(1));
        }
    }
    Ok(v)
}

fn load_versioned<T: for<'de> Deserialize<'de> + Serialize>(path: &Path, migrate: fn(Value) -> Result<Value>) -> Result<Option<T>> {
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    let raw: Value = serde_json::from_slice(&bytes)?;
    let before = raw.get("schema").cloned();
    let migrated = migrate(raw)?;
    let val: T = serde_json::from_value(migrated)?;
    if before != Some(Value::from(SCHEMA)) {
        // Keep the old file before rewriting it in the new format.
        let _ = fs::copy(path, path.with_extension("json.bak"));
        atomic_write_json(path, &val)?;
    }
    Ok(Some(val))
}

pub fn load_app(paths: &AppPaths) -> Result<AppData> {
    Ok(load_versioned(&paths.app_json(), migrate_app)?.unwrap_or_default())
}
pub fn save_app(paths: &AppPaths, d: &AppData) -> Result<()> { atomic_write_json(&paths.app_json(), d) }

/// What happened when app.json couldn't be used.
#[derive(Debug, Clone, PartialEq)]
pub struct Recovered {
    /// Where the damaged file was kept, if it could be moved or copied.
    pub backup: Option<PathBuf>,
    /// Servers found again in their folders.
    pub servers_found: usize,
}
impl Recovered {
    pub fn note(&self) -> String {
        let kept = match &self.backup {
            Some(p) => format!("The old file was kept as {}.", p.display()),
            None => "The old file couldn't be copied.".into(),
        };
        let found = match self.servers_found {
            0 => String::new(),
            1 => " 1 server was found again.".into(),
            n => format!(" {n} servers were found again."),
        };
        format!("CubeDock's settings couldn't be read, so they were reset.{found} {kept}")
    }
}

/// Loads app.json. If it's damaged, empty or unreadable, it is moved aside as `app.json.bad`
/// (never deleted), the app starts with default settings, and servers are found again from the
/// last good copy (`app.json.bak`) and the servers folders. Server folders and worlds are never
/// touched: only their instance.json is read.
pub fn load_app_or_recover(paths: &AppPaths) -> (AppData, Option<Recovered>) {
    let err = match load_app(paths) {
        Ok(d) => return (d, None),
        Err(e) => e,
    };
    log::warn!("app.json can't be used, starting with defaults: {err}");
    let path = paths.app_json();
    let backup = set_aside(&path);
    let d = AppData { servers: find_servers(paths), ..AppData::default() };
    if let Err(e) = save_app(paths, &d) { log::warn!("couldn't write new app.json: {e}"); }
    let r = Recovered { backup, servers_found: d.servers.len() };
    (d, Some(r))
}

/// Moves `path` to `<name>.bad` (or `<name>.<time>.bad` if that exists); copies if it can't move.
fn set_aside(path: &Path) -> Option<PathBuf> {
    let name = path.file_name()?.to_string_lossy().to_string();
    let mut target = path.with_file_name(format!("{name}.bad"));
    if target.exists() {
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        target = path.with_file_name(format!("{name}.{t}.bad"));
    }
    if fs::rename(path, &target).is_ok() || fs::copy(path, &target).is_ok() { Some(target) } else { None }
}

/// Servers from the last good app.json copy and from the servers folders (default and the one the
/// last good copy named). Only folders with a readable instance.json count.
fn find_servers(paths: &AppPaths) -> Vec<ServerRef> {
    let mut dirs: Vec<PathBuf> = vec![];
    let mut roots = vec![paths.default_servers_dir.clone()];
    if let Some(v) = fs::read(paths.app_json().with_extension("json.bak")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) {
        for s in v.get("servers").and_then(|s| s.as_array()).into_iter().flatten() {
            if let Some(d) = s.get("dir").and_then(|d| d.as_str()) { dirs.push(PathBuf::from(d)); }
        }
        if let Some(r) = v.pointer("/settings/serversDir").and_then(|r| r.as_str()) { roots.push(PathBuf::from(r)); }
    }
    for r in &roots {
        if let Ok(rd) = fs::read_dir(r) {
            let mut sub: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
            sub.sort();
            dirs.extend(sub);
        }
    }
    let mut out: Vec<ServerRef> = vec![];
    for dir in dirs {
        if !instance_path(&dir).is_file() { continue; }
        let Ok(i) = load_instance(&dir) else { continue };
        let dir_s = dunce_canon(&dir).unwrap_or(dir).to_string_lossy().to_string();
        if out.iter().any(|s| s.id == i.id || s.dir == dir_s) { continue; }
        out.push(ServerRef { id: i.id, dir: dir_s });
    }
    out
}

pub fn load_instance(dir: &Path) -> Result<Instance> {
    load_versioned(&instance_path(dir), migrate_instance)?
        .ok_or_else(|| AppError::NotFound(format!("No instance.json in {}", dir.display())))
}
pub fn save_instance(dir: &Path, i: &Instance) -> Result<()> { atomic_write_json(&instance_path(dir), i) }

pub fn servers_dir(paths: &AppPaths, s: &Settings) -> PathBuf {
    s.servers_dir.as_ref().map(PathBuf::from).unwrap_or_else(|| paths.default_servers_dir.clone())
}

/// Pick a new, unused folder for a server inside the servers folder.
pub fn new_server_dir(base: &Path, slug: &str) -> Result<PathBuf> {
    fs::create_dir_all(base)?;
    let base = dunce_canon(base)?;
    for n in 0..1000 {
        let name = if n == 0 && slug != "backups" { slug.to_string() } else { format!("{slug}-{}", n + 1) };
        let p = base.join(name);
        if !p.exists() {
            return Ok(p);
        }
    }
    Err(AppError::Other("Couldn't find a free folder name".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_roundtrip_and_migration() {
        let d = tempfile::tempdir().unwrap();
        let paths = AppPaths { app_dir: d.path().join("app"), default_servers_dir: d.path().join("s") };
        assert_eq!(load_app(&paths).unwrap(), AppData::default());
        fs::create_dir_all(&paths.app_dir).unwrap();
        // Schema-less legacy file.
        fs::write(paths.app_json(), r#"{"settings":{"theme":"light","motion":"system","gameReserve":false,"serversDir":null,"checkServerUpdates":true}}"#).unwrap();
        let a = load_app(&paths).unwrap();
        assert_eq!(a.schema, 1);
        assert_eq!(a.settings.theme, "light");
        assert!(paths.app_dir.join("app.json.bak").exists());
        let mut a2 = a.clone();
        a2.servers.push(ServerRef { id: "x".into(), dir: "C:\\x".into() });
        save_app(&paths, &a2).unwrap();
        assert_eq!(load_app(&paths).unwrap(), a2);
    }

    #[test]
    fn refuses_newer_schema() {
        let v = serde_json::json!({"schema": 99});
        assert!(migrate_app(v).is_err());
    }

    #[test]
    fn unique_dirs() {
        let d = tempfile::tempdir().unwrap();
        let a = new_server_dir(d.path(), "w").unwrap();
        fs::create_dir_all(&a).unwrap();
        let b = new_server_dir(d.path(), "w").unwrap();
        assert_ne!(a, b);
        assert!(b.ends_with("w-2"));
    }

    fn inst(id: &str) -> Instance {
        Instance { schema: 1, id: id.into(), name: id.into(), icon_id: "oak".into(), custom_icon: false, software: "Vanilla".into(), mc_version: "26.3".into(), build: None, java_major: 25, runtime_id: None, ram_mb: 2048, max_players: 5, java_port: 25565, eula_accepted_at: None, created_at: "".into(), join_method: "lan".into(), template: "blank".into(), motd: "m".into(), jvm_flags: vec![], installing: false, backup: Default::default(), sleep: Default::default(), notify: Default::default(), user_started: false, launch: None, build_label: None, custom_jar_sha256: None }
    }

    /// A server folder with an instance.json and a world file that must survive.
    fn server(root: &Path, id: &str) -> PathBuf {
        let dir = root.join(id);
        fs::create_dir_all(dir.join("world")).unwrap();
        fs::write(dir.join("world").join("level.dat"), b"world").unwrap();
        save_instance(&dir, &inst(id)).unwrap();
        dir
    }

    fn setup() -> (tempfile::TempDir, AppPaths) {
        let d = tempfile::tempdir().unwrap();
        let paths = AppPaths { app_dir: d.path().join("app"), default_servers_dir: d.path().join("servers") };
        fs::create_dir_all(&paths.app_dir).unwrap();
        (d, paths)
    }

    fn check_reset(paths: &AppPaths, r: &Recovered, bad: &[u8]) {
        let b = r.backup.as_ref().expect("backup kept");
        assert_eq!(b, &paths.app_json().with_file_name("app.json.bad"));
        assert_eq!(fs::read(b).unwrap(), bad);
        // A fresh, valid app.json was written.
        assert_eq!(load_app(paths).unwrap().settings, Settings::default());
        assert!(r.note().contains("reset") && r.note().contains("app.json.bad"));
    }

    #[test]
    fn corrupt_app_json_is_kept_and_reset() {
        let (_d, paths) = setup();
        let bad = br#"{"schema":1,"settings":{"theme":"#;
        fs::write(paths.app_json(), bad).unwrap();
        let (data, r) = load_app_or_recover(&paths);
        assert_eq!(data.settings, Settings::default());
        check_reset(&paths, &r.unwrap(), bad);
    }

    #[test]
    fn empty_app_json_is_kept_and_reset() {
        let (_d, paths) = setup();
        fs::write(paths.app_json(), b"").unwrap();
        let (_, r) = load_app_or_recover(&paths);
        check_reset(&paths, &r.unwrap(), b"");
    }

    #[test]
    fn wrong_shape_app_json_is_kept_and_reset() {
        let (_d, paths) = setup();
        fs::write(paths.app_json(), b"[1,2,3]").unwrap();
        let (_, r) = load_app_or_recover(&paths);
        check_reset(&paths, &r.unwrap(), b"[1,2,3]");
    }

    #[test]
    fn unreadable_app_json_is_moved_aside() {
        // A folder where the file should be can't be read as a file (like a locked or broken file).
        let (_d, paths) = setup();
        fs::create_dir_all(paths.app_json().join("x")).unwrap();
        let (data, r) = load_app_or_recover(&paths);
        assert_eq!(data, AppData::default());
        let r = r.unwrap();
        assert!(r.backup.as_ref().unwrap().join("x").is_dir());
        assert!(paths.app_json().is_file());
    }

    #[test]
    fn good_or_missing_app_json_is_not_touched() {
        let (_d, paths) = setup();
        assert_eq!(load_app_or_recover(&paths), (AppData::default(), None));
        let a = AppData { settings: Settings { theme: "light".into(), ..Settings::default() }, ..AppData::default() };
        save_app(&paths, &a).unwrap();
        assert_eq!(load_app_or_recover(&paths), (a, None));
        assert!(!paths.app_json().with_file_name("app.json.bad").exists());
    }

    #[test]
    fn second_reset_keeps_first_backup() {
        let (_d, paths) = setup();
        fs::write(paths.app_json(), b"first").unwrap();
        let _ = load_app_or_recover(&paths);
        fs::write(paths.app_json(), b"second").unwrap();
        let (_, r) = load_app_or_recover(&paths);
        let b2 = r.unwrap().backup.unwrap();
        assert_eq!(fs::read(paths.app_json().with_file_name("app.json.bad")).unwrap(), b"first");
        assert_eq!(fs::read(&b2).unwrap(), b"second");
    }

    #[test]
    fn servers_are_found_again_and_worlds_kept() {
        let (d, paths) = setup();
        // One in the default folder, one elsewhere that only the last good copy (.bak) knows.
        let a = server(&paths.default_servers_dir, "a");
        let other = d.path().join("elsewhere");
        let b = server(&other, "b");
        fs::create_dir_all(paths.default_servers_dir.join("not-a-server")).unwrap();
        let bak = serde_json::json!({ "schema": 1, "servers": [{ "id": "b", "dir": b.to_string_lossy() }], "settings": { "serversDir": null } });
        fs::write(paths.app_json().with_extension("json.bak"), bak.to_string()).unwrap();
        fs::write(paths.app_json(), b"\0\0garbage").unwrap();
        let (data, r) = load_app_or_recover(&paths);
        let mut ids: Vec<_> = data.servers.iter().map(|s| s.id.as_str()).collect();
        ids.sort();
        assert_eq!(ids, ["a", "b"]);
        assert_eq!(r.unwrap().servers_found, 2);
        // Saved, so the next start keeps them; worlds untouched.
        assert_eq!(load_app(&paths).unwrap().servers.len(), 2);
        assert_eq!(fs::read(a.join("world").join("level.dat")).unwrap(), b"world");
        assert_eq!(fs::read(b.join("world").join("level.dat")).unwrap(), b"world");
    }
}
