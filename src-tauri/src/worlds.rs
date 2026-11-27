//! Worlds: list, switch, import, export, and reset one dimension. Layouts are detected from the
//! folders on disk, never assumed from the software:
//! - Minecraft 26.x: `<level>/dimensions/minecraft/{overworld,the_nether,the_end}/region…`
//! - older Vanilla/mod loaders: `<level>/region`, `<level>/DIM-1/region`, `<level>/DIM1/region`
//! - older Bukkit/Paper: `<level>/region`, `<level>_nether/DIM-1/region`, `<level>_the_end/DIM1/region`
//!
//! Only terrain folders (region, entities, poi) are ever reset; level.dat, players and data stay.

use crate::error::{AppError, Result};
use serde::Serialize;
use std::path::{Path, PathBuf};

pub const TERRAIN: &[&str] = &["region", "entities", "poi"];

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Dim { Overworld, Nether, End }

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DimInfo { pub dim: Dim, pub folder: String, pub exists: bool, pub size: u64 }

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WorldInfo { pub name: String, pub current: bool, pub size: u64, pub layout: &'static str, pub dims: Vec<DimInfo> }

pub fn dir_size(p: &Path) -> u64 {
    walkdir::WalkDir::new(p).follow_links(false).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()).map(|e| e.metadata().map(|m| m.len()).unwrap_or(0)).sum()
}

/// Folder holding each dimension's terrain, for world `level` in `server`.
pub fn dim_dirs(server: &Path, level: &str) -> (&'static str, Vec<(Dim, PathBuf)>) {
    let root = server.join(level);
    let modern = root.join("dimensions").join("minecraft");
    if modern.is_dir() {
        return ("Minecraft 26", vec![(Dim::Overworld, modern.join("overworld")), (Dim::Nether, modern.join("the_nether")), (Dim::End, modern.join("the_end"))]);
    }
    let bukkit_n = server.join(format!("{level}_nether")).join("DIM-1");
    let bukkit_e = server.join(format!("{level}_the_end")).join("DIM1");
    if bukkit_n.is_dir() || bukkit_e.is_dir() {
        return ("Bukkit (separate folders)", vec![(Dim::Overworld, root.clone()), (Dim::Nether, bukkit_n), (Dim::End, bukkit_e)]);
    }
    ("Vanilla", vec![(Dim::Overworld, root.clone()), (Dim::Nether, root.join("DIM-1")), (Dim::End, root.join("DIM1"))])
}

fn terrain_size(d: &Path) -> u64 { TERRAIN.iter().map(|t| dir_size(&d.join(t))).sum() }

/// Folders that belong to world `level` (Bukkit keeps the Nether and End beside it).
pub fn world_folders(server: &Path, level: &str) -> Vec<PathBuf> {
    [level.to_string(), format!("{level}_nether"), format!("{level}_the_end")].into_iter().map(|n| server.join(n)).filter(|p| p.is_dir()).collect()
}

pub fn list(server: &Path, current: &str) -> Vec<WorldInfo> {
    let Ok(rd) = std::fs::read_dir(server) else { return vec![] };
    let mut names: Vec<String> = rd.flatten().filter(|e| e.path().join("level.dat").is_file() && !e.file_type().map(|t| t.is_symlink()).unwrap_or(true))
        .map(|e| e.file_name().to_string_lossy().to_string()).collect();
    // Bukkit's companion folders carry their own level.dat; show them under their main world.
    names.retain(|n| !((n.ends_with("_nether") || n.ends_with("_the_end")) && names_has_base(server, n)));
    if !names.iter().any(|n| n == current) && server.join(current).is_dir() { names.push(current.into()); }
    names.sort();
    names.into_iter().map(|n| {
        let (layout, dims) = dim_dirs(server, &n);
        WorldInfo {
            current: n == current,
            size: world_folders(server, &n).iter().map(|p| dir_size(p)).sum(),
            layout,
            dims: dims.into_iter().map(|(d, p)| DimInfo { dim: d, exists: TERRAIN.iter().any(|t| p.join(t).is_dir()), size: terrain_size(&p), folder: p.strip_prefix(server).unwrap_or(&p).to_string_lossy().replace('\\', "/") }).collect(),
            name: n,
        }
    }).collect()
}

fn names_has_base(server: &Path, n: &str) -> bool {
    let base = n.trim_end_matches("_nether").trim_end_matches("_the_end");
    server.join(base).join("level.dat").is_file()
}

/// A world folder name: one plain folder directly inside the server.
pub fn valid_name(n: &str) -> bool {
    !n.is_empty() && n.len() <= 64 && n.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | ' '))
        && !n.starts_with([' ', '.']) && !n.ends_with(' ')
        && crate::fsx::check_relative(n).is_ok()
}

/// Terrain folders a reset would remove for one dimension.
pub fn reset_targets(server: &Path, level: &str, dim: Dim) -> Vec<PathBuf> {
    let (_, dims) = dim_dirs(server, level);
    let Some((_, d)) = dims.into_iter().find(|(x, _)| *x == dim) else { return vec![] };
    TERRAIN.iter().map(|t| d.join(t)).filter(|p| p.is_dir()).collect()
}

