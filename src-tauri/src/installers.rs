//! Runs the official installers and build tool: Fabric, Quilt, Forge, NeoForge and Spigot's
//! BuildTools. Each runs with the app's own Java, in its own Windows Job Object (so cancelling
//! or quitting ends it and every child it started, e.g. git and Maven inside BuildTools), with
//! its whole output saved to the server's `logs/` folder. Also checks custom JARs.
use crate::error::{AppError, Result};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

/// Run `java <args>` in `cwd`, streaming each output line to `line` and to `log_file`.
pub async fn run_java(
    java: &Path,
    args: &[String],
    cwd: &Path,
    log_file: &Path,
    timeout: Duration,
    cancel: &CancellationToken,
    mut line: impl FnMut(&str) + Send,
) -> Result<()> {
    if let Some(p) = log_file.parent() { std::fs::create_dir_all(p)?; }
    let mut log = tokio::fs::File::create(log_file).await?;
    let mut cmd = Command::new(java);
    cmd.args(args).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(crate::platform::CREATE_NO_WINDOW);
    let mut child = cmd.spawn().map_err(|e| AppError::Other(format!("Couldn't start the installer: {e}")))?;
    let job = crate::platform::job::Job::new().ok();
    if let (Some(j), Some(pid)) = (&job, child.id()) { let _ = j.assign(pid); }
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    for pipe in [child.stdout.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>), child.stderr.take().map(|s| Box::new(s) as _)].into_iter().flatten() {
        let tx = tx.clone();
        tokio::spawn(async move {
            let mut r = BufReader::new(pipe).lines();
            while let Ok(Some(l)) = r.next_line().await { let _ = tx.send(l); }
        });
    }
    drop(tx);
    let deadline = tokio::time::sleep(timeout);
    tokio::pin!(deadline);
    let mut tail: Vec<String> = vec![];
    let status = loop {
        tokio::select! {
            biased;
            _ = cancel.cancelled() => { let _ = child.kill().await; drop(job); return Err(AppError::Cancelled); }
            _ = &mut deadline => { let _ = child.kill().await; drop(job); return Err(AppError::Other(format!("The installer didn't finish within {} minutes. Its log is in {}.", timeout.as_secs() / 60, log_file.display()))); }
            l = rx.recv() => match l {
                Some(l) => {
                    let clean = crate::process::strip_ansi(&l);
                    let _ = log.write_all(clean.as_bytes()).await;
                    let _ = log.write_all(b"\r\n").await;
                    line(&clean);
                    tail.push(clean);
                    if tail.len() > 8 { tail.remove(0); }
                }
                None => break child.wait().await?,
            },
        }
    };
    let _ = log.flush().await;
    drop(job);
    if !status.success() {
        let last = tail.iter().rev().find(|l| !l.trim().is_empty()).cloned().unwrap_or_default();
        return Err(AppError::Other(format!("The installer stopped with an error (code {}). Last line: {last}. Full log: {}", status.code().unwrap_or(-1), log_file.display())));
    }
    Ok(())
}

/// Read Forge/NeoForge `run.bat` and keep only what follows `java`, minus the parts the app
/// supplies itself: `@user_jvm_args.txt` (memory comes from the app) and `%*`.
/// Newer Forge first runs `java -jar …-shim.jar --onlyCheckJava` (a Java version check only);
/// that line is skipped. The last `java` line that passes `valid_launch` is the start command.
pub fn parse_run_bat(text: &str) -> Option<Vec<String>> {
    let mut found = None;
    for l in text.lines() {
        let t = l.trim();
        let low = t.to_ascii_lowercase();
        if low.starts_with("rem") || t.starts_with("::") || t.starts_with('@') && !t.starts_with("@libraries") { continue; }
        let mut it = t.split_whitespace();
        if it.next().map(|w| w.trim_matches('"').to_ascii_lowercase()) != Some("java".into()) { continue; }
        let mut out: Vec<String> = it.filter(|w| *w != "@user_jvm_args.txt" && *w != "%*").map(String::from).collect();
        if out.is_empty() || out.iter().any(|w| w == "--onlyCheckJava") { continue; }
        out.retain(|w| w != "nogui");
        out.push("nogui".into());
        found = Some(crate::state::valid_launch(&out).map(|_| out));
    }
    found.flatten()
}

/// Fabric: `server -dir <dir> -mcversion <v> -loader <l>`; Mojang's server.jar is placed first
/// (downloaded and sha1-checked by the app), so the installer needn't download it.
pub fn fabric_args(installer: &Path, dir: &Path, mc: &str, loader: &str) -> Vec<String> {
    vec!["-jar".into(), installer.to_string_lossy().into(), "server".into(), "-dir".into(), dir.to_string_lossy().into(),
         "-mcversion".into(), mc.into(), "-loader".into(), loader.into()]
}

