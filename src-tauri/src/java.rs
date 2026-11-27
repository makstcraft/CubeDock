//! Private Java runtimes from Eclipse Adoptium (Temurin), shared by all servers.
//! The system Java is never used or changed.
use crate::error::{AppError, Result};
use crate::fsx::{atomic_write_json, safe_unzip};
use crate::http::{Hash, Http};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Runtime {
    pub id: String,
    pub vendor: String,
    pub major: u32,
    pub release: String,
    /// java.exe, absolute.
    pub java: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Package {
    pub release: String,
    pub link: String,
    pub sha256: String,
    pub size: Option<u64>,
    pub image: String,
}

pub fn adoptium_url(major: u32, image: &str) -> String {
    format!("https://api.adoptium.net/v3/assets/latest/{major}/hotspot?architecture=x64&image_type={image}&os=windows&vendor=eclipse")
}

/// Pick the .zip package (not the .msi installer) from an Adoptium `assets/latest` answer.
pub fn parse_adoptium(v: &Value, image: &str) -> Option<Package> {
    v.as_array()?.iter().find_map(|a| {
        let p = a.pointer("/binary/package")?;
        let link = p.get("link")?.as_str()?;
        if !link.ends_with(".zip") {
            return None;
        }
        Some(Package {
            release: a.get("release_name")?.as_str()?.to_string(),
            link: link.into(),
            sha256: p.get("checksum")?.as_str()?.into(),
            size: p.get("size").and_then(Value::as_u64),
            image: image.into(),
        })
    })
}

pub fn installed(runtimes_dir: &Path) -> Vec<Runtime> {
    let Ok(rd) = std::fs::read_dir(runtimes_dir) else { return vec![] };
    let mut v: Vec<Runtime> = rd
        .flatten()
        .filter_map(|e| std::fs::read(e.path().join("runtime.json")).ok())
        .filter_map(|b| serde_json::from_slice::<Runtime>(&b).ok())
        .filter(|r| Path::new(&r.java).is_file())
        .collect();
    v.sort_by(|a, b| b.major.cmp(&a.major).then(b.release.cmp(&a.release)));
    v
}

pub fn find_installed(runtimes_dir: &Path, major: u32) -> Option<Runtime> {
    installed(runtimes_dir).into_iter().find(|r| r.major == major)
}

fn find_java_exe(dir: &Path) -> Option<PathBuf> {
    let direct = dir.join("bin").join("java.exe");
    if direct.is_file() {
        return Some(direct);
    }
    std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path().join("bin").join("java.exe")).find(|p| p.is_file())
}

pub enum JavaProgress {
    Download(u64, Option<u64>),
    Extract(usize, usize),
}

/// Make sure a runtime for `major` exists; download and unpack it if not.
pub async fn ensure(
    http: &Http,
    runtimes_dir: &Path,
    major: u32,
    cancel: &CancellationToken,
    progress: impl FnMut(JavaProgress) + Send,
) -> Result<Runtime> {
    ensure_image(http, runtimes_dir, major, false, cancel, progress).await
}

/// A full JDK (compiler included), needed by BuildTools and for building the companion plugin.
pub fn find_installed_jdk(runtimes_dir: &Path, major: u32) -> Option<Runtime> {
    installed(runtimes_dir).into_iter().find(|r| r.major == major && r.id.ends_with("-jdk"))
}

