//! Import an existing server folder (or .zip) as a copy. The original is only read.
use crate::create::Progress;
use crate::error::{AppError, Result};
use crate::http::file_matches;
use crate::state::AppState;
use crate::store::{self, Instance, ServerRef};
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub source: String,
    /// "Vanilla" | "Paper" | other names we recognise but can't run yet | "Unknown"
    pub software: String,
    pub supported: bool,
    pub version: Option<String>,
    pub worlds: Vec<(String, u64)>,
    pub plugins: usize,
    pub mods: usize,
    pub eula_accepted: bool,
    pub port: Option<u16>,
    pub new_port: Option<u16>,
    pub size: u64,
    pub name: String,
    pub problems: Vec<String>,
}

fn dir_size(p: &Path) -> u64 {
    walkdir::WalkDir::new(p).follow_links(false).into_iter().flatten().filter(|e| e.file_type().is_file()).filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum()
}

/// `version.json` inside a Mojang server jar holds `"id": "<version>"`.
fn jar_version(jar: &Path) -> Option<String> {
    let mut z = zip::ZipArchive::new(std::fs::File::open(jar).ok()?).ok()?;
    let mut f = z.by_name("version.json").ok()?;
    let mut s = String::new();
    f.read_to_string(&mut s).ok()?;
    serde_json::from_str::<serde_json::Value>(&s).ok()?.get("id")?.as_str().map(String::from)
}

pub fn detect(dir: &Path) -> (String, Option<String>) {
    let jars: Vec<String> = std::fs::read_dir(dir).map(|rd| rd.flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n.to_ascii_lowercase().ends_with(".jar")).collect()).unwrap_or_default();
    let lower: Vec<String> = jars.iter().map(|j| j.to_ascii_lowercase()).collect();
    let has = |p: &str| dir.join(p).exists();
    let other = [("purpur", "Purpur"), ("folia", "Folia"), ("spigot", "Spigot"), ("craftbukkit", "CraftBukkit"), ("fabric", "Fabric"), ("quilt", "Quilt"), ("neoforge", "NeoForge"), ("forge", "Forge"), ("velocity", "Velocity")];
    for (k, name) in other {
        if lower.iter().any(|j| j.contains(k)) { return (name.into(), None); }
    }
    if has(".fabric") { return ("Fabric".into(), None); }
    if has("purpur.yml") { return ("Purpur".into(), None); }
    let paper = lower.iter().any(|j| j.starts_with("paper")) || has("config/paper-global.yml") || has("paper.yml");
    if paper {
        // versions/<v>/paper-<v>.jar (newer Paperclip) or cache/mojang_<v>.jar or paper-<v>-<build>.jar
        let from_dir = std::fs::read_dir(dir.join("versions")).ok().and_then(|rd| rd.flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n.chars().next().is_some_and(|c| c.is_ascii_digit())).max_by(|a, b| crate::sources::cmp_version(a, b)));
        let from_cache = std::fs::read_dir(dir.join("cache")).ok().and_then(|rd| rd.flatten().filter_map(|e| e.file_name().to_string_lossy().strip_prefix("mojang_").and_then(|r| r.strip_suffix(".jar")).map(String::from)).next());
        let from_name = lower.iter().find_map(|j| j.strip_prefix("paper-").and_then(|r| r.split('-').next()).map(String::from));
        return ("Paper".into(), from_dir.or(from_cache).or(from_name));
    }
    let vanilla = jars.iter().find_map(|j| jar_version(&dir.join(j)));
    if let Some(v) = vanilla { return ("Vanilla".into(), Some(v)); }
    if let Some(v) = lower.iter().find_map(|j| j.strip_prefix("minecraft_server.").and_then(|r| r.strip_suffix(".jar")).map(String::from)) {
        return ("Vanilla".into(), Some(v));
    }
    ("Unknown".into(), None)
}

/// If a folder holds exactly one sub-folder and nothing else (common in zips), use that.
pub fn server_root(dir: &Path) -> PathBuf {
    let entries: Vec<_> = std::fs::read_dir(dir).map(|r| r.flatten().collect()).unwrap_or_default();
    if entries.len() == 1 && entries[0].path().is_dir() && !dir.join("server.properties").exists() { entries[0].path() } else { dir.to_path_buf() }
}

