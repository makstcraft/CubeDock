//! Item pictures for the world map's inventory view (Phase 3F).
//!
//! Minecraft's textures belong to Mojang, so CubeDock never ships or downloads them. It reads
//! them, read-only, from the Minecraft Java game files already on this PC
//! (`%APPDATA%\.minecraft\versions\<v>\<v>.jar`), and caches the small pictures it needs in its
//! own cache folder. Nothing is sent anywhere. Without a game install, the UI shows initials.

use crate::error::{AppError, Result};
use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};

/// Game files with item textures, as (version folder name, jar path, modified time).
pub fn find_jars(versions: &Path) -> Vec<(String, PathBuf, u64)> {
    let Ok(rd) = std::fs::read_dir(versions) else { return vec![] };
    rd.flatten().filter_map(|e| {
        let v = e.file_name().to_string_lossy().to_string();
        if !e.file_type().ok()?.is_dir() { return None; }
        let jar = e.path().join(format!("{v}.jar"));
        let m = std::fs::metadata(&jar).ok()?;
        if !m.is_file() || m.len() < 1_000_000 { return None; }
        let t = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
        Some((v, jar, t))
    }).collect()
}

/// Release numbers of a folder name: "fabric-loader-0.16.9-1.21.1" → [1, 21, 1]; "26.3" → [26, 3].
fn game_version(name: &str) -> Option<Vec<u32>> {
    let last = name.rsplit('-').find(|p| p.contains('.') && p.chars().next().is_some_and(|c| c.is_ascii_digit()))?;
    let v: Vec<u32> = last.split('.').map(|p| p.parse().ok()).collect::<Option<_>>()?;
    (v.len() >= 2 && (v[0] == 1 || v[0] >= 20)).then_some(v)
}

/// Pick the game file closest to the server's version: exact match first, then the highest
/// release not newer than it, then the oldest newer one, then any.
pub fn pick_jar(jars: &[(String, PathBuf, u64)], server_version: &str) -> Option<(String, PathBuf)> {
    if let Some(j) = jars.iter().find(|j| j.0 == server_version) { return Some((j.0.clone(), j.1.clone())); }
    let want = game_version(server_version);
    type Jar = (String, PathBuf, u64);
    let mut known: Vec<(Vec<u32>, &Jar)> = jars.iter().filter_map(|j| game_version(&j.0).map(|v| (v, j))).collect();
    known.sort_by(|a, b| a.0.cmp(&b.0).then(a.1 .2.cmp(&b.1 .2)));
    let chosen = match &want {
        Some(w) => known.iter().rev().find(|(v, _)| v <= w).or_else(|| known.first()),
        None => known.last(),
    };
    chosen.map(|(_, j)| (j.0.clone(), j.1.clone()))
        .or_else(|| jars.iter().max_by_key(|j| j.2).map(|j| (j.0.clone(), j.1.clone())))
}

/// Texture paths to try for an item id (items first, then the block's faces).
fn candidates(name: &str) -> Vec<String> {
    let mut v = vec![format!("assets/minecraft/textures/item/{name}.png")];
    for suf in ["", "_front", "_side", "_top"] { v.push(format!("assets/minecraft/textures/block/{name}{suf}.png")); }
    v
}

/// Keep only the first square frame of an animated strip; output RGBA PNG.
fn first_frame(png_bytes: &[u8]) -> Option<Vec<u8>> {
    let mut d = png::Decoder::new(png_bytes);
    d.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut r = d.read_info().ok()?;
    let mut buf = vec![0; r.output_buffer_size()];
    let info = r.next_frame(&mut buf).ok()?;
    let (w, h) = (info.width as usize, info.height as usize);
    if w == 0 || w > 512 || h > 8192 { return None; }
    let ch = match info.color_type { png::ColorType::Rgba => 4, png::ColorType::Rgb => 3, png::ColorType::GrayscaleAlpha => 2, png::ColorType::Grayscale => 1, _ => return None };
    let side = w.min(h);
    let mut out = Vec::with_capacity(side * side * 4);
    for y in 0..side {
        for x in 0..side {
            let p = &buf[(y * w + x) * ch..(y * w + x) * ch + ch];
            out.extend_from_slice(&match ch { 4 => [p[0], p[1], p[2], p[3]], 3 => [p[0], p[1], p[2], 255], 2 => [p[0], p[0], p[0], p[1]], _ => [p[0], p[0], p[0], 255] });
        }
    }
    let mut png_out = Vec::new();
    {
        let mut e = png::Encoder::new(&mut png_out, side as u32, side as u32);
        e.set_color(png::ColorType::Rgba);
        e.set_depth(png::BitDepth::Eight);
        e.write_header().ok()?.write_image_data(&out).ok()?;
    }
    Some(png_out)
}

