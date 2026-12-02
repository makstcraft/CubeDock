//! Backups: zip of the server folder (world, configs, plugins), without the server jar and
//! re-downloadable folders. Kept beside the servers folder in `backups/<server folder>/`.
use crate::error::{AppError, Result};
use crate::fsx::{atomic_write_json, check_relative};
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupSettings {
    pub scheduled: bool,
    pub every_hours: u32,
    pub keep: u32,
    pub before_update: bool,
    pub before_mods: bool,
    pub before_config: bool,
    /// Unix seconds of the last scheduled backup.
    #[serde(default)]
    pub last_scheduled: Option<i64>,
    /// How many automatic pre-change backups (before mod changes, config edits, updates, restores) to keep.
    #[serde(default = "default_keep_auto")]
    pub keep_auto: u32,
    /// The owner reviewed and approved the first cleanup of automatic backups. Until then
    /// nothing automatic is removed; the Backups tab shows what would go.
    #[serde(default)]
    pub auto_cleanup_ok: bool,
}
fn default_keep_auto() -> u32 { 5 }
impl Default for BackupSettings {
    fn default() -> Self { Self { scheduled: true, every_hours: 6, keep: 10, before_update: true, before_mods: true, before_config: true, last_scheduled: None, keep_auto: 5, auto_cleanup_ok: false } }
}

pub const AUTO_REASONS: &[&str] = &["Before update", "Before mod change", "Before config edit", "Before restore", "Before world change", "Before pre-generation", "Before optimisation"];

/// A backup is "good" when its zip opens and lists at least one file.
pub fn is_good(bdir: &Path, b: &Backup) -> bool {
    check_relative(&b.file).is_ok()
        && std::fs::File::open(bdir.join(&b.file)).ok().and_then(|f| zip::ZipArchive::new(f).ok()).is_some_and(|z| !z.is_empty())
}

/// Which backups a cleanup would remove: scheduled ones beyond `keep`, automatic pre-change
/// ones beyond `keep_auto` (only when `include_auto`). Manual backups are never chosen, and the
/// newest good backup of the server is always kept. `list` is newest first.
pub fn prune_plan(list: &[Backup], keep: u32, keep_auto: u32, include_auto: bool, good: impl Fn(&Backup) -> bool) -> Vec<Backup> {
    let newest_good = list.iter().find(|b| good(b)).map(|b| b.id.clone());
    let pick = |reasons: &[&str], keep: u32| -> Vec<Backup> {
        list.iter().filter(|b| reasons.contains(&b.reason.as_str())).skip(keep as usize).cloned().collect()
    };
    let mut out = pick(&["Scheduled"], keep);
    if include_auto { out.extend(pick(AUTO_REASONS, keep_auto)); }
    out.retain(|b| Some(&b.id) != newest_good.as_ref());
    out.sort_by_key(|b| b.created);
    out
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub id: String,
    pub file: String,
    /// Unix seconds.
    pub created: i64,
    pub reason: String,
    pub note: Option<String>,
    pub size: u64,
}

pub const REASONS: &[&str] = &["Manual", "Scheduled", "Before update", "Before mod change", "Before config edit", "Before restore", "Before world change", "Before pre-generation", "Before optimisation"];

/// Folders and files not worth backing up (downloaded again or rebuilt).
pub fn excluded(rel: &str) -> bool {
    let r = rel.replace('\\', "/").to_ascii_lowercase();
    let top = r.split('/').next().unwrap_or("");
    matches!(top, "server.jar" | "libraries" | "versions" | "cache" | "logs" | ".si" | "crash-reports" | "debug")
        || r.ends_with(".part") || r.ends_with(".tmp") || r.ends_with("session.lock")
}

pub fn dir_for(server_dir: &Path) -> PathBuf {
    let name = server_dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "server".into());
    server_dir.parent().unwrap_or(server_dir).join("backups").join(name)
}

