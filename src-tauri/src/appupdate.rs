//! Stopping every server safely before CubeDock itself is updated or uninstalled.
//!
//! Each running server is asked to save (`save-all flush`) and must confirm it in its console,
//! then gets its normal `stop` command and must exit. Nothing is ever force-ended here: if any
//! server doesn't confirm, the caller cancels the update or uninstall and the app stays open.

use crate::process::Status;
use crate::state::AppState;
use serde::Serialize;
use std::time::Duration;

const SAVE_TIMEOUT: Duration = Duration::from_secs(120);
const EXIT_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StopResult {
    pub id: String,
    pub name: String,
    /// The server confirmed in its console that the world was saved (always true for a proxy).
    pub saved: bool,
    /// The process has exited.
    pub stopped: bool,
    /// Plain-English reason when something went wrong.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StopReport {
    /// Every server saved and stopped (or nothing was running).
    pub ok: bool,
    pub servers: Vec<StopResult>,
}

/// The console lines that mean the world is on disk after `save-all flush`.
pub fn is_save_confirmation(line: &str) -> bool {
    line.contains("Saved the game") || line.contains("Saved the world")
}

/// Plain-English summary used by the UI and the uninstaller message.
pub fn summary(r: &StopReport) -> String {
    if r.ok {
        return if r.servers.is_empty() { "No servers were running.".into() } else { format!("All {} running servers saved and stopped.", r.servers.len()) };
    }
    let bad: Vec<String> = r.servers.iter().filter(|s| !(s.saved && s.stopped)).map(|s| format!("{}: {}", s.name, s.problem.clone().unwrap_or_else(|| "didn't stop".into()))).collect();
    format!("Not every server could be stopped safely. {}", bad.join(" "))
}

/// Save and stop every running server, one at a time, and report each one.
/// Refuses (without stopping anything) while a server is still starting or another job is busy.
pub async fn stop_all_saved(st: &AppState) -> StopReport {
    let active = st.procs.any_active().await;
    let mut servers = Vec::new();
    // First pass: refuse cleanly if any server is mid-start or mid-stop, before touching any of them.
    let mut blocked = false;
    for id in &active {
        let name = st.instance(id).map(|(_, i)| i.name).unwrap_or_else(|_| id.clone());
        let status = st.procs.snapshot(id).await.status;
        if status != Status::Running {
            blocked = true;
            servers.push(StopResult { id: id.clone(), name, saved: false, stopped: false, problem: Some("is starting or stopping. Wait until it has finished, then try again.".into()) });
        }
    }
    if blocked { return StopReport { ok: false, servers }; }

    for id in &active {
        let (name, proxy) = match st.instance(id) { Ok((_, i)) => (i.name.clone(), i.software == "Velocity"), Err(_) => (id.clone(), false) };
        let mut res = StopResult { id: id.clone(), name, saved: proxy, stopped: false, problem: None };
        if !proxy {
            let since = st.procs.seq(id).await;
            if let Err(e) = st.procs.send_quiet(id, "save-all flush").await {
                res.problem = Some(format!("couldn't be asked to save ({e})."));
                servers.push(res);
                continue;
            }
            res.saved = st.procs.wait_for_line(id, since, is_save_confirmation, SAVE_TIMEOUT).await;
            if !res.saved {
                res.problem = Some("didn't confirm saving the world within 2 minutes, so it was left running.".into());
                servers.push(res);
                continue;
            }
        }
        if let Err(e) = st.procs.stop(id, None).await {
            res.problem = Some(format!("couldn't be stopped ({e})."));
            servers.push(res);
            continue;
        }
        res.stopped = st.procs.wait_all_stopped_one(id, EXIT_TIMEOUT).await;
        if !res.stopped { res.problem = Some("saved, but didn't close within 2 minutes. It is still running.".into()); }
        servers.push(res);
    }
    let ok = servers.iter().all(|s| s.saved && s.stopped);
    StopReport { ok, servers }
}

/// Used before installing an app update: on success the app is marked as quitting, so the
/// installer can close it without the usual "servers are running" prompt.
#[tauri::command]
pub async fn app_stop_for_update(st: tauri::State<'_, std::sync::Arc<AppState>>) -> crate::error::Result<StopReport> {
    let r = stop_all_saved(&st).await;
    if r.ok { *st.quitting.lock().unwrap() = true; }
    Ok(r)
}

/// The update didn't install after all (download or install failed): normal close rules again.
#[tauri::command]
pub fn app_update_aborted(st: tauri::State<'_, std::sync::Arc<AppState>>) {
    *st.quitting.lock().unwrap() = false;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_lines() {
        assert!(is_save_confirmation("[Server thread/INFO]: Saved the game"));
        assert!(is_save_confirmation("Saved the world"));
        assert!(!is_save_confirmation("Saving the game (this may take a moment!)"));
        assert!(!is_save_confirmation("Automatic saving is now disabled"));
    }

    #[test]
    fn summaries() {
        assert_eq!(summary(&StopReport { ok: true, servers: vec![] }), "No servers were running.");
        let bad = StopReport { ok: false, servers: vec![
            StopResult { id: "a".into(), name: "Survival".into(), saved: true, stopped: true, problem: None },
            StopResult { id: "b".into(), name: "Creative".into(), saved: false, stopped: false, problem: Some("didn't confirm saving.".into()) },
        ] };
        let s = summary(&bad);
        assert!(s.contains("Creative: didn't confirm saving."));
        assert!(!s.contains("Survival"));
    }
}