/// Like `ensure`, but `jdk` asks for a full JDK instead of a JRE.
pub async fn ensure_image(
    http: &Http,
    runtimes_dir: &Path,
    major: u32,
    jdk: bool,
    cancel: &CancellationToken,
    mut progress: impl FnMut(JavaProgress) + Send,
) -> Result<Runtime> {
    let have = if jdk { find_installed_jdk(runtimes_dir, major) } else { find_installed(runtimes_dir, major) };
    if let Some(r) = have {
        return Ok(r);
    }
    // Prefer a JRE (smaller); some older majors only ship a JDK on Windows.
    let images: &[&str] = if jdk { &["jdk"] } else { &["jre", "jdk"] };
    let mut pkg = None;
    for &image in images {
        if let Ok(v) = crate::http::or_cancel(cancel, http.get_json(&adoptium_url(major, image), Duration::from_secs(6 * 3600))).await {
            if let Some(p) = parse_adoptium(&v, image) {
                pkg = Some(p);
                break;
            }
        }
    }
    let pkg = pkg.ok_or_else(|| AppError::NotFound(format!(
        "Eclipse Adoptium has no Java {major} for Windows x64. This Minecraft version can't be set up automatically."
    )))?;
    let id = format!("temurin-{}-{}", pkg.release.replace('+', "_"), pkg.image);
    let zip_path = http_cache_path(runtimes_dir, &id);
    if !crate::http::file_matches(&zip_path, Hash::Sha256(&pkg.sha256)) {
        http.download(&pkg.link, &zip_path, Hash::Sha256(&pkg.sha256), cancel, |d, t| progress(JavaProgress::Download(d, t))).await?;
    }
    let final_dir = runtimes_dir.join(&id);
    let staging = runtimes_dir.join(format!(".{id}.staging"));
    let _ = std::fs::remove_dir_all(&staging);
    let zp = zip_path.clone();
    let st = staging.clone();
    let c2 = cancel.clone();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let task = tokio::task::spawn_blocking(move || safe_unzip(&zp, &st, |a, b| { let _ = tx.send((a, b)); }, || c2.is_cancelled()));
    while let Some((a, b)) = rx.recv().await {
        progress(JavaProgress::Extract(a, b));
    }
    let res = task.await.map_err(|e| AppError::Other(e.to_string()))?;
    if cancel.is_cancelled() && res.is_ok() { let _ = std::fs::remove_dir_all(&staging); return Err(AppError::Cancelled); }
    if let Err(e) = res {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(e);
    }
    let _ = std::fs::remove_dir_all(&final_dir);
    // Antivirus scanners often hold freshly written .exe/.dll files for a few seconds.
    if let Err(e) = crate::fsx::rename_retry(&staging, &final_dir, Duration::from_secs(30)).await {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(e);
    }
    let java = find_java_exe(&final_dir).ok_or_else(|| AppError::Other("The Java package had no java.exe.".into()))?;
    let rt = Runtime { id: id.clone(), vendor: "Eclipse Adoptium (Temurin)".into(), major, release: pkg.release, java: java.to_string_lossy().into() };
    atomic_write_json(&final_dir.join("runtime.json"), &rt)?;
    let _ = std::fs::remove_file(&zip_path);
    Ok(rt)
}

fn http_cache_path(runtimes_dir: &Path, id: &str) -> PathBuf {
    runtimes_dir.join(".downloads").join(format!("{id}.zip"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn picks_zip_package() {
        let v = json!([{"release_name":"jdk-21.0.13.1+2","binary":{
            "installer":{"link":"https://x/a.msi","checksum":"aa"},
            "package":{"link":"https://x/OpenJDK21U-jre_x64_windows_hotspot_21.0.13.1_2.zip","checksum":"e15e","size":5}}}]);
        let p = parse_adoptium(&v, "jre").unwrap();
        assert_eq!(p.sha256, "e15e");
        assert!(p.link.ends_with(".zip"));
        assert!(parse_adoptium(&json!([]), "jre").is_none());
    }

    #[test]
    fn lists_installed() {
        let d = tempfile::tempdir().unwrap();
        let rd = d.path().join("temurin-x");
        std::fs::create_dir_all(rd.join("jdk/bin")).unwrap();
        std::fs::write(rd.join("jdk/bin/java.exe"), b"").unwrap();
        let rt = Runtime { id: "temurin-x".into(), vendor: "t".into(), major: 21, release: "r".into(), java: rd.join("jdk/bin/java.exe").to_string_lossy().into() };
        atomic_write_json(&rd.join("runtime.json"), &rt).unwrap();
        assert_eq!(find_installed(d.path(), 21), Some(rt));
        assert_eq!(find_installed(d.path(), 17), None);
    }
}

#[cfg(test)]
mod repro {
    /// Manual check against a real downloaded JRE zip: SI_REPRO_ZIP=<path> cargo test repro -- --ignored
    #[tokio::test]
    #[ignore]
    async fn unzip_then_rename() {
        let zip = std::env::var("SI_REPRO_ZIP").unwrap();
        let d = tempfile::tempdir().unwrap();
        let st = d.path().join(".staging");
        crate::fsx::safe_unzip(std::path::Path::new(&zip), &st, |_, _| {}, || false).unwrap();
        let r = std::fs::rename(&st, d.path().join("final"));
        println!("immediate rename: {r:?}");
        if r.is_err() {
            let r2 = crate::fsx::rename_retry(&st, &d.path().join("final"), std::time::Duration::from_secs(30)).await;
            println!("retry rename: {r2:?}");
        }
    }
}
