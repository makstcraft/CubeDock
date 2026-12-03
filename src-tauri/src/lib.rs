pub mod appupdate;
pub mod worldread;
pub mod worldmap;
pub mod itemicons;
pub mod seedmap;
pub mod commands;
pub mod commands2;
pub mod commands3;
pub mod commands4;
pub mod clone;
pub mod worlds;
pub mod storage;
pub mod sleep;
pub mod pregen;
pub mod updater;
pub mod optimise;
pub mod roles;
pub mod commands5;
pub mod notify;
pub mod stats;
pub mod create;
pub mod error;
pub mod fsx;
pub mod http;
pub mod installers;
pub mod modrinth;
pub mod modicons;
pub mod motd;
pub mod templates;
pub mod java;
pub mod platform;
pub mod ports;
pub mod process;
pub mod props;
pub mod properties;
pub mod configs;
pub mod players;
pub mod files;
pub mod backups;
pub mod import;
pub mod sources;
pub mod state;
pub mod store;
pub mod sessions;
pub mod winstate;
pub mod tray;
pub mod eula;
pub mod javafix;
pub mod connect;

use process::{LogLine, Manager, Sink, Snapshot};
use serde::Serialize;
use std::sync::Arc;
use tauri::{Emitter, Manager as _};

/// Sends process updates to the window. Holds the handle only once it exists.
struct TauriSink(std::sync::OnceLock<tauri::AppHandle>);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LinesEvent<'a> { id: &'a str, lines: &'a [LogLine] }