/// Quilt: `install server <mc> <loader> --install-dir=.`, run inside the server folder
/// (server.jar already present). The installer splits option values on spaces, so a folder
/// path like "C:\Users\Jo Smith\…" would break; "." never does.
pub fn quilt_args(installer: &Path, mc: &str, loader: &str) -> Vec<String> {
    vec!["-jar".into(), installer.to_string_lossy().into(), "install".into(), "server".into(), mc.into(), loader.into(), "--install-dir=.".into()]
}

/// Forge and NeoForge: `--installServer <dir>`.
pub fn forge_args(installer: &Path, dir: &Path) -> Vec<String> {
    vec!["-jar".into(), installer.to_string_lossy().into(), "--installServer".into(), dir.to_string_lossy().into()]
}

/// BuildTools: `--rev <v> --compile <spigot|craftbukkit> --output-dir <out> --nogui`.
pub fn buildtools_args(bt: &Path, version: &str, target: &str, out: &Path) -> Vec<String> {
    vec!["-jar".into(), bt.to_string_lossy().into(), "--rev".into(), version.into(), "--compile".into(), target.into(),
         "--output-dir".into(), out.to_string_lossy().into(), "--nogui".into()]
}

/// A short, honest progress label for a BuildTools log line (it prints no percentage).
pub fn buildtools_stage(line: &str) -> Option<&'static str> {
    let l = line.to_ascii_lowercase();
    if l.contains("clone") || l.contains("pulling updates") || l.contains("git") && l.contains("download") { Some("Downloading source code") }
    else if l.contains("downloading") && l.contains("vanilla") || l.contains("starting download of http") { Some("Downloading Minecraft") }
    else if l.contains("applying patches") || l.contains("patching") { Some("Applying patches") }
    else if l.contains("remapping") || l.contains("decompil") || l.contains("specialsource") { Some("Preparing Minecraft code") }
    else if l.contains("[info] building") || l.contains("maven") && l.contains("compile") || l.contains("compiling") { Some("Compiling") }
    else if l.contains("success! everything completed") { Some("Done") }
    else { None }
}

pub struct CustomJar {
    pub java_major: u32,
    pub sha256: String,
    pub size: u64,
}

const MAX_JAR: u64 = 1024 * 1024 * 1024;

/// Check a JAR the user picked: a readable zip with a Main-Class, not too big. The Java needed
/// is read from the main class's class-file version (major − 44), at least 8.
pub fn check_custom_jar(path: &Path) -> Result<CustomJar> {
    let bad = |m: &str| AppError::Invalid(m.into());
    let meta = std::fs::metadata(path).map_err(|_| bad("That file can't be read."))?;
    if !meta.is_file() || path.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("jar")) != Some(true) {
        return Err(bad("Choose a .jar file."));
    }
    if meta.len() > MAX_JAR { return Err(bad("That file is larger than 1 GB, which is too big for a server jar.")); }
    let f = std::fs::File::open(path)?;
    let mut z = zip::ZipArchive::new(f).map_err(|_| bad("That file isn't a valid .jar (it isn't a zip archive)."))?;
    let mut mf = String::new();
    z.by_name("META-INF/MANIFEST.MF").map_err(|_| bad("That .jar has no manifest, so Java can't start it."))?
        .take(256 * 1024).read_to_string(&mut mf).map_err(|_| bad("That .jar's manifest can't be read."))?;
    let main = mf.lines().find_map(|l| l.strip_prefix("Main-Class:")).map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty()).ok_or_else(|| bad("That .jar has no Main-Class, so it can't be run as a server."))?;
    let class = format!("{}.class", main.replace('.', "/"));
    let mut head = [0u8; 8];
    let read_ok = z.by_name(&class).map(|mut c| c.read_exact(&mut head).is_ok()).unwrap_or(false);
    if !read_ok || head[..4] != [0xCA, 0xFE, 0xBA, 0xBE] {
        return Err(bad("That .jar's main class can't be read."));
    }
    let class_java = (u16::from_be_bytes([head[6], head[7]]) as u32).saturating_sub(44).max(8);
    // Bundler jars (Mojang 1.18+, Paper, Purpur) start with a launcher built for old Java on
    // purpose; their root version.json states the Java the game itself needs.
    let mut vj = String::new();
    let declared = z.by_name("version.json").ok()
        .and_then(|f| f.take(64 * 1024).read_to_string(&mut vj).ok())
        .and_then(|_| serde_json::from_str::<serde_json::Value>(&vj).ok())
        .and_then(|v| v.get("java_version").and_then(serde_json::Value::as_u64))
        .map(|j| j as u32).filter(|j| (8..=99).contains(j));
    let java_major = class_java.max(declared.unwrap_or(0));
    Ok(CustomJar { java_major, sha256: crate::http::sha256_file(path)?, size: meta.len() })
}

/// Adoptium publishes these majors for Windows; pick the lowest one at or above `need`.
pub fn available_java(need: u32) -> u32 {
    [8u32, 11, 17, 21, 25].into_iter().find(|j| *j >= need).unwrap_or(need)
}