pub fn inspect(dir: &Path, taken: &[u16]) -> Result<Report> {
    if !dir.is_dir() { return Err(AppError::Invalid("Choose a folder.".into())); }
    let (software, version) = detect(dir);
    let props = std::fs::read_to_string(dir.join("server.properties")).unwrap_or_default();
    let parsed = crate::properties::parse(&props);
    let get = |k: &str| parsed.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone());
    let port = get("server-port").and_then(|p| p.parse::<u16>().ok());
    let new_port = match port {
        Some(p) if !taken.contains(&p) && crate::ports::tcp_free(p) => None,
        _ => crate::ports::next_java_port(taken),
    };
    let worlds: Vec<(String, u64)> = std::fs::read_dir(dir)?.flatten().filter(|e| e.path().join("level.dat").is_file())
        .map(|e| (e.file_name().to_string_lossy().to_string(), dir_size(&e.path()))).collect();
    let count = |sub: &str| std::fs::read_dir(dir.join(sub)).map(|r| r.flatten().filter(|e| e.path().extension().is_some_and(|x| x == "jar")).count()).unwrap_or(0);
    let eula = std::fs::read_to_string(dir.join("eula.txt")).map(|s| s.lines().any(|l| l.trim().eq_ignore_ascii_case("eula=true"))).unwrap_or(false);
    let supported = matches!(software.as_str(), "Vanilla" | "Paper") && version.is_some();
    let mut problems = vec![];
    if !supported {
        problems.push(match software.as_str() {
            "Unknown" => "No Minecraft server found in this folder.".to_string(),
            s if version.is_none() && (s == "Vanilla" || s == "Paper") => format!("This looks like {s}, but its Minecraft version couldn't be found."),
            s => format!("This looks like a {s} server. {s} is supported in a later version of CubeDock."),
        });
    }
    if worlds.is_empty() { problems.push("No world folder found. A new world will be created on first start.".into()); }
    if get("online-mode").as_deref() == Some("false") { problems.push("This server has account checks (online-mode) turned off. Anyone could join with any name, including yours.".into()); }
    Ok(Report {
        source: dir.to_string_lossy().into(), software, supported, version, worlds, plugins: count("plugins"), mods: count("mods"),
        eula_accepted: eula, port, new_port, size: dir_size(dir),
        name: dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "Imported server".into()),
        problems,
    })
}

