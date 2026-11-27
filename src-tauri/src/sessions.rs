//! Console sessions: each server start begins a fresh on-screen console. When the process ends,
//! that session's lines are kept in `<server>/.si/sessions/` so they can be viewed later.

use crate::error::{AppError, Result};
use crate::process::LogLine;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const KEEP: usize = 20;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionMeta {
    pub id: String,
    pub started: u64,
    pub ended: u64,
    pub exit_code: Option<i32>,
    pub crashed: bool,
    pub crash: Option<String>,
    /// File name inside `crash-reports/` written during this session, if any.
    pub crash_report: Option<String>,
    pub lines: usize,
}

#[derive(Serialize, Deserialize)]
struct SessionFile { meta: SessionMeta, lines: Vec<StoredLine> }

#[derive(Serialize, Deserialize, Clone)]
struct StoredLine { t: String, lvl: String, msg: String, #[serde(default)] mine: bool }

pub fn dir(server: &Path) -> PathBuf { server.join(".si").join("sessions") }

fn valid_id(id: &str) -> bool { !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') }

/// Newest crash report written at or after `since` (unix seconds).
pub fn crash_report_since(server: &Path, since: u64) -> Option<String> {
    let rd = std::fs::read_dir(server.join("crash-reports")).ok()?;
    rd.flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
            let n = e.file_name().to_string_lossy().to_string();
            (m + 2 >= since && n.ends_with(".txt") && e.file_type().ok()?.is_file()).then_some((m, n))
        })
        .max()
        .map(|(_, n)| n)
}

pub fn save(server: &Path, meta: SessionMeta, lines: &[LogLine]) -> Result<()> {
    let d = dir(server);
    std::fs::create_dir_all(&d)?;
    let f = SessionFile { meta: meta.clone(), lines: lines.iter().map(|l| StoredLine { t: l.t.clone(), lvl: l.lvl.clone(), msg: l.msg.clone(), mine: l.mine }).collect() };
    crate::fsx::atomic_write_json(&d.join(format!("{}.json", meta.id)), &f)?;
    prune(server);
    Ok(())
}

fn prune(server: &Path) {
    let mut all = list(server);
    if all.len() <= KEEP { return; }
    for m in all.split_off(KEEP) { let _ = std::fs::remove_file(dir(server).join(format!("{}.json", m.id))); }
}

/// Saved sessions, newest first. Unreadable files are skipped.
pub fn list(server: &Path) -> Vec<SessionMeta> {
    let Ok(rd) = std::fs::read_dir(dir(server)) else { return vec![] };
    let mut v: Vec<SessionMeta> = rd.flatten()
        .filter(|e| e.file_name().to_string_lossy().ends_with(".json"))
        .filter_map(|e| serde_json::from_slice::<SessionFile>(&std::fs::read(e.path()).ok()?).ok().map(|f| f.meta))
        .filter(|m| valid_id(&m.id))
        .collect();
    v.sort_by(|a, b| b.started.cmp(&a.started).then(b.id.cmp(&a.id)));
    v
}

pub fn read(server: &Path, id: &str) -> Result<Vec<LogLine>> {
    if !valid_id(id) { return Err(AppError::Invalid("Unknown session".into())); }
    let b = std::fs::read(dir(server).join(format!("{id}.json"))).map_err(|_| AppError::NotFound("That console session is no longer saved.".into()))?;
    let f: SessionFile = serde_json::from_slice(&b).map_err(|_| AppError::Other("That console session file is damaged.".into()))?;
    Ok(f.lines.into_iter().map(|l| LogLine { t: l.t, lvl: l.lvl, msg: l.msg, mine: l.mine }).collect())
}

/// Text of one crash report. The name must be a plain `.txt` file directly inside `crash-reports`.
pub fn read_crash_report(server: &Path, name: &str) -> Result<String> {
    let bad = name.is_empty() || name.len() > 200 || !name.ends_with(".txt") || name.contains(['/', '\\', ':']) || name.contains("..");
    if bad { return Err(AppError::Invalid("Not a crash report".into())); }
    let p = crate::fsx::resolve_inside(&server.join("crash-reports"), name)?;
    let meta = std::fs::symlink_metadata(&p)?;
    if !meta.is_file() { return Err(AppError::Invalid("Not a crash report".into())); }
    if meta.len() > 4_000_000 { return Err(AppError::Invalid("That crash report is too large to show here. Open the server folder to read it.".into())); }
    Ok(String::from_utf8_lossy(&std::fs::read(&p)?).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn line(m: &str) -> LogLine { LogLine { t: "10:00:00".into(), lvl: "INFO".into(), msg: m.into(), mine: false } }
    fn meta(id: &str, started: u64) -> SessionMeta { SessionMeta { id: id.into(), started, ended: started + 5, exit_code: Some(0), crashed: false, crash: None, crash_report: None, lines: 1 } }

    #[test]
    fn save_list_read_prune() {
        let d = tempfile::tempdir().unwrap();
        for i in 0..(KEEP as u64 + 3) { save(d.path(), meta(&format!("s{i}"), 100 + i), &[line(&format!("hello {i}"))]).unwrap(); }
        let l = list(d.path());
        assert_eq!(l.len(), KEEP);
        assert_eq!(l[0].id, format!("s{}", KEEP + 2));
        assert_eq!(read(d.path(), &l[0].id).unwrap()[0].msg, format!("hello {}", KEEP + 2));
        assert!(read(d.path(), "s0").is_err());
    }

    #[test]
    fn rejects_bad_ids_and_names() {
        let d = tempfile::tempdir().unwrap();
        assert!(read(d.path(), "../x").is_err());
        assert!(read_crash_report(d.path(), "..\\app.json").is_err());
        assert!(read_crash_report(d.path(), "a/b.txt").is_err());
        assert!(read_crash_report(d.path(), "x.log").is_err());
        std::fs::create_dir_all(d.path().join("crash-reports")).unwrap();
        std::fs::write(d.path().join("crash-reports").join("crash-1.txt"), "Description: boom").unwrap();
        assert!(read_crash_report(d.path(), "crash-1.txt").unwrap().contains("boom"));
        assert_eq!(crash_report_since(d.path(), 0).as_deref(), Some("crash-1.txt"));
        assert_eq!(crash_report_since(d.path(), u64::MAX / 2), None);
    }
}