impl Sink for TauriSink {
    fn status(&self, s: &Snapshot) {
        if let Some(a) = self.0.get() {
            let _ = a.emit("server://status", s);
            tray::refresh(a);
            commands4::pregen_on_status(a.state::<Arc<state::AppState>>().inner(), &s.id, s.status);
            commands5::notify_status(a, a.state::<Arc<state::AppState>>().inner(), &s.id, s.status);
            commands5::stats_status(a.state::<Arc<state::AppState>>().inner(), &s.id, s.status);
        }
    }
    fn lines(&self, id: &str, lines: &[LogLine]) {
        if let Some(a) = self.0.get() {
            let _ = a.emit("server://lines", LinesEvent { id, lines });
            commands4::pregen_observe(a.state::<Arc<state::AppState>>().inner(), id, lines);
            commands5::notify_lines(a, a.state::<Arc<state::AppState>>().inner(), id, lines);
            commands5::stats_lines(a.state::<Arc<state::AppState>>().inner(), id, lines);
        }
    }
    fn cleared(&self, id: &str) {
        if let Some(a) = self.0.get() { let _ = a.emit("server://console-cleared", id); }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sink = Arc::new(TauriSink(std::sync::OnceLock::new()));
    let procs = Arc::new(Manager::new(sink.clone()));
    let paths = store::AppPaths::detect().expect("app folders");
    let state = Arc::new(state::AppState::new(paths.clone(), procs).expect("app data"));
    create::cleanup_unfinished(&state);
    let win_path = paths.app_json().with_file_name("window.json");
    let win_path2 = win_path.clone();

    tauri::Builder::default()
        // A second copy of the app just brings this one forward. The installer and uninstaller start a
        // copy with --quit-safely: every server is saved and stopped first, and the app closes only
        // if all of them confirmed. Otherwise it stays open and says why (it never force-ends servers).
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if args.iter().any(|a| a == QUIT_SAFELY) { quit_safely(app.clone()); } else { tray::show_main(app); }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .target(tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Folder { path: paths.logs(), file_name: Some("cubedock".into()) }))
                .build(),
        )
        .manage(state.clone())
        .setup(move |app| {
            // Started with --quit-safely while no other copy was running: nothing to stop, don't open.
            if std::env::args().any(|a| a == QUIT_SAFELY) { app.handle().exit(0); return Ok(()); }
            let _ = sink.0.set(app.handle().clone());
            let _ = commands2::APP.set(app.handle().clone());
            commands2::start_background(app.state::<Arc<state::AppState>>().inner().clone());
            { let st = app.state::<Arc<state::AppState>>().inner().clone(); std::thread::spawn(move || commands5::forget_discord(&st)); }
            if let Some(w) = app.get_webview_window("main") {
                restore_window(&w, &win_path); w.show().ok();
                #[cfg(windows)]
                if let Ok(h) = w.hwnd() {
                    let (a, b) = (app.state::<Arc<state::AppState>>().inner().clone(), app.state::<Arc<state::AppState>>().inner().clone());
                    platform::session_end::install(h.0 as isize,
                        move || !tauri::async_runtime::block_on(a.procs.any_active()).is_empty(),
                        move || {
                            log::info!("Windows is signing out or shutting down: stopping servers");
                            *b.quitting.lock().unwrap() = true;
                            let ok = tauri::async_runtime::block_on(commands::stop_all(&b, false, std::time::Duration::from_secs(60)));
                            log::info!("servers stopped before sign-out: {ok}");
                        });
                }
            }
            if let Err(e) = tray::create(app.handle()) { log::warn!("tray icon unavailable: {e}"); }
            Ok(())
        })
        .on_window_event(move |w, ev| {
            match ev {
                tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => remember_window(w, &win_path2, false),
                tauri::WindowEvent::CloseRequested { .. } => remember_window(w, &win_path2, true),
                _ => {}
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = ev {
                let st = w.app_handle().state::<Arc<state::AppState>>().inner().clone();
                if *st.quitting.lock().unwrap() { return; }
                // Never close while servers run: ask the UI, which stops them safely first.
                let active = tauri::async_runtime::block_on(st.procs.any_active());
                if !active.is_empty() {
                    api.prevent_close();
                    let choice = st.data.lock().unwrap().settings.close_action.clone();
                    if choice == "tray" { let _ = w.hide(); }
                    else { let _ = w.emit("app://close-requested", serde_json::json!({ "ids": active, "remembered": choice == "quit" })); }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info, commands::settings_recovery_note, commands::get_settings, commands::set_settings, commands::get_draft, commands::set_draft,
            commands::system_memory, commands::list_servers, commands::list_versions, commands::preview_create,
            commands::create_server, commands::cancel_job, commands::start_server, commands::stop_server,
            commands::restart_server, commands::force_stop_server, commands::send_command, commands::server_log,
            commands::server_metrics, commands::delete_server, commands::open_server_folder, commands::open_link, commands::open_project_link,
            commands::list_runtimes, commands::remove_runtime, commands::find_leftovers, commands::end_leftover,
            commands::active_servers, commands::unregister_server, commands::rename_server, commands::console_sessions, commands::console_session, commands::crash_report, commands::quit_app, appupdate::app_stop_for_update, appupdate::app_update_aborted,commands::window_action,
            commands2::backups_list, commands2::backups_settings, commands2::backup_now, commands2::backup_restore, commands2::backup_delete, commands2::backup_roles_export_only,commands2::backups_cleanup,
            commands2::props_get, commands2::props_save, commands2::config_files, commands2::config_read, commands2::config_set_values, commands2::config_save_raw,
            commands2::files_list, commands2::file_read, commands2::file_write, commands2::file_delete,
            commands2::players_list, commands2::player_action, commands2::whitelist_set,
            commands2::server_tick, commands2::memory_budget,
            commands2::import_inspect, commands2::import_start, commands2::set_memory, commands2::sleep_get, commands2::sleep_set,
            commands::template_check, commands3::mods_list, commands3::mods_search, commands3::mods_plan, commands3::mods_install,
            commands3::mods_set_enabled, commands3::mods_remove, commands3::mods_updates, commands3::mods_update, commands3::mods_add_local, commands3::mod_icon, commands4::clone_preview, commands4::clone_server, commands4::worlds_list, commands4::world_switch, commands4::world_reset_preview, commands4::world_reset, commands4::world_import, commands4::world_export, commands4::storage_report, commands4::storage_clean, commands4::pregen_get, commands4::pregen_start, commands4::pregen_control, commands4::pregen_clear, commands3::motd_info, commands3::motd_set_mini, updater::update_plan, updater::update_preview, updater::update_run, updater::update_rollback, updater::update_forget_rollback, commands5::roles_get, commands5::roles_save, commands5::roles_apply, commands5::role_assign, commands5::roles_check, commands5::notify_get, commands5::notify_set, commands5::notify_test, commands5::stats_get, commands5::stats_delete, commands5::companion_install, commands5::companion_set_others, optimise::optimise_plan, optimise::optimise_apply, optimise::optimise_undo, eula::eula_status, eula::eula_accept, javafix::java_repair, worldmap::map_regions, worldmap::map_tile, worldmap::map_clear_cache, worldmap::map_players, worldmap::map_player_detail, worldmap::map_player_command, itemicons::map_item_icons, seedmap::seed_info, seedmap::seed_biomes, seedmap::seed_biome_at, seedmap::seed_structures, seedmap::seed_nearest, seedmap::seed_landmarks, seedmap::seed_slime, connect::connect_info, connect::connect_public_ip,
        ])
        .build(tauri::generate_context!())
        .expect("error while building CubeDock")
        .run(|app, ev| {
            // Any other way the app is asked to exit: never end running servers without a save.
            if let tauri::RunEvent::ExitRequested { api, .. } = ev {
                let st = app.state::<Arc<state::AppState>>().inner().clone();
                if *st.quitting.lock().unwrap() { return; }
                let active = tauri::async_runtime::block_on(st.procs.any_active());
                if !active.is_empty() {
                    api.prevent_exit();
                    tray::show_main(app);
                    let _ = app.emit("app://quit-requested", active);
                }
            }
        });
}
#[cfg(test)]
mod live_tests;

const QUIT_SAFELY: &str = "--quit-safely";
/// Written to %TEMP% when --quit-safely fails; windows/hooks.nsh reads and deletes it.
const QUIT_SAFELY_RESULT: &str = "CubeDock-quit-safely.txt";

/// Asked by the installer or uninstaller to close: save and stop servers, then exit only if all confirmed.
fn quit_safely(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let st = app.state::<Arc<state::AppState>>().inner().clone();
        if *st.quitting.lock().unwrap() { return; }
        // One run at a time: the installer may ask again while servers are still saving.
        static RUNNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if RUNNING.swap(true, std::sync::atomic::Ordering::SeqCst) { return; }
        log::info!("asked to quit safely (installer or uninstaller)");
        let r = appupdate::stop_all_saved(&st).await;
        RUNNING.store(false, std::sync::atomic::Ordering::SeqCst);
        log::info!("quit safely: {}", appupdate::summary(&r));
        if r.ok {
            *st.quitting.lock().unwrap() = true;
            app.exit(0);
        } else {
            // Tell the waiting installer or uninstaller at once, so it can cancel instead of waiting.
            let _ = std::fs::write(std::env::temp_dir().join(QUIT_SAFELY_RESULT), appupdate::summary(&r));
            tray::show_main(&app);
            let _ = app.emit("app://quit-safely-failed", appupdate::summary(&r));
        }
    });
}