/// Copy a folder tree. Links and junctions are skipped, never followed.
pub fn copy_tree(src: &Path, dst: &Path, mut progress: impl FnMut(u64, u64), cancel: impl Fn() -> bool) -> Result<()> {
    let total = dir_size(src);
    let mut done = 0;
    for e in walkdir::WalkDir::new(src).follow_links(false) {
        if cancel() { return Err(AppError::Cancelled); }
        let e = e.map_err(|x| AppError::Io(x.to_string()))?;
        if e.path_is_symlink() { continue; }
        let rel = e.path().strip_prefix(src).map_err(|x| AppError::Other(x.to_string()))?;
        let out = dst.join(rel);
        if e.file_type().is_dir() { std::fs::create_dir_all(&out)?; }
        else if e.file_type().is_file() {
            std::fs::copy(e.path(), &out)?;
            done += e.metadata().map(|m| m.len()).unwrap_or(0);
            progress(done, total);
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRequest {
    pub source: String,
    pub name: String,
    pub icon_id: String,
    pub icon_png: Vec<u8>,
    /// True only if the user ticked "I agree" in the import screen (or the folder already had it).
    pub eula_accepted: bool,
}

pub async fn run(st: Arc<AppState>, job_id: String, req: ImportRequest, cancel: CancellationToken, emit: impl Fn(Progress) + Send + Sync + 'static) -> Result<String> {
    let src = PathBuf::from(&req.source);
    if !src.is_absolute() { return Err(AppError::Invalid("Choose a folder.".into())); }
    let base = { let d = st.data.lock().unwrap(); store::servers_dir(&st.paths, &d.settings) };
    std::fs::create_dir_all(&base)?;
    let src_c = crate::fsx::dunce_canon(&src)?;
    let base_c = crate::fsx::dunce_canon(&base)?;
    if base_c.starts_with(&src_c) { return Err(AppError::Invalid("That folder contains the app's servers folder. Choose the server folder itself.".into())); }
    let is_zip = src_c.extension().is_some_and(|x| x.eq_ignore_ascii_case("zip"));
    let taken = crate::create::registered_ports(&st);
    crate::create::check_icon(&req.icon_png)?;
    let name = req.name.trim().to_string();
    if name.is_empty() || name.chars().count() > 40 { return Err(AppError::Invalid("Server names are 1–40 characters.".into())); }

    let steps: Vec<String> = vec!["Checking the folder".into(), if is_zip { "Unpacking the archive".into() } else { "Copying files (the original isn't changed)".into() }, "Downloading Java".into(), "Downloading the official server file".into(), "Setting port, EULA and icon".into()];
    let p = |step: usize, done: Option<u64>, total: Option<u64>, note: Option<String>| emit(Progress { job_id: job_id.clone(), step, steps: steps.clone(), done, total, note });

    p(0, None, None, None);
    let dir = store::new_server_dir(&base, &crate::fsx::slug(&name))?;
    let cleanup = |dir: &Path| { let _ = std::fs::remove_dir_all(dir); };
    let res: Result<String> = async {
        p(1, None, None, None);
        if is_zip {
            let zp = src_c.clone(); let d2 = dir.join(".unpack"); let c2 = cancel.clone();
            tokio::task::spawn_blocking(move || crate::fsx::safe_unzip(&zp, &d2, |_, _| {}, || c2.is_cancelled())).await.map_err(|e| AppError::Other(e.to_string()))??;
            let root = server_root(&dir.join(".unpack"));
            for e in std::fs::read_dir(&root)?.flatten() { std::fs::rename(e.path(), dir.join(e.file_name()))?; }
            let _ = std::fs::remove_dir_all(dir.join(".unpack"));
        } else {
            let (s2, d2, c2) = (src_c.clone(), dir.clone(), cancel.clone());
            let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
            let task = tokio::task::spawn_blocking(move || copy_tree(&s2, &d2, |a, b| { let _ = tx.send((a, b)); }, || c2.is_cancelled()));
            while let Some((a, b)) = rx.recv().await { p(1, Some(a), Some(b), None); }
            task.await.map_err(|e| AppError::Other(e.to_string()))??;
        }
        let report = inspect(&dir, &taken)?;
        if !report.supported { return Err(AppError::Invalid(report.problems.first().cloned().unwrap_or_else(|| "Not a supported server.".into()))); }
        if !req.eula_accepted && !report.eula_accepted { return Err(AppError::Invalid("You need to agree to the Minecraft EULA first.".into())); }
        let version = report.version.clone().unwrap();
        let resolved = crate::http::or_cancel(&cancel, crate::sources::resolve(&st.http, &report.software, &version)).await?;

        p(2, None, None, Some(format!("Java {}", resolved.java_major)));
        let rt = crate::java::ensure(&st.http, &st.paths.runtimes(), resolved.java_major, &cancel, |jp| match jp {
            crate::java::JavaProgress::Download(d, t) => p(2, Some(d), t, None),
            crate::java::JavaProgress::Extract(a, b) => p(2, Some(a as u64), Some(b as u64), Some("Unpacking".into())),
        }).await?;

        p(3, None, resolved.size, None);
        if !matches!(resolved.kind, crate::sources::Kind::Jar) {
            return Err(AppError::Invalid(format!("Importing {} servers isn't supported yet.", report.software)));
        }
        let (hash, key) = resolved.hash().ok_or_else(|| AppError::Other("No checksum published for this file; refusing to install it.".into()))?;
        let cached = st.paths.cache().join("jars").join(format!("{}-{}.jar", report.software.to_lowercase(), key));
        if !file_matches(&cached, hash) { st.http.download(&resolved.url, &cached, hash, &cancel, |d, t| p(3, Some(d), t, None)).await?; }
        // Keep the old jar beside it in case the user needs it.
        if dir.join("server.jar").exists() { let _ = std::fs::rename(dir.join("server.jar"), dir.join("server.jar.imported-old")); }
        std::fs::copy(&cached, dir.join("server.jar"))?;

        p(4, None, None, None);
        let port = report.new_port.or(report.port).unwrap_or(25565);
        let props = std::fs::read_to_string(dir.join("server.properties")).unwrap_or_default();
        let mut pairs = vec![("server-port", port.to_string()), ("enable-rcon", "false".into())];
        if props.is_empty() { pairs.push(("motd", name.clone())); }
        crate::fsx::atomic_write(&dir.join("server.properties"), crate::props::set_values(&props, &pairs).as_bytes())?;
        let now = time::OffsetDateTime::now_utc().format(&time::format_description::well_known::Rfc3339).unwrap_or_default();
        if !report.eula_accepted {
            crate::fsx::atomic_write(&dir.join("eula.txt"), format!("#By changing the setting below to TRUE you are indicating your agreement to our EULA (https://aka.ms/MinecraftEULA).\n#Accepted by the user in CubeDock on {now}\neula=true\n").as_bytes())?;
        }
        let has_icon = dir.join("server-icon.png").is_file();
        if !has_icon { crate::fsx::atomic_write(&dir.join("server-icon.png"), &req.icon_png)?; }
        let parsed = crate::properties::parse(&std::fs::read_to_string(dir.join("server.properties")).unwrap_or_default());
        let get = |k: &str| parsed.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone());
        let id = uuid::Uuid::new_v4().to_string();
        let inst = Instance {
            schema: store::SCHEMA, id: id.clone(), name: name.clone(), icon_id: req.icon_id.clone(), custom_icon: has_icon,
            software: report.software.clone(), mc_version: version, build: resolved.build, java_major: resolved.java_major,
            runtime_id: Some(rt.id), ram_mb: 4096, max_players: get("max-players").and_then(|x| x.parse().ok()).unwrap_or(20),
            java_port: port, eula_accepted_at: Some(now), created_at: time::OffsetDateTime::now_utc().format(&time::format_description::well_known::Rfc3339).unwrap_or_default(),
            join_method: "lan".into(), template: "imported".into(), motd: get("motd").unwrap_or_else(|| name.clone()),
            jvm_flags: resolved.jvm_flags, installing: false, backup: Default::default(), sleep: Default::default(), notify: Default::default(), user_started: true,
            launch: None, build_label: resolved.build_label, custom_jar_sha256: None,
        };
        store::save_instance(&dir, &inst)?;
        st.data.lock().unwrap().servers.push(ServerRef { id: id.clone(), dir: dir.to_string_lossy().into() });
        st.save()?;
        Ok(id)
    }.await;
    if res.is_err() { cleanup(&dir); }
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_paper_and_vanilla() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("paper");
        std::fs::create_dir_all(p.join("versions/1.21.4")).unwrap();
        std::fs::write(p.join("paper-1.21.4-232.jar"), b"x").unwrap();
        assert_eq!(detect(&p), ("Paper".into(), Some("1.21.4".into())));

        let v = d.path().join("van");
        std::fs::create_dir_all(&v).unwrap();
        {
            let mut z = zip::ZipWriter::new(std::fs::File::create(v.join("server.jar")).unwrap());
            z.start_file("version.json", zip::write::SimpleFileOptions::default()).unwrap();
            std::io::Write::write_all(&mut z, br#"{"id":"1.20.4"}"#).unwrap();
            z.finish().unwrap();
        }
        assert_eq!(detect(&v), ("Vanilla".into(), Some("1.20.4".into())));

        let f = d.path().join("fab");
        std::fs::create_dir_all(&f).unwrap();
        std::fs::write(f.join("fabric-server-launch.jar"), b"x").unwrap();
        assert_eq!(detect(&f).0, "Fabric");
    }

    #[test]
    fn inspect_reports_port_and_eula() {
        let d = tempfile::tempdir().unwrap();
        let s = d.path().join("srv");
        std::fs::create_dir_all(s.join("world")).unwrap();
        std::fs::write(s.join("world/level.dat"), b"x").unwrap();
        std::fs::write(s.join("paper-1.21.4-1.jar"), b"x").unwrap();
        std::fs::write(s.join("server.properties"), "server-port=25565\nonline-mode=false\n").unwrap();
        std::fs::write(s.join("eula.txt"), "eula=false\n").unwrap();
        let r = inspect(&s, &[25565]).unwrap();
        assert!(r.supported && !r.eula_accepted);
        assert_eq!(r.port, Some(25565));
        assert!(r.new_port.is_some_and(|p| p != 25565));
        assert_eq!(r.worlds.len(), 1);
        assert!(r.problems.iter().any(|x| x.contains("online-mode")));
    }

    #[test]
    fn copy_leaves_original_and_skips_nothing_regular() {
        let d = tempfile::tempdir().unwrap();
        let s = d.path().join("a");
        std::fs::create_dir_all(s.join("world/region")).unwrap();
        std::fs::write(s.join("world/region/r.mca"), vec![1u8; 100]).unwrap();
        copy_tree(&s, &d.path().join("b"), |_, _| {}, || false).unwrap();
        assert_eq!(std::fs::read(d.path().join("b/world/region/r.mca")).unwrap().len(), 100);
        assert!(s.join("world/region/r.mca").exists());
    }
}
