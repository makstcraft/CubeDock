//! System tray: server status, Start / Stop per server, Open and Quit. The menu is rebuilt
//! whenever a server's status changes. Start goes through the window (it has the memory check).

use crate::process::Status;
use crate::state::AppState;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

pub const TRAY_ID: &str = "main";

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn label(s: Status) -> &'static str {
    match s {
        Status::Running => "Running", Status::Starting => "Starting", Status::Stopping => "Stopping",
        Status::Restarting => "Restarting", Status::Crashed => "Crashed", _ => "Stopped",
    }
}

async fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let st = app.state::<Arc<AppState>>().inner().clone();
    let refs = st.data.lock().unwrap().servers.clone();
    let menu = Menu::new(app)?;
    let mut any = false;
    for r in refs {
        let Ok((_, i)) = st.instance(&r.id) else { continue };
        let s = st.procs.snapshot(&r.id).await.status;
        let title = format!("{} — {}", i.name, label(s));
        let sub = Submenu::new(app, title, true)?;
        let running = matches!(s, Status::Running | Status::Starting | Status::Restarting);
        sub.append(&MenuItem::with_id(app, format!("start:{}", r.id), "Start", matches!(s, Status::Stopped | Status::Crashed), None::<&str>)?)?;
        sub.append(&MenuItem::with_id(app, format!("stop:{}", r.id), "Stop", running, None::<&str>)?)?;
        menu.append(&sub)?;
        any = true;
    }
    if !any { menu.append(&MenuItem::with_id(app, "none", "No servers yet", false, None::<&str>)?)?; }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, "open", "Open CubeDock", true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "quit", "Quit (stops servers safely)", true, None::<&str>)?)?;
    Ok(menu)
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let icon = app.default_window_icon().cloned();
    let mut b = TrayIconBuilder::with_id(TRAY_ID).tooltip("CubeDock").show_menu_on_left_click(false)
        .on_menu_event(|app, ev| {
            let id = ev.id().as_ref().to_string();
            match id.as_str() {
                "open" => show_main(app),
                "quit" => {
                    // Same safe path as closing the window: the window stops servers first.
                    show_main(app);
                    let st = app.state::<Arc<AppState>>().inner().clone();
                    let active = tauri::async_runtime::block_on(st.procs.any_active());
                    if active.is_empty() { *st.quitting.lock().unwrap() = true; app.exit(0); }
                    else { let _ = app.emit("app://quit-requested", active); }
                }
                _ if id.starts_with("start:") => { show_main(app); let _ = app.emit("app://tray-start", id[6..].to_string()); }
                _ if id.starts_with("stop:") => {
                    let st = app.state::<Arc<AppState>>().inner().clone();
                    let sid = id[5..].to_string();
                    tauri::async_runtime::spawn(async move { let _ = st.procs.stop(&sid, None).await; });
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|t, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev { show_main(t.app_handle()); }
        });
    if let Some(i) = icon { b = b.icon(i); }
    let tray = b.build(app)?;
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move { if let Ok(m) = build_menu(&app2).await { let _ = tray.set_menu(Some(m)); } });
    Ok(())
}

/// Rebuild the menu (after a status change or a server list change).
pub fn refresh(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let (Some(t), Ok(m)) = (app.tray_by_id(TRAY_ID), build_menu(&app).await) { let _ = t.set_menu(Some(m)); }
    });
}