/// Put the window back where it was, if that place is still on a connected screen.
fn restore_window(w: &tauri::WebviewWindow, path: &std::path::Path) {
    use tauri::{PhysicalPosition, PhysicalSize};
    let Some(saved) = winstate::load(path) else { return };
    let screens: Vec<winstate::Rect> = {
        let prim = w.primary_monitor().ok().flatten().map(|m| *m.position());
        let mut v: Vec<_> = w.available_monitors().unwrap_or_default().iter().map(|m| {
            let a = m.work_area();
            (Some(*m.position()) == prim, winstate::Rect { x: a.position.x, y: a.position.y, w: a.size.width, h: a.size.height })
        }).collect();
        v.sort_by_key(|(p, _)| !*p);
        v.into_iter().map(|(_, r)| r).collect()
    };
    if let Some(r) = winstate::place(&saved, &screens) {
        let _ = w.set_size(PhysicalSize::new(r.w, r.h));
        let _ = w.set_position(PhysicalPosition::new(r.x, r.y));
        if saved.maximized { let _ = w.maximize(); }
    } else {
        let _ = w.center();
    }
}

/// Remember the restored (not maximised) size and position. Written at most twice a second
/// while moving, and always when the window is closed.
fn remember_window(w: &tauri::Window, path: &std::path::Path, force: bool) {
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    static LAST: Mutex<(Option<Instant>, Option<winstate::Saved>)> = Mutex::new((None, None));
    let mut g = LAST.lock().unwrap();
    if g.1.is_none() { g.1 = winstate::load(path); }
    if !w.is_minimized().unwrap_or(false) && !w.is_fullscreen().unwrap_or(false) {
        if w.is_maximized().unwrap_or(false) {
            if let Some(p) = g.1.as_mut() { p.maximized = true; }
        } else if let (Ok(p), Ok(s)) = (w.outer_position(), w.inner_size()) {
            g.1 = Some(winstate::Saved { x: p.x, y: p.y, w: s.width, h: s.height, maximized: false });
        }
    }
    if force || g.0.is_none_or(|t| t.elapsed() >= Duration::from_millis(500)) {
        g.0 = Some(Instant::now());
        if let Some(s) = g.1 { winstate::save(path, &s); }
    }
}
