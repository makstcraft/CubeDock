//! Get a server's Java back when its runtime folder is gone (deleted, moved, or a fresh data
//! folder). Downloads the same official Eclipse Temurin build that creating a server uses.
use crate::commands2::spawn_job;
use crate::error::{AppError, Result};
use crate::process::Status;
use crate::state::AppState;
use std::sync::Arc;
use tauri::{AppHandle, State};

type St<'a> = State<'a, Arc<AppState>>;

pub fn missing_text(major: u32) -> String {
    format!("Java {major} for this server is missing, so it can't start. CubeDock can download it again.")
}

/// Starts a job that downloads Java for this server and points the server at it.
#[tauri::command]
pub async fn java_repair(app: AppHandle, st: St<'_>, id: String) -> Result<String> {
    let (_, i) = st.instance(&id)?;
    if !matches!(st.procs.snapshot(&id).await.status, Status::Stopped | Status::Crashed) {
        return Err(AppError::Busy("Stop the server first.".into()));
    }
    let major = i.java_major;
    let steps = vec![format!("Downloading Java {major}")];
    Ok(spawn_job(app, st.inner(), steps, move |st, cancel, emit| async move {
        emit(0, None, None);
        let e2 = emit.clone();
        let rt = crate::java::ensure(&st.http, &st.paths.runtimes(), major, &cancel, move |jp| match jp {
            crate::java::JavaProgress::Download(d, t) => e2(0, Some(d), t),
            // File counts, not bytes: report no numbers so the UI shows "Unpacking".
            crate::java::JavaProgress::Extract(_, _) => e2(0, None, None),
        }).await?;
        let (dir, mut inst) = st.instance(&id)?;
        inst.runtime_id = Some(rt.id.clone());
        crate::store::save_instance(&dir, &inst)?;
        Ok(Some(format!("Java {major} is ready.")))
    }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn message_names_the_version_and_no_missing_screen() {
        let t = super::missing_text(25);
        assert!(t.contains("Java 25"));
        assert!(!t.contains("Settings"), "must not point to a screen that has no repair button");
    }
}