/// Find the folder holding level.dat in an unpacked import (the root or one level down).
pub fn find_level_root(dir: &Path) -> Option<PathBuf> {
    if dir.join("level.dat").is_file() { return Some(dir.to_path_buf()); }
    let subs: Vec<PathBuf> = std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).filter(|p| p.join("level.dat").is_file()).collect();
    (subs.len() == 1).then(|| subs[0].clone())
}

/// Zip the world's folders to `dest` (written as .part, renamed when complete).
pub fn export(server: &Path, level: &str, dest: &Path, mut progress: impl FnMut(u64, u64), cancel: impl Fn() -> bool) -> Result<()> {
    use std::io::Write;
    let folders = world_folders(server, level);
    if folders.is_empty() { return Err(AppError::NotFound("That world has no folder yet.".into())); }
    let total: u64 = folders.iter().map(|f| dir_size(f)).sum();
    let part = dest.with_extension("zip.part");
    let res: Result<()> = (|| {
        let mut z = zip::ZipWriter::new(std::fs::File::create(&part)?);
        let opt: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(true);
        let mut done = 0;
        for f in &folders {
            for e in walkdir::WalkDir::new(f).follow_links(false).into_iter().filter_map(|e| e.ok()) {
                if cancel() { return Err(AppError::Cancelled); }
                if !e.file_type().is_file() || e.path().ends_with("session.lock") { continue; }
                let rel = e.path().strip_prefix(server).map_err(|x| AppError::Other(x.to_string()))?.to_string_lossy().replace('\\', "/");
                let Ok(mut src) = std::fs::File::open(e.path()) else { continue };
                z.start_file(rel.as_str(), opt).map_err(|x| AppError::Other(x.to_string()))?;
                std::io::copy(&mut src, &mut z)?;
                done += e.metadata().map(|m| m.len()).unwrap_or(0);
                progress(done, total);
            }
        }
        let mut f = z.finish().map_err(|x| AppError::Other(x.to_string()))?;
        f.flush()?; f.sync_all()?;
        Ok(())
    })();
    if let Err(e) = res { let _ = std::fs::remove_file(&part); return Err(e); }
    if dest.exists() { std::fs::remove_file(dest)?; }
    std::fs::rename(&part, dest)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk(p: &Path) { std::fs::create_dir_all(p).unwrap(); }

    #[test]
    fn detects_three_layouts() {
        let d = tempfile::tempdir().unwrap();
        let s = d.path();
        // 26.x
        mk(&s.join("world/dimensions/minecraft/the_nether/region"));
        std::fs::write(s.join("world/level.dat"), b"x").unwrap();
        assert_eq!(dim_dirs(s, "world").0, "Minecraft 26");
        assert_eq!(reset_targets(s, "world", Dim::Nether), vec![s.join("world/dimensions/minecraft/the_nether/region")]);
        assert!(reset_targets(s, "world", Dim::End).is_empty());
        // Bukkit
        mk(&s.join("b/region")); std::fs::write(s.join("b/level.dat"), b"x").unwrap();
        mk(&s.join("b_nether/DIM-1/region")); std::fs::write(s.join("b_nether/level.dat"), b"x").unwrap();
        assert_eq!(dim_dirs(s, "b").0, "Bukkit (separate folders)");
        assert_eq!(reset_targets(s, "b", Dim::Nether), vec![s.join("b_nether/DIM-1/region")]);
        // Overworld reset never touches DIM folders or level.dat.
        assert_eq!(reset_targets(s, "b", Dim::Overworld), vec![s.join("b/region")]);
        // Vanilla
        mk(&s.join("v/DIM1/region")); mk(&s.join("v/region")); std::fs::write(s.join("v/level.dat"), b"x").unwrap();
        assert_eq!(dim_dirs(s, "v").0, "Vanilla");
        assert_eq!(reset_targets(s, "v", Dim::End), vec![s.join("v/DIM1/region")]);
        let l = list(s, "world");
        assert_eq!(l.iter().map(|w| w.name.as_str()).collect::<Vec<_>>(), ["b", "v", "world"], "companion folder hidden");
        assert!(l.iter().find(|w| w.name == "world").unwrap().current);
    }

    #[test]
    fn names_and_import_roots() {
        assert!(valid_name("world_2") && valid_name("My World"));
        for n in ["", "..", "a/b", "a\\b", "CON", ".hidden", "x:y"] { assert!(!valid_name(n), "{n}"); }
        let d = tempfile::tempdir().unwrap();
        mk(&d.path().join("inner"));
        std::fs::write(d.path().join("inner/level.dat"), b"x").unwrap();
        assert_eq!(find_level_root(d.path()), Some(d.path().join("inner")));
    }

    #[test]
    fn export_zips_world_folders() {
        let d = tempfile::tempdir().unwrap();
        let s = d.path().join("srv");
        mk(&s.join("world/region")); std::fs::write(s.join("world/level.dat"), b"x").unwrap();
        std::fs::write(s.join("world/session.lock"), b"x").unwrap();
        mk(&s.join("world_nether/DIM-1"));
        let z = d.path().join("out.zip");
        export(&s, "world", &z, |_, _| {}, || false).unwrap();
        let a = zip::ZipArchive::new(std::fs::File::open(&z).unwrap()).unwrap();
        let names: Vec<_> = a.file_names().collect();
        assert!(names.contains(&"world/level.dat") && !names.iter().any(|n| n.ends_with("session.lock")));
    }
}