fn index_path(bdir: &Path) -> PathBuf { bdir.join("index.json") }

pub fn list(bdir: &Path) -> Vec<Backup> {
    let mut v: Vec<Backup> = std::fs::read(index_path(bdir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    v.retain(|b| bdir.join(&b.file).is_file());
    v.sort_by_key(|b| std::cmp::Reverse(b.created));
    v
}

fn save_list(bdir: &Path, v: &[Backup]) -> Result<()> { atomic_write_json(&index_path(bdir), &v) }

/// Export file LuckPerms writes for us (inside plugins/LuckPerms) before a backup of a running server.
pub const LP_EXPORT: &str = "cubedock-backup";

/// LuckPerms' H2 database files. While the server runs, H2 locks them so they can't be read;
/// a backup of a running server skips them and keeps an `lp export` file instead.
pub fn lp_h2_files(server_dir: &Path) -> Vec<String> {
    let Ok(rd) = std::fs::read_dir(server_dir.join("plugins").join("LuckPerms")) else { return vec![] };
    rd.filter_map(|e| e.ok()).filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| { let l = n.to_ascii_lowercase(); l.starts_with("luckperms-h2") && l.ends_with(".db") })
        .map(|n| format!("plugins/LuckPerms/{n}")).collect()
}

/// True when the backup holds a LuckPerms export but not its database (made while running).
pub fn has_lp_export_only(bdir: &Path, id: &str) -> bool {
    let Some(b) = list(bdir).into_iter().find(|b| b.id == id) else { return false };
    let Ok(z) = std::fs::File::open(bdir.join(&b.file)).map_err(|_| ()).and_then(|f| zip::ZipArchive::new(f).map_err(|_| ())) else { return false };
    let export = format!("plugins/LuckPerms/{LP_EXPORT}.json.gz");
    let mut has_export = false;
    for n in z.file_names() {
        if n.eq_ignore_ascii_case(&export) { has_export = true; }
        let l = n.to_ascii_lowercase();
        if l.starts_with("plugins/luckperms/luckperms-h2") && l.ends_with(".db") { return false; }
    }
    has_export
}

/// Zip `server_dir` into a new backup. `progress(bytes_done, bytes_total)`.
pub fn create(server_dir: &Path, bdir: &Path, reason: &str, note: Option<String>, progress: impl FnMut(u64, u64), cancel: impl Fn() -> bool) -> Result<Backup> {
    create_skipping(server_dir, bdir, reason, note, &[], progress, cancel)
}

/// Like `create`, leaving out the given relative paths (files locked by the running server).
pub fn create_skipping(server_dir: &Path, bdir: &Path, reason: &str, note: Option<String>, skip: &[String], mut progress: impl FnMut(u64, u64), cancel: impl Fn() -> bool) -> Result<Backup> {
    if !REASONS.contains(&reason) { return Err(AppError::Invalid("Unknown backup reason.".into())); }
    std::fs::create_dir_all(bdir)?;
    let files: Vec<(PathBuf, String, u64)> = walkdir::WalkDir::new(server_dir).follow_links(false).into_iter().filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| {
            let rel = e.path().strip_prefix(server_dir).ok()?.to_string_lossy().replace('\\', "/");
            if excluded(&rel) || skip.iter().any(|s| s.eq_ignore_ascii_case(&rel)) { return None; }
            Some((e.path().to_path_buf(), rel, e.metadata().map(|m| m.len()).unwrap_or(0)))
        }).collect();
    let total: u64 = files.iter().map(|f| f.2).sum();
    let now = time::OffsetDateTime::now_utc();
    let id = format!("{}-{}", now.unix_timestamp(), &uuid::Uuid::new_v4().simple().to_string()[..6]);
    let file = format!("{id}.zip");
    let part = bdir.join(format!("{file}.part"));
    let res: Result<()> = (|| {
        let mut z = zip::ZipWriter::new(std::fs::File::create(&part)?);
        let opt: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(true);
        let mut done = 0u64;
        for (abs, rel, size) in &files {
            if cancel() { return Err(AppError::Cancelled); }
            // Files can vanish while a server runs (temp files); skip those.
            let Ok(mut f) = std::fs::File::open(abs) else { continue };
            z.start_file(rel.as_str(), opt).map_err(|e| AppError::Other(e.to_string()))?;
            std::io::copy(&mut f, &mut z).map_err(|e| AppError::Other(format!("Couldn't read {rel}: {e}")))?;
            done += size;
            progress(done, total);
        }
        let mut f = z.finish().map_err(|e| AppError::Other(e.to_string()))?;
        f.flush()?;
        f.sync_all()?;
        Ok(())
    })();
    if let Err(e) = res { let _ = std::fs::remove_file(&part); return Err(e); }
    std::fs::rename(&part, bdir.join(&file))?;
    let size = std::fs::metadata(bdir.join(&file))?.len();
    let b = Backup { id, file, created: now.unix_timestamp(), reason: reason.into(), note, size };
    let mut l = list(bdir);
    l.insert(0, b.clone());
    save_list(bdir, &l)?;
    Ok(b)
}