pub fn temp_dir(cache: &Path, name: &str) -> PathBuf { cache.join("installers").join(name) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn run_bat_forge_and_neoforge() {
        let forge = "@echo off\r\nREM Forge requires a configured set of both JVM and program arguments.\r\nREM Add custom JVM arguments to the user_jvm_args.txt\r\nREM Add custom program arguments {such as nogui} to this file in the next line before the %* or\r\nREM  pass them to this script directly\r\njava @user_jvm_args.txt @libraries/net/minecraftforge/forge/1.21.10-60.1.18/win_args.txt %*\r\npause\r\n";
        assert_eq!(parse_run_bat(forge).unwrap(), ["@libraries/net/minecraftforge/forge/1.21.10-60.1.18/win_args.txt", "nogui"]);
        let shim = "java @user_jvm_args.txt -jar forge-26.3-66.1.9-shim.jar %*\r\n";
        assert_eq!(parse_run_bat(shim).unwrap(), ["-jar", "forge-26.3-66.1.9-shim.jar", "nogui"]);
        let neo = "@echo off\njava @user_jvm_args.txt @libraries/net/neoforged/neoforge/21.10.64/win_args.txt %*\npause\n";
        assert_eq!(parse_run_bat(neo).unwrap()[0], "@libraries/net/neoforged/neoforge/21.10.64/win_args.txt");
        assert!(parse_run_bat("java -javaagent:x.jar -jar server.jar %*").is_none());
        // Real Forge 60+/66 run.bat: a Java check line first, then the start line.
        let forge_new = "@echo off\r\njava -jar forge-1.21.10-60.1.18-shim.jar --onlyCheckJava\r\nif %ERRORLEVEL% NEQ 0 (\r\n    echo.\r\n    goto :exit\r\n)\r\nREM x\r\njava @user_jvm_args.txt @libraries/net/minecraftforge/forge/1.21.10-60.1.18/win_args.txt %*\r\n:exit\r\npause\r\n";
        assert_eq!(parse_run_bat(forge_new).unwrap(), ["@libraries/net/minecraftforge/forge/1.21.10-60.1.18/win_args.txt", "nogui"]);
        assert!(parse_run_bat("echo hi").is_none());
    }

    #[test]
    fn custom_jar_checks() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("s.jar");
        {
            let mut z = zip::ZipWriter::new(std::fs::File::create(&p).unwrap());
            let o = zip::write::SimpleFileOptions::default();
            z.start_file("META-INF/MANIFEST.MF", o).unwrap();
            std::io::Write::write_all(&mut z, b"Manifest-Version: 1.0\r\nMain-Class: a.b.Main\r\n").unwrap();
            z.start_file("a/b/Main.class", o).unwrap();
            std::io::Write::write_all(&mut z, &[0xCA, 0xFE, 0xBA, 0xBE, 0, 0, 0, 65]).unwrap();
            z.finish().unwrap();
        }
        let c = check_custom_jar(&p).unwrap();
        assert_eq!(c.java_major, 21);
        // Paperclip-style: Java 8 launcher class, version.json says 17.
        let pc = d.path().join("paper.jar");
        {
            let mut z = zip::ZipWriter::new(std::fs::File::create(&pc).unwrap());
            let o = zip::write::SimpleFileOptions::default();
            z.start_file("META-INF/MANIFEST.MF", o).unwrap();
            std::io::Write::write_all(&mut z, b"Main-Class: io.papermc.paperclip.Main\r\n").unwrap();
            z.start_file("io/papermc/paperclip/Main.class", o).unwrap();
            std::io::Write::write_all(&mut z, &[0xCA, 0xFE, 0xBA, 0xBE, 0, 0, 0, 52]).unwrap();
            z.start_file("version.json", o).unwrap();
            std::io::Write::write_all(&mut z, br#"{"id":"1.20.4","java_version":17}"#).unwrap();
            z.finish().unwrap();
        }
        assert_eq!(check_custom_jar(&pc).unwrap().java_major, 17);
        assert_eq!(c.sha256.len(), 64);
        let txt = d.path().join("x.jar");
        std::fs::write(&txt, b"not a zip").unwrap();
        assert!(check_custom_jar(&txt).is_err());
        assert!(check_custom_jar(&d.path().join("missing.jar")).is_err());
        let png = d.path().join("x.png");
        std::fs::write(&png, b"x").unwrap();
        assert!(check_custom_jar(&png).is_err());
        assert_eq!(available_java(16), 17);
        assert_eq!(available_java(21), 21);
    }

    #[test]
    fn stages() {
        assert_eq!(buildtools_stage("*** Applying patches"), Some("Applying patches"));
        assert_eq!(buildtools_stage("Success! Everything completed successfully."), Some("Done"));
        assert_eq!(buildtools_stage("random"), None);
    }
}
