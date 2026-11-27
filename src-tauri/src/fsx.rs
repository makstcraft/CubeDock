//! File-system safety helpers: atomic writes, "stay inside this folder" path
//! resolution, and zip extraction that refuses traversal and links.
use crate::error::{AppError, Result};
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

/// Write `data` to `path` atomically: write a temp file beside it, flush to disk, rename.
pub fn atomic_write(path: &Path, data: &[u8]) -> Result<()> {
    let dir = path.parent().ok_or_else(|| AppError::Invalid("Path has no folder".into()))?;
    fs::create_dir_all(dir)?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let tmp = dir.join(format!(".{name}.{}.tmp", uuid::Uuid::new_v4().simple()));
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    // std::fs::rename replaces the destination on Windows (MoveFileEx with REPLACE_EXISTING).
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(())
}

pub fn atomic_write_json<T: serde::Serialize>(path: &Path, v: &T) -> Result<()> {
    let s = serde_json::to_vec_pretty(v)?;
    atomic_write(path, &s)
}

const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Check a relative path supplied by the UI or an archive, lexically. Rejects absolute paths,
/// drive prefixes, `..`, alternate data streams, reserved device names and empty parts.
pub fn check_relative(rel: &str) -> Result<PathBuf> {
    let bad = || AppError::Invalid(format!("Unsafe path: {rel}"));
    if rel.is_empty() || rel.len() > 400 || rel.contains('\0') || rel.contains(':') {
        return Err(bad());
    }
    if rel.starts_with('/') || rel.starts_with('\\') {
        return Err(bad());
    }
    let norm = rel.replace('\\', "/");
    let mut out = PathBuf::new();
    for part in norm.split('/') {
        match part {
            "" | "." => continue,
            ".." => return Err(bad()),
            s => {
                let stem = s.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
                if RESERVED.contains(&stem.as_str()) || s.ends_with(' ') || s.ends_with('.') {
                    return Err(bad());
                }
                out.push(s);
            }
        }
    }
    if out.as_os_str().is_empty() {
        return Err(bad());
    }
    // Belt and braces: the platform parser must agree it is a plain relative path.
    if out.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(bad());
    }
    Ok(out)
}

/// Join `rel` to `root` and make sure the result (after resolving links that exist) is still
/// inside `root`. Works for paths that don't exist yet by checking the deepest existing parent.
pub fn resolve_inside(root: &Path, rel: &str) -> Result<PathBuf> {
    let rel = check_relative(rel)?;
    let root_c = dunce_canon(root)?;
    let joined = root_c.join(&rel);
    let mut probe = joined.clone();
    while !probe.exists() {
        if !probe.pop() {
            break;
        }
    }
    let probe_c = dunce_canon(&probe)?;
    if !probe_c.starts_with(&root_c) {
        return Err(AppError::Invalid("That path points outside the server folder.".into()));
    }
    Ok(joined)
}

/// Canonicalise without the `\\?\` prefix so comparisons and display stay simple.
pub fn dunce_canon(p: &Path) -> Result<PathBuf> {
    let c = fs::canonicalize(p)?;
    let s = c.to_string_lossy();
    Ok(match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => c,
    })
}

/// Extract a zip into `dest`. Every entry name is checked; symlink entries are refused.
/// Calls `progress(done, total)` per entry and stops when `cancel()` is true.
pub fn safe_unzip(
    zip_path: &Path,
    dest: &Path,
    mut progress: impl FnMut(usize, usize),
    cancel: impl Fn() -> bool,
) -> Result<()> {
    let f = fs::File::open(zip_path)?;
    let mut z = zip::ZipArchive::new(f).map_err(|e| AppError::Other(format!("Bad archive: {e}")))?;
    fs::create_dir_all(dest)?;
    let total = z.len();
    for i in 0..total {
        if cancel() {
            return Err(AppError::Cancelled);
        }
        let mut entry = z.by_index(i).map_err(|e| AppError::Other(format!("Bad archive: {e}")))?;
        if entry.is_symlink() {
            return Err(AppError::Invalid(format!("Archive contains a link ({}), refused.", entry.name())));
        }
        let name = entry.name().replace('\\', "/");
        let rel = check_relative(name.trim_end_matches('/'))?;
        let out = dest.join(rel);
        if entry.is_dir() {
            fs::create_dir_all(&out)?;
        } else {
            if let Some(p) = out.parent() {
                fs::create_dir_all(p)?;
            }
            let mut w = fs::File::create(&out)?;
            std::io::copy(&mut entry, &mut w)?;
        }
        progress(i + 1, total);
    }
    Ok(())
}

