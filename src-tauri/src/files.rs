//! File browser for one server folder. Every path is relative to the server root and checked
//! with `fsx::resolve_inside`; links/junctions are shown but never followed.
use crate::error::{AppError, Result};
use crate::fsx::{atomic_write, resolve_inside};
use serde::Serialize;
use std::path::Path;

pub const MAX_TEXT: u64 = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub name: String,
    pub kind: String,
    pub size: Option<u64>,
    /// Unix seconds.
    pub modified: Option<u64>,
    pub protected: bool,
    pub link: bool,
}

/// Files the app or server needs; deleting them breaks the server.
pub fn is_protected(rel: &str) -> bool {
    let r = rel.replace('\\', "/").trim_start_matches("./").to_ascii_lowercase();
    matches!(r.as_str(), "server.jar" | "instance.json" | "eula.txt" | "server.properties" | ".si" | "libraries" | "versions" | "world" | "world/level.dat")
        || r.starts_with(".si/") || r.starts_with("libraries/") || r.starts_with("versions/")
}

pub fn list(root: &Path, rel: &str) -> Result<Vec<Node>> {
    let dir = if rel.is_empty() || rel == "." { crate::fsx::dunce_canon(root)? } else { resolve_inside(root, rel)? };
    let mut out = vec![];
    for e in std::fs::read_dir(&dir)?.flatten() {
        let ft = e.file_type()?;
        let md = e.metadata().ok();
        let name = e.file_name().to_string_lossy().to_string();
        let child = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
        out.push(Node {
            kind: if ft.is_dir() { "dir".into() } else { "file".into() },
            size: if ft.is_file() { md.as_ref().map(|m| m.len()) } else { None },
            modified: md.and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()),
            protected: is_protected(&child),
            link: ft.is_symlink(),
            name,
        });
    }
    out.sort_by(|a, b| (a.kind != "dir").cmp(&(b.kind != "dir")).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(out)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile { pub text: Option<String>, pub binary: bool, pub too_big: bool, pub size: u64 }

pub fn read_text(root: &Path, rel: &str) -> Result<TextFile> {
    let p = resolve_inside(root, rel)?;
    let md = std::fs::symlink_metadata(&p)?;
    if !md.is_file() { return Err(AppError::Invalid("That isn't a file.".into())); }
    if md.len() > MAX_TEXT { return Ok(TextFile { text: None, binary: false, too_big: true, size: md.len() }); }
    let b = std::fs::read(&p)?;
    if b.contains(&0) { return Ok(TextFile { text: None, binary: true, too_big: false, size: md.len() }); }
    match String::from_utf8(b) {
        Ok(t) => Ok(TextFile { text: Some(t), binary: false, too_big: false, size: md.len() }),
        Err(_) => Ok(TextFile { text: None, binary: true, too_big: false, size: md.len() }),
    }
}

/// Save text. The previous version is copied to `history` first so it can be recovered.
pub fn write_text(root: &Path, rel: &str, text: &str, history: &Path) -> Result<()> {
    let p = resolve_inside(root, rel)?;
    if text.len() as u64 > MAX_TEXT { return Err(AppError::Invalid("File is too large to save here.".into())); }
    if let Ok(md) = std::fs::symlink_metadata(&p) {
        if !md.is_file() { return Err(AppError::Invalid("That isn't a file.".into())); }
        std::fs::create_dir_all(history)?;
        let stamp = time::OffsetDateTime::now_utc().unix_timestamp();
        let flat = rel.replace(['/', '\\'], "__");
        std::fs::copy(&p, history.join(format!("{stamp}-{flat}")))?;
    }
    let fmt = crate::configs::format_of(rel);
    crate::configs::check_syntax(text, fmt)?;
    atomic_write(&p, text.as_bytes())
}

pub fn delete(root: &Path, rel: &str) -> Result<()> {
    if is_protected(rel) { return Err(AppError::Invalid("This file is needed by the server and can't be deleted here.".into())); }
    let p = resolve_inside(root, rel)?;
    trash::delete(&p).map_err(|e| AppError::Other(format!("Couldn't move it to the Recycle Bin: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_read_write_protect() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("srv");
        std::fs::create_dir_all(root.join("world")).unwrap();
        std::fs::write(root.join("server.properties"), "motd=a\n").unwrap();
        std::fs::write(root.join("bukkit.yml"), "a: 1\n").unwrap();
        std::fs::write(root.join("bin.dat"), [0u8, 1, 2]).unwrap();
        let l = list(&root, "").unwrap();
        assert_eq!(l[0].name, "world");
        assert!(l.iter().find(|n| n.name == "server.properties").unwrap().protected);
        assert!(read_text(&root, "bin.dat").unwrap().binary);
        let h = d.path().join("hist");
        write_text(&root, "bukkit.yml", "a: 2\n", &h).unwrap();
        assert_eq!(std::fs::read_to_string(root.join("bukkit.yml")).unwrap(), "a: 2\n");
        assert_eq!(std::fs::read_dir(&h).unwrap().count(), 1, "old version kept");
        assert!(write_text(&root, "bukkit.yml", "a: [1\n", &h).is_err(), "syntax checked");
        assert!(write_text(&root, "../escape.txt", "x", &h).is_err());
        assert!(delete(&root, "server.jar").is_err());
        assert!(list(&root, "../").is_err());
    }
}
