//! Saves and restores the main window's position and size, and makes sure a restored
//! window lands on a screen that is still connected.

use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Saved { pub x: i32, pub y: i32, pub w: u32, pub h: u32, pub maximized: bool }

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect { pub x: i32, pub y: i32, pub w: u32, pub h: u32 }

pub const MIN_W: u32 = 640;
pub const MIN_H: u32 = 480;

pub fn load(path: &Path) -> Option<Saved> {
    let s: Saved = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    (s.w >= 200 && s.h >= 150 && s.w < 20000 && s.h < 20000).then_some(s)
}

pub fn save(path: &Path, s: &Saved) { let _ = crate::fsx::atomic_write_json(path, s); }

fn overlap(a: &Rect, b: &Rect) -> (i64, i64) {
    let x = (a.x as i64 + a.w as i64).min(b.x as i64 + b.w as i64) - (a.x as i64).max(b.x as i64);
    let y = (a.y as i64 + a.h as i64).min(b.y as i64 + b.h as i64) - (a.y as i64).max(b.y as i64);
    (x.max(0), y.max(0))
}

/// Where to put the window. `screens` are the monitors' work areas (physical pixels), first = primary.
/// Returns None when the saved rectangle isn't usefully visible: the caller then centres the window.
/// The size is shrunk to fit the screen it lands on.
pub fn place(saved: &Saved, screens: &[Rect]) -> Option<Rect> {
    let r = Rect { x: saved.x, y: saved.y, w: saved.w, h: saved.h };
    // Pick the screen holding the biggest part of the window; it must show at least the title bar.
    let (best, (ox, oy)) = screens.iter().map(|s| (s, overlap(&r, s))).max_by_key(|(_, (x, y))| x * y)?;
    if ox < 120 || oy < 32 { return None; }
    let w = r.w.min(best.w);
    let h = r.h.min(best.h);
    let x = r.x.clamp(best.x, best.x + (best.w - w) as i32);
    let y = r.y.clamp(best.y, best.y + (best.h - h) as i32);
    Some(Rect { x, y, w, h })
}

#[cfg(test)]
mod tests {
    use super::*;
    const MAIN: Rect = Rect { x: 0, y: 0, w: 3440, h: 1440 };
    const PORTRAIT: Rect = Rect { x: 3440, y: -330, w: 1080, h: 1920 };

    #[test]
    fn keeps_visible_window() {
        let s = Saved { x: 100, y: 100, w: 1440, h: 900, maximized: false };
        assert_eq!(place(&s, &[MAIN, PORTRAIT]), Some(Rect { x: 100, y: 100, w: 1440, h: 900 }));
    }
    #[test]
    fn shrinks_to_portrait_screen() {
        let s = Saved { x: 3500, y: 0, w: 1440, h: 900, maximized: false };
        assert_eq!(place(&s, &[MAIN, PORTRAIT]), Some(Rect { x: 3440, y: 0, w: 1080, h: 900 }));
    }
    #[test]
    fn rejects_disconnected_screen() {
        let s = Saved { x: -2500, y: 100, w: 1440, h: 900, maximized: false };
        assert_eq!(place(&s, &[MAIN]), None);
    }
    #[test]
    fn rejects_title_bar_off_screen() {
        let s = Saved { x: 100, y: 1430, w: 1440, h: 900, maximized: false };
        assert_eq!(place(&s, &[MAIN]), None);
    }
    #[test]
    fn no_screens() { assert_eq!(place(&Saved { x: 0, y: 0, w: 800, h: 600, maximized: false }, &[]), None); }
}
