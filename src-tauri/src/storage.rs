//! Storage cleaner: real disk use per server and for the app's own caches, and removal of
//! exactly the items the owner ticked. Worlds and backups are listed but only removed by
//! the Worlds and Backups tabs, or here when ticked one by one (never preselected).

use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    /// Opaque id the UI sends back; the backend recomputes the item from it.
    pub key: String,
    pub label: String,
    pub detail: String,
    pub bytes: u64,
    /// "logs" | "crash" | "sessions" | "server-cache" | "world" | "app-cache"
    pub kind: &'static str,
    /// Why it can't be removed right now (server running, a task running…).
    pub blocked: Option<String>,
    /// Moved to the Recycle Bin (true) or deleted for good (false: re-downloadable or regenerated).
    pub recycle: bool,
}

pub fn size(p: &Path) -> u64 {
    if p.is_file() { return std::fs::metadata(p).map(|m| m.len()).unwrap_or(0); }
    walkdir::WalkDir::new(p).follow_links(false).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()).map(|e| e.metadata().map(|m| m.len()).unwrap_or(0)).sum()
}

/// Old log files only: `latest.log` (and anything the server writes now) stays.
pub fn old_logs(server: &Path) -> Vec<PathBuf> {
    let Ok(rd) = std::fs::read_dir(server.join("logs")) else { return vec![] };
    rd.flatten().map(|e| e.path()).filter(|p| p.is_file() && p.file_name().is_some_and(|n| { let n = n.to_string_lossy(); n.ends_with(".log.gz") || (n.ends_with(".log") && n != "latest.log" && n != "debug.log") })).collect()
}

/// Items for one server. `level` is its world in use; `running` blocks what it may be using.
pub fn server_items(id: &str, name: &str, dir: &Path, level: &str, running: bool) -> Vec<Item> {
    let mut v = vec![];
    let stop = running.then(|| "Stop the server first".to_string());
    let logs: u64 = old_logs(dir).iter().map(|p| size(p)).sum();
    if logs > 0 { v.push(Item { key: format!("{id}|logs"), label: format!("{name}: old log files"), detail: "Older logs/*.log.gz. latest.log is kept.".into(), bytes: logs, kind: "logs", blocked: None, recycle: false }); }
    let cr = size(&dir.join("crash-reports"));
    if cr > 0 { v.push(Item { key: format!("{id}|crash"), label: format!("{name}: crash reports"), detail: "crash-reports folder. Keep them if you are still fixing a crash.".into(), bytes: cr, kind: "crash", blocked: None, recycle: false }); }
    let ss = size(&dir.join(".si").join("sessions"));
    if ss > 0 { v.push(Item { key: format!("{id}|sessions"), label: format!("{name}: previous console sessions"), detail: "Saved console history shown under Session.".into(), bytes: ss, kind: "sessions", blocked: None, recycle: false }); }
    let ca = size(&dir.join("cache"));
    if ca > 0 { v.push(Item { key: format!("{id}|cache"), label: format!("{name}: server cache"), detail: "The server rebuilds this folder on its next start (a slower first start).".into(), bytes: ca, kind: "server-cache", blocked: stop.clone(), recycle: false }); }
    for w in crate::worlds::list(dir, level).into_iter().filter(|w| !w.current) {
        v.push(Item { key: format!("{id}|world|{}", w.name), label: format!("{name}: unused world “{}”", w.name), detail: "Not loaded by the server. Goes to the Recycle Bin.".into(), bytes: w.size, kind: "world", blocked: None, recycle: true });
    }
    v
}

/// App-wide download caches. Servers keep their own copies, so these are never "in use"
/// except while a setup or update task runs.
pub fn app_items(cache: &Path, busy: bool) -> Vec<Item> {
    let b = busy.then(|| "Wait for the running task to finish".to_string());
    [("jars", "Downloaded server files", "Re-downloaded (and checked again) when a new server needs them."),
     ("mods", "Downloaded plugins and mods", "Re-downloaded from Modrinth when needed."),
     ("buildtools", "BuildTools work folder", "Spigot/CraftBukkit builds take longer next time."),
     ("http", "Saved version lists", "Fetched again when needed.")]
        .into_iter().filter_map(|(k, l, d)| { let n = size(&cache.join(k)); (n > 0).then(|| Item { key: format!("app|{k}"), label: l.into(), detail: d.into(), bytes: n, kind: "app-cache", blocked: b.clone(), recycle: false }) }).collect()
}

/// Paths an item key stands for, recomputed on the backend (never taken from the UI).
pub fn paths_for(key: &str, dir: Option<&Path>, cache: &Path, level: &str) -> Vec<PathBuf> {
    let parts: Vec<&str> = key.split('|').collect();
    match (parts.as_slice(), dir) {
        (["app", k], _) if matches!(*k, "jars" | "mods" | "buildtools" | "http") => vec![cache.join(k)],
        ([_, "logs"], Some(d)) => old_logs(d),
        ([_, "crash"], Some(d)) => vec![d.join("crash-reports")],
        ([_, "sessions"], Some(d)) => vec![d.join(".si").join("sessions")],
        ([_, "cache"], Some(d)) => vec![d.join("cache")],
        ([_, "world", w], Some(d)) if crate::worlds::valid_name(w) && *w != level && d.join(w).join("level.dat").is_file() => crate::worlds::world_folders(d, w),
        _ => vec![],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_latest_log_and_world_in_use() {
        let d = tempfile::tempdir().unwrap();
        let s = d.path();
        std::fs::create_dir_all(s.join("logs")).unwrap();
        std::fs::write(s.join("logs/latest.log"), b"now").unwrap();
        std::fs::write(s.join("logs/2026-11-25-1.log.gz"), b"old").unwrap();
        assert_eq!(old_logs(s), vec![s.join("logs").join("2026-11-25-1.log.gz")]);
        for w in ["world", "old"] { std::fs::create_dir_all(s.join(w)).unwrap(); std::fs::write(s.join(w).join("level.dat"), b"x").unwrap(); }
        let items = server_items("i", "S", s, "world", false);
        assert!(items.iter().any(|i| i.key == "i|world|old"));
        assert!(!items.iter().any(|i| i.key == "i|world|world"), "world in use never offered");
        assert!(paths_for("i|world|world", Some(s), s, "world").is_empty(), "world in use refused even if asked");
        assert!(paths_for("i|world|../x", Some(s), s, "world").is_empty());
        assert!(paths_for("app|../../x", None, s, "world").is_empty());
        assert_eq!(paths_for("app|jars", None, s, "world"), vec![s.join("jars")]);
    }
}