fn short_name(id: &str) -> Option<&str> {
    let n = id.strip_prefix("minecraft:")?;
    (!n.is_empty() && n.len() <= 64 && n.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')).then_some(n)
}

/// Pictures for item ids, from the jar, cached under `cache_dir`. None for unknown/modded items.
pub fn icons(jar: &Path, cache_dir: &Path, ids: &[String]) -> Result<HashMap<String, Option<Vec<u8>>>> {
    let mut out = HashMap::new();
    let mut zip: Option<zip::ZipArchive<std::fs::File>> = None;
    for id in ids.iter().take(128) {
        let Some(n) = short_name(id) else { out.insert(id.clone(), None); continue };
        let hit = cache_dir.join(format!("{n}.png"));
        let miss = cache_dir.join(format!("{n}.none"));
        if let Ok(b) = std::fs::read(&hit) { out.insert(id.clone(), Some(b)); continue; }
        if miss.exists() { out.insert(id.clone(), None); continue; }
        if zip.is_none() {
            let f = std::fs::File::open(jar)?;
            zip = Some(zip::ZipArchive::new(f).map_err(|e| AppError::Other(format!("Couldn’t open the Minecraft game file: {e}")))?);
        }
        let z = zip.as_mut().unwrap();
        let mut found = None;
        for c in candidates(n) {
            let Ok(mut e) = z.by_name(&c) else { continue };
            if e.size() > 2_000_000 { continue; }
            let mut b = Vec::new();
            if e.read_to_end(&mut b).is_ok() { found = first_frame(&b); }
            if found.is_some() { break; }
        }
        std::fs::create_dir_all(cache_dir)?;
        match &found {
            Some(b) => crate::fsx::atomic_write(&hit, b)?,
            None => crate::fsx::atomic_write(&miss, b"")?,
        }
        out.insert(id.clone(), found);
    }
    Ok(out)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemIcons {
    /// Which game version's files the pictures came from, or None when no game install was found.
    pub source: Option<String>,
    /// Item id → PNG (base64), or null when there's no picture for it.
    pub icons: HashMap<String, Option<String>>,
}

#[tauri::command]
pub async fn map_item_icons(st: crate::commands4::St<'_>, id: String, items: Vec<String>) -> Result<ItemIcons> {
    use base64::Engine;
    let (_, inst) = st.instance(&id)?;
    let cache_root = st.paths.cache().join("item-icons");
    tokio::task::spawn_blocking(move || {
        let Some(versions) = dirs::config_dir().map(|d| d.join(".minecraft").join("versions")) else { return Ok(ItemIcons { source: None, icons: HashMap::new() }) };
        let jars = find_jars(&versions);
        let Some((ver, jar)) = pick_jar(&jars, &inst.mc_version) else { return Ok(ItemIcons { source: None, icons: HashMap::new() }) };
        let safe: String = ver.chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' }).collect();
        let got = icons(&jar, &cache_root.join(safe), &items)?;
        let icons = got.into_iter().map(|(k, v)| (k, v.map(|b| base64::engine::general_purpose::STANDARD.encode(b)))).collect();
        Ok(ItemIcons { source: Some(ver), icons })
    }).await.map_err(|e| AppError::Other(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn j(v: &str, t: u64) -> (String, PathBuf, u64) { (v.into(), PathBuf::from(format!("{v}.jar")), t) }

    #[test]
    fn picks_the_closest_game_file() {
        let jars = vec![j("1.20.1", 1), j("fabric-loader-0.18.4-1.21.11", 5), j("26.1-snapshot-6", 9), j("vivecraft-1.19.2-jrbudda-VR-2-b8", 2)];
        assert_eq!(pick_jar(&jars, "1.20.1").unwrap().0, "1.20.1");
        assert_eq!(pick_jar(&jars, "1.21.4").unwrap().0, "1.20.1");
        // A 26.1 snapshot is the closest not newer than 26.3.
        assert_eq!(pick_jar(&jars, "26.3").unwrap().0, "26.1-snapshot-6");
        assert_eq!(pick_jar(&jars, "1.21.11").unwrap().0, "fabric-loader-0.18.4-1.21.11");
        // Nothing that old: the oldest newer one.
        assert_eq!(pick_jar(&jars, "1.8").unwrap().0, "vivecraft-1.19.2-jrbudda-VR-2-b8");
        assert!(pick_jar(&[], "26.3").is_none());
        assert_eq!(game_version("26.1-snapshot-6"), Some(vec![26, 1]));
    }

    #[test]
    fn item_names_are_checked() {
        assert_eq!(short_name("minecraft:diamond_sword"), Some("diamond_sword"));
        assert_eq!(short_name("create:brass"), None);
        assert_eq!(short_name("minecraft:../x"), None);
    }

    #[test]
    fn first_frame_crops_strips() {
        let mut src = Vec::new();
        {
            let mut e = png::Encoder::new(&mut src, 2, 4);
            e.set_color(png::ColorType::Rgba);
            e.set_depth(png::BitDepth::Eight);
            e.write_header().unwrap().write_image_data(&[200u8; 2 * 4 * 4]).unwrap();
        }
        let out = first_frame(&src).unwrap();
        let r = png::Decoder::new(&out[..]).read_info().unwrap();
        assert_eq!((r.info().width, r.info().height), (2, 2));
    }

    /// Reads real pictures from this PC's Minecraft install, if there is one. Read-only.
    #[test]
    fn reads_icons_from_local_minecraft_if_present() {
        let Some(v) = dirs::config_dir().map(|d| d.join(".minecraft").join("versions")) else { return };
        let Some((ver, jar)) = pick_jar(&find_jars(&v), "26.3") else { eprintln!("no Minecraft install"); return };
        let before = std::fs::metadata(&jar).unwrap().modified().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let ids: Vec<String> = ["minecraft:diamond_sword", "minecraft:cobblestone", "minecraft:torch", "minecraft:shield", "minecraft:no_such_thing", "mod:x"].iter().map(|s| s.to_string()).collect();
        let got = icons(&jar, tmp.path(), &ids).unwrap();
        eprintln!("from {ver}: {:?}", got.iter().map(|(k, v)| (k, v.as_ref().map(|b| b.len()))).collect::<Vec<_>>());
        assert!(got["minecraft:diamond_sword"].is_some() && got["minecraft:cobblestone"].is_some());
        assert!(got["minecraft:no_such_thing"].is_none() && got["mod:x"].is_none());
        let again = icons(&jar, tmp.path(), &ids).unwrap();
        assert_eq!(again["minecraft:diamond_sword"], got["minecraft:diamond_sword"]);
        assert_eq!(std::fs::metadata(&jar).unwrap().modified().unwrap(), before);
    }
}
