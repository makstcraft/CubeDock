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
    /// Windows alerts and Discord (Discord off by default; its URL is in Credential Manager).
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
}