pub fn delete(bdir: &Path, id: &str) -> Result<()> {
    let mut l = list(bdir);
    let b = l.iter().find(|b| b.id == id).cloned().ok_or_else(|| AppError::NotFound("That backup no longer exists.".into()))?;
    check_relative(&b.file)?;
    std::fs::remove_file(bdir.join(&b.file))?;
    l.retain(|x| x.id != id);
    save_list(bdir, &l)
}

/// Apply the retention settings. Automatic backups are included only after the owner approved
/// the first cleanup. Manual backups and the newest good backup always stay.
pub fn prune(bdir: &Path, s: &BackupSettings) -> Result<Vec<Backup>> {
    let mut plan = prune_plan(&list(bdir), s.keep, s.keep_auto, s.auto_cleanup_ok, |b| is_good(bdir, b));
    keep_rollback(bdir, &mut plan);
    for b in &plan { delete(bdir, &b.id)?; }
    Ok(plan)
}

/// The backup the latest update's rollback needs is never removed by retention.
pub fn keep_rollback(bdir: &Path, plan: &mut Vec<Backup>) {
    let server = bdir.parent().and_then(|p| p.parent()).zip(bdir.file_name()).map(|(p, n)| p.join(n));
    if let Some(r) = server.and_then(|s| crate::updater::load_rollback(&s)) { plan.retain(|b| b.id != r.backup_id); }
}

/// Bytes a new backup would read (the same files `create` zips).
pub fn estimate(server_dir: &Path) -> u64 {
    walkdir::WalkDir::new(server_dir).follow_links(false).into_iter().filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter(|e| e.path().strip_prefix(server_dir).map(|r| !excluded(&r.to_string_lossy())).unwrap_or(false))
        .map(|e| e.metadata().map(|m| m.len()).unwrap_or(0)).sum()
}

