//! Phase 3 commands: plugins and mods (Modrinth and local files).
use crate::commands2::{safety_backup, spawn_job};
use crate::error::{AppError, Result};
use crate::modrinth::{self, Hit, Installed, UpdateRow};
use crate::process::Status;
use crate::state::AppState;
use serde::Serialize;
use std::sync::Arc;
use tauri::{AppHandle, State};

type St<'a> = State<'a, Arc<AppState>>;

async fn is_stopped(st: &AppState, id: &str) -> bool {
    matches!(st.procs.snapshot(id).await.status, Status::Stopped | Status::Crashed)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModsView {
    /// "plugins" or "mods"; None when this software can't load either.
    folder: Option<String>,
    /// Players must install client-side mods too (only on mod loaders).
    mod_loader: bool,
    loaders: Vec<String>,
    items: Vec<Installed>,
    running: bool,
}

#[tauri::command]
pub async fn mods_list(st: St<'_>, id: String) -> Result<ModsView> {
    let (dir, i) = st.instance(&id)?;
    let running = !is_stopped(&st, &id).await;
    Ok(match modrinth::loaders_for(&i.software) {
        None => ModsView { folder: None, mod_loader: false, loaders: vec![], items: vec![], running },
        Some((l, f)) => ModsView { folder: Some(f.into()), mod_loader: modrinth::is_mod_loader(&i.software), loaders: l.iter().map(|s| s.to_string()).collect(), items: modrinth::list(&dir, &i.software)?, running },
    })
}

#[tauri::command]
pub async fn mods_search(st: St<'_>, id: String, query: String, offset: u32) -> Result<Vec<Hit>> {
    let (_, i) = st.instance(&id)?;
    modrinth::search(&st.http, &i.software, &i.mc_version, &query, offset).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallPreview { items: Vec<modrinth::Pick>, friends_need: Vec<String> }

/// What installing a project would add (with dependencies), before anything changes.
#[tauri::command]
pub async fn mods_plan(st: St<'_>, id: String, project: String) -> Result<InstallPreview> {
    let (dir, i) = st.instance(&id)?;
    let have = modrinth::load_records(&dir).items;
    let items = modrinth::plan(&st.http, &i.software, &i.mc_version, &project, &have).await?;
    let friends_need = if modrinth::is_mod_loader(&i.software) { items.iter().filter(|p| p.client_side == "required").map(|p| p.title.clone()).collect() } else { vec![] };
    Ok(InstallPreview { items, friends_need })
}

/// Back up (if the user left that on), then install the project and its dependencies.
#[tauri::command]
pub fn mods_install(app: AppHandle, st: St, id: String, project: String) -> Result<String> {
    st.server_dir(&id)?;
    Ok(spawn_job(app, st.inner(), vec!["Backing up".into(), "Checking versions".into(), "Downloading and verifying".into()], move |st, cancel, emit| async move {
        emit(0, None, None);
        safety_backup(&st, &id, "Before mod change").await?;
        emit(1, None, None);
        let (dir, i) = st.instance(&id)?;
        let have = modrinth::load_records(&dir).items;
        let plan = modrinth::plan(&st.http, &i.software, &i.mc_version, &project, &have).await?;
        for (n, p) in plan.iter().enumerate() {
            emit(2, Some(n as u64), Some(plan.len() as u64));
            modrinth::install_pick(&st.http, &st.paths.cache(), &dir, &i.software, p, &cancel).await?;
        }
        Ok(None)
    }))
}

#[tauri::command]
pub async fn mods_set_enabled(st: St<'_>, id: String, file: String, on: bool) -> Result<()> {
    if !is_stopped(&st, &id).await { return Err(AppError::Busy("Stop the server first. Windows keeps plugin and mod files locked while it runs.".into())); }
    safety_backup(st.inner(), &id, "Before mod change").await?;
    let (dir, i) = st.instance(&id)?;
    modrinth::set_enabled(&dir, &i.software, &file, on)
}

#[tauri::command]
pub async fn mods_remove(st: St<'_>, id: String, file: String) -> Result<()> {
    if !is_stopped(&st, &id).await { return Err(AppError::Busy("Stop the server first. Windows keeps plugin and mod files locked while it runs.".into())); }
    safety_backup(st.inner(), &id, "Before mod change").await?;
    let (dir, i) = st.instance(&id)?;
    modrinth::remove(&dir, &i.software, &file)
}

#[tauri::command]
pub async fn mods_updates(st: St<'_>, id: String) -> Result<Vec<UpdateRow>> {
    let (dir, i) = st.instance(&id)?;
    let _ = modrinth::identify_local(&st.http, &dir, &i.software).await;
    Ok(modrinth::updates(&st.http, &dir, &i.software, &i.mc_version).await?.into_iter().map(|(r, _)| r).collect())
}

/// Update one file (or all with `file` = None): backup, download the new version, then
/// replace the old file (to the Recycle Bin). Server must be stopped.
#[tauri::command]
pub fn mods_update(app: AppHandle, st: St, id: String, file: Option<String>) -> Result<String> {
    st.server_dir(&id)?;
    if !tauri::async_runtime::block_on(is_stopped(&st, &id)) { return Err(AppError::Busy("Stop the server before updating plugins or mods.".into())); }
    Ok(spawn_job(app, st.inner(), vec!["Backing up".into(), "Checking updates".into(), "Downloading and replacing".into()], move |st, cancel, emit| async move {
        emit(0, None, None);
        safety_backup(&st, &id, "Before mod change").await?;
        emit(1, None, None);
        let (dir, i) = st.instance(&id)?;
        let ups: Vec<_> = modrinth::updates(&st.http, &dir, &i.software, &i.mc_version).await?.into_iter()
            .filter(|(r, _)| file.as_ref().is_none_or(|f| *f == r.file_name)).collect();
        for (n, (row, pick)) in ups.iter().enumerate() {
            emit(2, Some(n as u64), Some(ups.len() as u64));
            let (old, enabled) = modrinth::file_on_disk(&dir, &i.software, &row.file_name)?;
            if pick.file_name != row.file_name {
                let f = modrinth::folder(&dir, &i.software)?;
                if f.join(&pick.file_name).exists() { return Err(AppError::Busy(format!("{} is already in the folder.", pick.file_name))); }
            }
            // Move the old file away first so the new one never sits beside it.
            let aside = old.with_extension("old-update");
            std::fs::rename(&old, &aside)?;
            if let Err(e) = modrinth::install_pick(&st.http, &st.paths.cache(), &dir, &i.software, pick, &cancel).await {
                let _ = std::fs::rename(&aside, &old);
                return Err(e);
            }
            let _ = trash::delete(&aside);
            if !enabled { modrinth::set_enabled(&dir, &i.software, &pick.file_name, false)?; }
        }
        Ok(None)
    }))
}

/// Add a .jar the user chose with the file picker, after checking it fits this server.
#[tauri::command]
pub async fn mods_add_local(st: St<'_>, id: String, path: String) -> Result<String> {
    let p = std::path::PathBuf::from(&path);
    if !p.is_absolute() { return Err(AppError::Invalid("Choose a file.".into())); }
    safety_backup(st.inner(), &id, "Before mod change").await?;
    let (dir, i) = st.instance(&id)?;
    let name = modrinth::add_local(&dir, &i.software, &p)?;
    let _ = modrinth::identify_local(&st.http, &dir, &i.software).await;
    Ok(name)
}

/// Icon for a search result (`icon_url`) or an installed file: its Modrinth project icon when
/// it is known on Modrinth (installed from there or matched by hash), otherwise the icon the JAR
/// declares. None means "no reliable icon": the UI shows its plain fallback.
#[tauri::command]
pub async fn mod_icon(st: St<'_>, id: String, icon_url: Option<String>, project_id: Option<String>, file_name: Option<String>) -> Result<Option<String>> {
    let (dir, i) = st.instance(&id)?;
    let cache = st.paths.cache();
    if let Some(u) = icon_url { return crate::modicons::modrinth_icon(&st.http, &cache, &u).await; }
    if let Some(pid) = project_id {
        if let Ok(Some(u)) = modrinth::project_icon_url(&st.http, &pid).await {
            if let Ok(Some(d)) = crate::modicons::modrinth_icon(&st.http, &cache, &u).await { return Ok(Some(d)); }
        }
    }
    if let Some(n) = file_name {
        let (p, _) = modrinth::file_on_disk(&dir, &i.software, &n)?;
        return Ok(tokio::task::spawn_blocking(move || crate::modicons::jar_icon(&p)).await.unwrap_or(None));
    }
    Ok(None)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MotdInfo { legacy: String, mini: Option<crate::motd::MiniState>, plugins: bool }

/// Current server list message: the built-in one and, if installed, MiniMOTD's.
#[tauri::command]
pub fn motd_info(st: St, id: String) -> Result<MotdInfo> {
    let (dir, i) = st.instance(&id)?;
    let text = std::fs::read_to_string(dir.join("server.properties")).unwrap_or_default();
    let legacy = crate::properties::parse(&text).into_iter().find(|(k, _)| k == "motd").map(|(_, v)| v).unwrap_or_default();
    Ok(MotdInfo { legacy, mini: crate::motd::state(&dir, &i.software), plugins: matches!(i.software.as_str(), "Paper" | "Purpur" | "Folia" | "Spigot" | "CraftBukkit" | "Velocity") })
}

/// Save the MOTD into MiniMOTD's main.conf (backup first). Reloads MiniMOTD if the server runs.
#[tauri::command]
pub async fn motd_set_mini(st: St<'_>, id: String, line1: String, line2: String) -> Result<bool> {
    let st = st.inner().clone();
    let (dir, i) = st.instance(&id)?;
    safety_backup(&st, &id, "Before config edit").await?;
    crate::motd::write(&dir, &i.software, &line1, &line2)?;
    let running = st.procs.snapshot(&id).await.status == Status::Running;
    if running { let _ = st.procs.send(&id, "minimotd reload").await; }
    Ok(running)
}
