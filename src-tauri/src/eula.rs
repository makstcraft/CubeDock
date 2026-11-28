//! Minecraft EULA for an existing server. A game server starts only when BOTH CubeDock's record
//! (`eulaAcceptedAt` in instance.json) and the server's own eula.txt say accepted. Only the user's
//! own click in the EULA dialog changes either; nothing here accepts anything by itself.
use crate::error::{AppError, Result};
use crate::process::Status;
use crate::state::AppState;
use crate::store::Instance;
use serde::Serialize;
use std::path::Path;
use std::sync::Arc;
use tauri::State;

type St<'a> = State<'a, Arc<AppState>>;

pub const NOT_ACCEPTED: &str = "This server can't start until you accept the Minecraft EULA. Mojang requires it for every Minecraft server.";

/// Velocity is a proxy, not a Minecraft server, so it has no eula.txt of its own.
pub fn needs_file(software: &str) -> bool { software != "Velocity" }

/// eula.txt has a line `eula=true` (case-insensitive, spaces allowed).
pub fn file_says_true(text: &str) -> bool {
    text.lines().any(|l| { let l = l.trim(); l.split_once('=').is_some_and(|(k, v)| k.trim().eq_ignore_ascii_case("eula") && v.trim().eq_ignore_ascii_case("true")) })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EulaState { pub record: bool, pub file: bool, pub needs_file: bool }

impl EulaState {
    pub fn accepted(&self) -> bool { self.record && (self.file || !self.needs_file) }
}

pub fn state(dir: &Path, i: &Instance) -> EulaState {
    let file = std::fs::read_to_string(dir.join("eula.txt")).is_ok_and(|t| file_says_true(&t));
    EulaState { record: i.eula_accepted_at.is_some(), file, needs_file: needs_file(&i.software) }
}

/// New eula.txt text: every other line kept, every `eula=` line replaced by one `eula=true`.
pub fn accepted_text(old: &str, now: &str) -> String {
    let mut out: Vec<String> = vec![];
    let mut put = false;
    for l in old.lines() {
        let is_eula = l.trim().split_once('=').is_some_and(|(k, _)| k.trim().eq_ignore_ascii_case("eula"));
        if is_eula {
            if !put { out.push(format!("#Accepted by the user in CubeDock on {now}")); out.push("eula=true".into()); put = true; }
        } else {
            out.push(l.to_string());
        }
    }
    if !put {
        if out.is_empty() { out.push("#By changing the setting below to TRUE you are indicating your agreement to our EULA (https://aka.ms/MinecraftEULA).".into()); }
        out.push(format!("#Accepted by the user in CubeDock on {now}"));
        out.push("eula=true".into());
    }
    out.join("\n") + "\n"
}

/// Writes both places. Keeps an existing record's date; only fills in what's missing.
pub fn accept(dir: &Path, i: &mut Instance, now: &str) -> Result<()> {
    let s = state(dir, i);
    if s.needs_file && !s.file {
        let old = std::fs::read_to_string(dir.join("eula.txt")).unwrap_or_default();
        crate::fsx::atomic_write(&dir.join("eula.txt"), accepted_text(&old, now).as_bytes())?;
    }
    if i.eula_accepted_at.is_none() {
        i.eula_accepted_at = Some(now.to_string());
        crate::store::save_instance(dir, i)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn eula_status(st: St<'_>, id: String) -> Result<EulaState> {
    let (dir, i) = st.instance(&id)?;
    Ok(state(&dir, &i))
}

/// Called only from the EULA dialog after the user ticked the box and clicked Accept.
/// `agreed` must be true: the dialog sends exactly what the user ticked.
#[tauri::command]
pub async fn eula_accept(st: St<'_>, id: String, agreed: bool) -> Result<()> {
    if !agreed { return Err(AppError::Invalid("Tick “I have read and agree” first.".into())); }
    let (dir, mut i) = st.instance(&id)?;
    if !matches!(st.procs.snapshot(&id).await.status, Status::Stopped | Status::Crashed) {
        return Err(AppError::Busy("Stop the server first.".into()));
    }
    let now = time::OffsetDateTime::now_utc().format(&time::format_description::well_known::Rfc3339).unwrap_or_default();
    accept(&dir, &mut i, &now)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inst(sw: &str, rec: bool) -> Instance {
        Instance { schema: 1, id: "x".into(), name: "x".into(), icon_id: "oak".into(), custom_icon: false, software: sw.into(), mc_version: "26.3".into(), build: None, java_major: 25, runtime_id: None, ram_mb: 2048, max_players: 5, java_port: 25590, eula_accepted_at: rec.then(|| "2026-01-01T00:00:00Z".into()), created_at: "".into(), join_method: "lan".into(), template: "blank".into(), motd: "m".into(), jvm_flags: vec![], installing: false, backup: Default::default(), sleep: Default::default(), notify: Default::default(), user_started: false, launch: None, build_label: None, custom_jar_sha256: None }
    }

    #[test]
    fn needs_both_record_and_file() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        let neither = state(d, &inst("Fabric", false));
        assert!(!neither.accepted());
        std::fs::write(d.join("eula.txt"), "eula=true\n").unwrap();
        let file_only = state(d, &inst("Fabric", false));
        assert!(file_only.file && !file_only.record && !file_only.accepted(), "eula.txt alone isn't enough");
        std::fs::write(d.join("eula.txt"), "eula=false\n").unwrap();
        let record_only = state(d, &inst("Fabric", true));
        assert!(record_only.record && !record_only.file && !record_only.accepted(), "record alone isn't enough");
        std::fs::write(d.join("eula.txt"), "#x\n eula = TRUE \n").unwrap();
        assert!(state(d, &inst("Fabric", true)).accepted());
        std::fs::remove_file(d.join("eula.txt")).unwrap();
        assert!(state(d, &inst("Velocity", true)).accepted(), "Velocity has no eula.txt");
        assert!(!state(d, &inst("Velocity", false)).accepted());
    }

    #[test]
    fn file_parsing_is_strict() {
        assert!(!file_says_true("#eula=true\neula=false\n"));
        assert!(!file_says_true("eula=truex\n"));
        assert!(!file_says_true(""));
        assert!(file_says_true("EULA=true\r\n"));
    }

    #[test]
    fn accepted_text_keeps_other_lines_and_one_eula_line() {
        let t = accepted_text("#By changing...\n#date\neula=false\nother=1\neula=false\n", "NOW");
        assert_eq!(t.matches("eula=true").count(), 1);
        assert!(!t.contains("eula=false"));
        assert!(t.contains("#By changing...") && t.contains("other=1") && t.contains("NOW"));
        let fresh = accepted_text("", "NOW");
        assert!(fresh.contains("aka.ms/MinecraftEULA") && fresh.ends_with("eula=true\n"));
    }

    #[test]
    fn accept_fills_in_only_what_is_missing() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        // eula.txt already true, record missing: file untouched, record added.
        std::fs::write(d.join("eula.txt"), "eula=true\n").unwrap();
        let mut i = inst("Fabric", false);
        crate::store::save_instance(d, &i).unwrap();
        accept(d, &mut i, "NOW").unwrap();
        assert_eq!(std::fs::read_to_string(d.join("eula.txt")).unwrap(), "eula=true\n");
        assert_eq!(crate::store::load_instance(d).unwrap().eula_accepted_at.as_deref(), Some("NOW"));
        // Record present, eula.txt false: file fixed, record's original date kept.
        std::fs::write(d.join("eula.txt"), "eula=false\n").unwrap();
        let mut j = inst("Fabric", true);
        crate::store::save_instance(d, &j).unwrap();
        accept(d, &mut j, "LATER").unwrap();
        assert!(state(d, &j).accepted());
        assert_eq!(crate::store::load_instance(d).unwrap().eula_accepted_at.as_deref(), Some("2026-01-01T00:00:00Z"));
    }

    #[test]
    fn launch_refuses_until_both_are_set() {
        // The start path uses the same state, so "file only" (the case found in testing) can't start.
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("eula.txt"), "eula=true\n").unwrap();
        assert!(!state(t.path(), &inst("Paper", false)).accepted());
    }
}