/// Put a backup back. The server must be stopped, and a "Before restore" backup made first
/// (the caller does both). Top-level items in the backup replace the current ones; world
/// folders that didn't exist at backup time are removed (that safety backup holds them).
pub fn restore(server_dir: &Path, bdir: &Path, id: &str, mut progress: impl FnMut(usize, usize)) -> Result<()> {
    let b = list(bdir).into_iter().find(|b| b.id == id).ok_or_else(|| AppError::NotFound("That backup no longer exists.".into()))?;
    let staging = server_dir.with_file_name(format!(".{}.restore", server_dir.file_name().unwrap().to_string_lossy()));
    let _ = std::fs::remove_dir_all(&staging);
    crate::fsx::safe_unzip(&bdir.join(&b.file), &staging, &mut progress, || false)?;
    // A backup of a running server holds LuckPerms' export, not its locked database. Keep the
    // current database so roles aren't wiped; `lp import cubedock-backup` brings back the backup's.
    if staging.join("plugins").is_dir() {
        for rel in lp_h2_files(server_dir) {
            let dst = staging.join(&rel);
            if !dst.exists() { std::fs::create_dir_all(dst.parent().unwrap())?; std::fs::copy(server_dir.join(&rel), &dst)?; }
        }
    }
    let tops: Vec<std::ffi::OsString> = std::fs::read_dir(&staging)?.flatten().map(|e| e.file_name()).collect();
    for e in std::fs::read_dir(server_dir)?.flatten() {
        let n = e.file_name();
        let is_world = e.path().join("level.dat").is_file();
        if is_world && !tops.contains(&n) { std::fs::remove_dir_all(e.path())?; }
    }
    for n in &tops {
        let dst = server_dir.join(n);
        if dst.is_dir() { std::fs::remove_dir_all(&dst)?; } else if dst.exists() { std::fs::remove_file(&dst)?; }
        std::fs::rename(staging.join(n), &dst)?;
    }
    let _ = std::fs::remove_dir_all(&staging);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b(id: &str, created: i64, reason: &str) -> Backup { Backup { id: id.into(), file: format!("{id}.zip"), created, reason: reason.into(), note: None, size: 1 } }

    #[test]
    fn plan_never_picks_manual_or_newest_good() {
        // Newest first.
        let l = vec![b("m9", 9, "Before mod change"), b("m8", 8, "Before mod change"), b("x7", 7, "Manual"), b("m6", 6, "Before mod change"), b("s5", 5, "Scheduled"), b("s4", 4, "Scheduled"), b("x1", 1, "Manual")];
        let ids = |v: Vec<Backup>| v.into_iter().map(|b| b.id).collect::<Vec<_>>();
        // Auto not approved yet: only scheduled beyond keep.
        assert_eq!(ids(prune_plan(&l, 1, 1, false, |_| true)), vec!["s4"]);
        // Approved: auto beyond keep_auto too, oldest first; manual never.
        assert_eq!(ids(prune_plan(&l, 1, 1, true, |_| true)), vec!["s4", "m6", "m8"]);
        // keep 0 still keeps the newest good backup.
        assert_eq!(ids(prune_plan(&l, 0, 0, true, |_| true)), vec!["s4", "s5", "m6", "m8"]);
        // If the newest is broken, the newest good one is protected instead.
        assert_eq!(ids(prune_plan(&l, 0, 0, true, |x| x.id != "m9")), vec!["s4", "s5", "m6", "m9"]);
    }

    fn server(d: &Path) -> PathBuf {
        let s = d.join("servers").join("w");
        std::fs::create_dir_all(s.join("world/region")).unwrap();
        std::fs::create_dir_all(s.join("libraries/x")).unwrap();
        std::fs::write(s.join("world/level.dat"), b"v1").unwrap();
        std::fs::write(s.join("world/region/r.0.0.mca"), vec![7u8; 5000]).unwrap();
        std::fs::write(s.join("server.properties"), "motd=one\n").unwrap();
        std::fs::write(s.join("server.jar"), b"jar").unwrap();
        std::fs::write(s.join("libraries/x/big.jar"), vec![1u8; 1000]).unwrap();
        s
    }

    #[test]
    fn skips_locked_luckperms_db_and_keeps_it_on_restore() {
        let d = tempfile::tempdir().unwrap();
        let s = server(d.path());
        let lp = s.join("plugins/LuckPerms");
        std::fs::create_dir_all(&lp).unwrap();
        std::fs::write(lp.join("luckperms-h2-v2.mv.db"), b"db").unwrap();
        std::fs::write(lp.join("cubedock-backup.json.gz"), b"exp").unwrap();
        let skip = lp_h2_files(&s);
        assert_eq!(skip, vec!["plugins/LuckPerms/luckperms-h2-v2.mv.db".to_string()]);
        let bd = dir_for(&s);
        let b = create_skipping(&s, &bd, "Manual", None, &skip, |_, _| {}, || false).unwrap();
        let names: Vec<String> = zip::ZipArchive::new(std::fs::File::open(bd.join(&b.file)).unwrap()).unwrap().file_names().map(String::from).collect();
        assert!(names.contains(&"plugins/LuckPerms/cubedock-backup.json.gz".to_string()));
        assert!(!names.iter().any(|n| n.ends_with(".mv.db")));
        assert!(has_lp_export_only(&bd, &b.id));
        std::fs::write(lp.join("luckperms-h2-v2.mv.db"), b"db2").unwrap();
        restore(&s, &bd, &b.id, |_, _| {}).unwrap();
        assert_eq!(std::fs::read(lp.join("luckperms-h2-v2.mv.db")).unwrap(), b"db2");
    }

    #[test]
    fn backup_and_restore_round_trip() {
        let d = tempfile::tempdir().unwrap();
        let s = server(d.path());
        let bd = dir_for(&s);
        assert!(bd.ends_with("backups/w") || bd.ends_with("backups\\w"));
        let b = create(&s, &bd, "Manual", None, |_, _| {}, || false).unwrap();
        // Change things after the backup.
        std::fs::write(s.join("world/level.dat"), b"v2").unwrap();
        std::fs::write(s.join("server.properties"), "motd=two\n").unwrap();
        std::fs::create_dir_all(s.join("world_new")).unwrap();
        std::fs::write(s.join("world_new/level.dat"), b"n").unwrap();
        restore(&s, &bd, &b.id, |_, _| {}).unwrap();
        assert_eq!(std::fs::read(s.join("world/level.dat")).unwrap(), b"v1");
        assert_eq!(std::fs::read_to_string(s.join("server.properties")).unwrap(), "motd=one\n");
        assert_eq!(std::fs::read(s.join("world/region/r.0.0.mca")).unwrap().len(), 5000);
        assert!(s.join("server.jar").exists(), "jar not in backup but kept");
        assert!(!s.join("world_new").exists(), "newer world removed");
    }

    #[test]
    fn excludes_and_prunes() {
        let d = tempfile::tempdir().unwrap();
        let s = server(d.path());
        let bd = dir_for(&s);
        let b = create(&s, &bd, "Scheduled", None, |_, _| {}, || false).unwrap();
        let z = zip::ZipArchive::new(std::fs::File::open(bd.join(&b.file)).unwrap()).unwrap();
        let names: Vec<_> = z.file_names().map(String::from).collect();
        assert!(names.contains(&"world/level.dat".to_string()));
        assert!(!names.iter().any(|n| n.starts_with("libraries") || n == "server.jar"));
        std::thread::sleep(std::time::Duration::from_millis(1100));
        create(&s, &bd, "Scheduled", None, |_, _| {}, || false).unwrap();
        create(&s, &bd, "Manual", None, |_, _| {}, || false).unwrap();
        prune(&bd, &BackupSettings { keep: 1, ..Default::default() }).unwrap();
        let l = list(&bd);
        assert_eq!(l.iter().filter(|b| b.reason == "Scheduled").count(), 1);
        assert_eq!(l.iter().filter(|b| b.reason == "Manual").count(), 1);
        assert!(create(&s, &bd, "Hacked", None, |_, _| {}, || false).is_err());
    }

    #[test]
    fn cancel_leaves_nothing() {
        let d = tempfile::tempdir().unwrap();
        let s = server(d.path());
        let bd = dir_for(&s);
        assert!(matches!(create(&s, &bd, "Manual", None, |_, _| {}, || true), Err(AppError::Cancelled)));
        assert!(list(&bd).is_empty());
        assert_eq!(std::fs::read_dir(&bd).unwrap().count(), 0);
    }
}
