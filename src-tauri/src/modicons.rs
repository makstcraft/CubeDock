//! Icons for plugins and mods: Modrinth's official project icon, or the icon a mod ships inside
//! its own JAR. Icons are untrusted: only PNG, JPEG, GIF or WebP by their first bytes, at most
//! 512 KB, never SVG. They are cached on disk for offline use and handed to the UI as data URLs.

use crate::error::{AppError, Result};
use crate::http::Http;
use base64::Engine;
use sha2::Digest;
use std::io::Read;
use std::path::{Path, PathBuf};

pub const MAX_ICON: usize = 512 * 1024;
const CDN: &str = "https://cdn.modrinth.com/";

/// MIME type from the first bytes, or None (SVG, HTML and everything else are refused).
pub fn sniff(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) { Some("image/png") }
    else if b.starts_with(&[0xff, 0xd8, 0xff]) { Some("image/jpeg") }
    else if b.starts_with(b"GIF8") { Some("image/gif") }
    else if b.len() > 12 && b.starts_with(b"RIFF") && &b[8..12] == b"WEBP" { Some("image/webp") }
    else { None }
}

/// PNG sizes are checked too: a tiny file can claim a huge canvas.
fn png_ok(b: &[u8]) -> bool {
    let d = png::Decoder::new(std::io::Cursor::new(b));
    d.read_info().map(|r| { let i = r.info(); i.width <= 2048 && i.height <= 2048 && i.width > 0 && i.height > 0 }).unwrap_or(false)
}

pub fn data_url(b: &[u8]) -> Option<String> {
    if b.is_empty() || b.len() > MAX_ICON { return None; }
    let mime = sniff(b)?;
    if mime == "image/png" && !png_ok(b) { return None; }
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(b)))
}

fn cache_file(cache: &Path, key: &str) -> PathBuf {
    cache.join("icons").join(format!("{}.bin", hex::encode(sha2::Sha256::digest(key.as_bytes()))))
}

/// Modrinth icon from its CDN, cached forever (icons change URL when they change).
pub async fn modrinth_icon(http: &Http, cache: &Path, url: &str) -> Result<Option<String>> {
    if !url.starts_with(CDN) || url.len() > 400 { return Err(AppError::Invalid("Icons are only loaded from Modrinth's CDN.".into())); }
    let f = cache_file(cache, url);
    if let Ok(b) = std::fs::read(&f) { return Ok(data_url(&b)); }
    let b = http.get_bytes(url, MAX_ICON).await?;
    let ok = data_url(&b);
    // Cache good icons only; a bad one is fetched again next time.
    if ok.is_some() { let _ = crate::fsx::atomic_write(&f, &b); }
    Ok(ok)
}

/// Path of the icon a mod declares in its own metadata (Fabric, Quilt, Forge, NeoForge).
/// Bukkit/Paper plugins have no icon field.
pub fn declared_icon(z: &mut zip::ZipArchive<std::fs::File>) -> Option<String> {
    let read = |z: &mut zip::ZipArchive<std::fs::File>, n: &str| -> Option<String> {
        let mut s = String::new();
        z.by_name(n).ok()?.take(256 * 1024).read_to_string(&mut s).ok()?;
        Some(s)
    };
    let pick = |v: &serde_json::Value| -> Option<String> {
        match v {
            serde_json::Value::String(s) => Some(s.clone()),
            // Sizes map like {"16": "a.png", "128": "b.png"}: take the largest up to 256.
            serde_json::Value::Object(m) => m.iter().filter_map(|(k, v)| Some((k.parse::<u32>().ok()?, v.as_str()?.to_string())))
                .filter(|(k, _)| *k <= 256).max_by_key(|(k, _)| *k).map(|(_, v)| v),
            _ => None,
        }
    };
    if let Some(t) = read(z, "fabric.mod.json") {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&t) { if let Some(p) = v.get("icon").and_then(pick) { return Some(p); } }
    }
    if let Some(t) = read(z, "quilt.mod.json") {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&t) { if let Some(p) = v.pointer("/quilt_loader/metadata/icon").and_then(pick) { return Some(p); } }
    }
    for n in ["META-INF/neoforge.mods.toml", "META-INF/mods.toml"] {
        if let Some(t) = read(z, n) {
            if let Ok(v) = t.parse::<toml::Table>() {
                if let Some(p) = v.get("logoFile").and_then(|x| x.as_str())
                    .or_else(|| v.get("mods").and_then(|m| m.as_array()).and_then(|a| a.first()).and_then(|m| m.get("logoFile")).and_then(|x| x.as_str())) {
                    return Some(p.to_string());
                }
            }
        }
    }
    None
}

/// Icon shipped inside a JAR, if it declares one and it is a safe image.
pub fn jar_icon(jar: &Path) -> Option<String> {
    let mut z = zip::ZipArchive::new(std::fs::File::open(jar).ok()?).ok()?;
    let p = declared_icon(&mut z)?;
    let p = p.trim_start_matches('/').to_string();
    crate::fsx::check_relative(&p).ok()?;
    let mut e = z.by_name(&p).ok()?;
    if e.size() as usize > MAX_ICON { return None; }
    let mut b = Vec::new();
    e.by_ref().take(MAX_ICON as u64 + 1).read_to_end(&mut b).ok()?;
    data_url(&b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn png(w: u32, h: u32) -> Vec<u8> {
        let mut out = vec![];
        { let mut e = png::Encoder::new(&mut out, w, h); e.set_color(png::ColorType::Rgba); let mut wr = e.write_header().unwrap(); wr.write_image_data(&vec![0u8; (w * h * 4) as usize]).unwrap(); }
        out
    }

    #[test]
    fn refuses_unsafe_images() {
        assert!(data_url(b"<svg xmlns='http://www.w3.org/2000/svg'/>").is_none());
        assert!(data_url(b"<html>").is_none());
        assert!(data_url(&png(16, 16)).unwrap().starts_with("data:image/png;base64,"));
        assert!(data_url(&vec![0u8; MAX_ICON + 1]).is_none());
        // Claims PNG but is garbage after the signature.
        assert!(data_url(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).is_none());
    }

    fn jar(files: &[(&str, &[u8])]) -> tempfile::NamedTempFile {
        let f = tempfile::NamedTempFile::new().unwrap();
        let mut z = zip::ZipWriter::new(std::fs::File::create(f.path()).unwrap());
        for (n, b) in files { z.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap(); z.write_all(b).unwrap(); }
        z.finish().unwrap();
        f
    }

    #[test]
    fn reads_declared_jar_icons() {
        let p = png(32, 32);
        let fab = jar(&[("fabric.mod.json", br#"{"icon":{"16":"assets/x/s.png","128":"assets/x/icon.png"}}"#), ("assets/x/icon.png", &p)]);
        assert!(jar_icon(fab.path()).is_some());
        let forge = jar(&[("META-INF/mods.toml", b"[[mods]]\nmodId=\"x\"\nlogoFile=\"logo.png\"\n"), ("logo.png", &p)]);
        assert!(jar_icon(forge.path()).is_some());
        let evil = jar(&[("fabric.mod.json", br#"{"icon":"../../etc/x.png"}"#)]);
        assert!(jar_icon(evil.path()).is_none());
        let plugin = jar(&[("plugin.yml", b"name: X\n"), ("icon.png", &p)]);
        assert!(jar_icon(plugin.path()).is_none(), "never guessed from file names");
    }
}