/// Rename, retrying on "access denied" / "in use" (Windows antivirus and indexers briefly
/// lock new files). Gives up after `max`.
pub async fn rename_retry(from: &Path, to: &Path, max: std::time::Duration) -> Result<()> {
    let start = std::time::Instant::now();
    let mut wait = std::time::Duration::from_millis(200);
    loop {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if matches!(e.raw_os_error(), Some(5) | Some(32)) && start.elapsed() < max => {
                tokio::time::sleep(wait).await;
                wait = (wait * 2).min(std::time::Duration::from_secs(3));
            }
            Err(e) => return Err(AppError::Io(format!(
                "{e}. Another program (often antivirus) is using the new files. Try again in a minute."
            ))),
        }
    }
}

/// Folder-safe slug from a display name: lowercase ASCII, digits and dashes.
pub fn slug(name: &str) -> String {
    let mut s = String::new();
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() {
            s.push(ch.to_ascii_lowercase());
        } else if !s.ends_with('-') {
            s.push('-');
        }
    }
    let s = s.trim_matches('-').to_string();
    let s = if s.is_empty() { "server".to_string() } else { s };
    let s: String = s.chars().take(40).collect::<String>().trim_end_matches('-').to_string();
    if RESERVED.contains(&s.to_ascii_uppercase().as_str()) { format!("{s}-server") } else { s }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal_and_absolute() {
        for bad in ["../x", "a/../../x", "C:\\Windows", "/etc/passwd", "\\\\server\\share", "a:stream", "CON", "aux.txt", "x/nul", "", "a/b. ", "dir."] {
            assert!(check_relative(bad).is_err(), "should reject {bad:?}");
        }
        for ok in ["world/level.dat", "./server.properties", "logs\\latest.log", "a/b/c.txt"] {
            assert!(check_relative(ok).is_ok(), "should accept {ok:?}");
        }
    }

    #[test]
    fn resolve_inside_blocks_escape() {
        let d = tempfile::tempdir().unwrap();
        fs::create_dir_all(d.path().join("srv/world")).unwrap();
        let root = d.path().join("srv");
        assert!(resolve_inside(&root, "world/new.txt").is_ok());
        assert!(resolve_inside(&root, "../outside.txt").is_err());
    }

    #[test]
    fn atomic_write_replaces() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.json");
        atomic_write(&p, b"one").unwrap();
        atomic_write(&p, b"two").unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"two");
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 1, "no temp files left");
    }

    #[test]
    fn unzip_refuses_zip_slip() {
        let d = tempfile::tempdir().unwrap();
        let zp = d.path().join("evil.zip");
        {
            let f = fs::File::create(&zp).unwrap();
            let mut w = zip::ZipWriter::new(f);
            let o: zip::write::SimpleFileOptions = Default::default();
            w.start_file("ok.txt", o).unwrap();
            w.write_all(b"hi").unwrap();
            w.start_file("../../evil.txt", o).unwrap();
            w.write_all(b"bad").unwrap();
            w.finish().unwrap();
        }
        let out = d.path().join("out");
        assert!(safe_unzip(&zp, &out, |_, _| {}, || false).is_err());
        assert!(!d.path().join("evil.txt").exists());
    }

    #[test]
    fn unzip_ok() {
        let d = tempfile::tempdir().unwrap();
        let zp = d.path().join("good.zip");
        {
            let f = fs::File::create(&zp).unwrap();
            let mut w = zip::ZipWriter::new(f);
            let o: zip::write::SimpleFileOptions = Default::default();
            w.add_directory("jre/bin/", o).unwrap();
            w.start_file("jre/bin/java.exe", o).unwrap();
            w.write_all(b"x").unwrap();
            w.finish().unwrap();
        }
        safe_unzip(&zp, &d.path().join("o"), |_, _| {}, || false).unwrap();
        assert!(d.path().join("o/jre/bin/java.exe").exists());
    }

    #[test]
    fn slugs() {
        assert_eq!(slug("My Survival World!"), "my-survival-world");
        assert_eq!(slug("***"), "server");
        assert_eq!(slug("con"), "con-server");
    }
}
