//! Manual live checks against the real publishers. Never run in CI.
//!
//!   SI_LIVE="Purpur:26.3,Fabric:1.21.10" cargo test --lib live_install -- --ignored --nocapture
//!
//! For each entry: resolve, download (verified), run the official installer into
//! `.testdata/servers/live-<software>-<version>`, then launch with the app's real start command.
//! eula.txt is NOT written, so a game server must stop at Minecraft's EULA check, which proves
//! the launch method works up to that point. Velocity (a proxy, no EULA) must reach "Done".
use crate::create::install_software;
use crate::process::{LogLine, Manager, Sink, Snapshot};
use crate::state::AppState;
use crate::store::{AppPaths, Instance};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio_util::sync::CancellationToken;

struct NoSink;
impl Sink for NoSink {
    fn status(&self, _: &Snapshot) {}
    fn lines(&self, _: &str, _: &[LogLine]) {}
}

fn testdata() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join(".testdata") }

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn live_install() {
    let list = std::env::var("SI_LIVE").expect("set SI_LIVE");
    let paths = AppPaths { app_dir: testdata().join("app"), default_servers_dir: testdata().join("servers") };
    let st = Arc::new(AppState::new(paths, Arc::new(Manager::new(Arc::new(NoSink)))).unwrap());
    let mut report = vec![];
    for entry in list.split(',') {
        let (sw, ver) = entry.split_once(':').unwrap();
        let r = run_one(&st, sw, ver).await;
        println!("\n=== {sw} {ver}: {r:?}\n");
        report.push(format!("{sw} {ver}: {}", match &r { Ok(s) => format!("OK — {s}"), Err(e) => format!("FAILED — {e}") }));
    }
    println!("\nSUMMARY\n{}", report.join("\n"));
}

async fn run_one(st: &Arc<AppState>, sw: &str, ver: &str) -> Result<String, String> {
    if sw == "Custom JAR" { return run_custom(st, ver).await; }
    let cancel = CancellationToken::new();
    let r = crate::sources::resolve(&st.http, sw, ver).await.map_err(|e| format!("resolve: {e}"))?;
    println!("resolved: {} {:?} java {} jdk {} hash {:?}", r.url, r.build_label, r.java_major, r.needs_jdk, r.hash().map(|h| h.1));
    let rt = crate::java::ensure_image(&st.http, &st.paths.runtimes(), r.java_major, r.needs_jdk, &cancel, |_| {}).await.map_err(|e| format!("java: {e}"))?;
    let dir = testdata().join("servers").join(format!("live-{}-{}", sw.to_lowercase(), ver));
    if dir.exists() { std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?; }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut inst = Instance {
        schema: crate::store::SCHEMA, id: format!("live-{sw}"), name: "live".into(), icon_id: "oak".into(), custom_icon: false, software: sw.into(),
        mc_version: ver.into(), build: r.build, java_major: r.java_major, runtime_id: Some(rt.id.clone()), ram_mb: 2048, max_players: 5,
        java_port: 25590, eula_accepted_at: None, created_at: String::new(), join_method: "lan".into(), template: "blank".into(), motd: "live".into(),
        jvm_flags: r.jvm_flags.clone(), installing: false, backup: Default::default(), sleep: Default::default(), notify: Default::default(), user_started: false, launch: None, build_label: r.build_label.clone(), custom_jar_sha256: None,
    };
    let last = std::sync::Mutex::new(String::new());
    let p = |_: usize, _: Option<u64>, _: Option<u64>, n: Option<String>| { if let Some(n) = n { *last.lock().unwrap() = n; } };
    let t0 = std::time::Instant::now();
    install_software(st, &inst.id.clone(), &dir, sw, ver, None, Some(&r), std::path::Path::new(&rt.java), &mut inst, &cancel, 2, &p).await
        .map_err(|e| format!("install: {e} (last: {})", last.lock().unwrap()))?;
    let installed_in = t0.elapsed().as_secs();
    launch_until_eula(&rt.java, &dir, &inst, sw, installed_in).await
}

/// "Custom JAR:<path to a jar>" — the jar is copied as the app does, Java picked from it.
async fn run_custom(st: &Arc<AppState>, path: &str) -> Result<String, String> {
    let cancel = CancellationToken::new();
    let c = crate::installers::check_custom_jar(std::path::Path::new(path)).map_err(|e| format!("check: {e}"))?;
    let java = crate::installers::available_java(c.java_major);
    let rt = crate::java::ensure(&st.http, &st.paths.runtimes(), java, &cancel, |_| {}).await.map_err(|e| format!("java: {e}"))?;
    let dir = testdata().join("servers").join("live-custom-jar");
    if dir.exists() { std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?; }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut inst = Instance {
        schema: crate::store::SCHEMA, id: "live-custom".into(), name: "live".into(), icon_id: "oak".into(), custom_icon: false, software: "Custom JAR".into(),
        mc_version: "Unknown".into(), build: None, java_major: java, runtime_id: Some(rt.id.clone()), ram_mb: 2048, max_players: 5,
        java_port: 25590, eula_accepted_at: None, created_at: String::new(), join_method: "lan".into(), template: "blank".into(), motd: "live".into(),
        jvm_flags: vec![], installing: false, backup: Default::default(), sleep: Default::default(), notify: Default::default(), user_started: false, launch: None, build_label: None, custom_jar_sha256: Some(c.sha256.clone()),
    };
    let p = |_: usize, _: Option<u64>, _: Option<u64>, _: Option<String>| {};
    install_software(st, "live-custom", &dir, "Custom JAR", "Unknown", Some(path), None, std::path::Path::new(&rt.java), &mut inst, &cancel, 2, &p).await.map_err(|e| format!("install: {e}"))?;
    launch_until_eula(&rt.java, &dir, &inst, "Custom JAR", 0).await.map(|s| format!("Java {java} picked; {s}"))
}

async fn launch_until_eula(java: &str, dir: &std::path::Path, inst: &Instance, sw: &str, installed_in: u64) -> Result<String, String> {
    let rt_java = java;
    let tail = crate::state::launch_tail(inst);
    let main = crate::state::valid_launch(&tail).ok_or("launch tail rejected")?;
    if !dir.join(&main).is_file() { return Err(format!("{main} missing")); }
    crate::store::save_instance(dir, inst).map_err(|e| e.to_string())?;
    // Launch exactly as the app would, but without eula.txt.
    let args = crate::state::launch_args(inst);
    println!("launch: {} {}", rt_java, args.join(" "));
    let mut cmd = tokio::process::Command::new(rt_java);
    cmd.args(&args).current_dir(dir).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(crate::platform::CREATE_NO_WINDOW);
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let out = child.stdout.take().unwrap();
    let err = child.stderr.take().unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    for pipe in [Box::new(out) as Box<dyn tokio::io::AsyncRead + Unpin + Send>, Box::new(err)] {
        let tx = tx.clone();
        tokio::spawn(async move {
            use tokio::io::AsyncBufReadExt;
            let mut l = tokio::io::BufReader::new(pipe).lines();
            while let Ok(Some(x)) = l.next_line().await { let _ = tx.send(x); }
        });
    }
    drop(tx);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(600);
    let mut seen = vec![];
    let verdict = loop {
        match tokio::time::timeout_at(deadline, rx.recv()).await {
            Err(_) => { let _ = child.kill().await; break Err("no EULA check or Done within 10 minutes".to_string()); }
            Ok(None) => break Err(format!("process ended without EULA check. Last lines: {}", seen.iter().rev().take(6).cloned().collect::<Vec<_>>().join(" | "))),
            Ok(Some(l)) => {
                let clean = crate::process::strip_ansi(&l);
                let msg = crate::process::parse_line(&clean, false).msg;
                if seen.len() > 50 { seen.remove(0); }
                seen.push(clean.clone());
                if clean.contains("You need to agree to the EULA") {
                    break Ok(format!("installed in {installed_in}s; started and stopped at the EULA check as expected; launch = {}", tail.join(" ")));
                }
                if crate::process::is_done_line(&msg) {
                    use tokio::io::AsyncWriteExt;
                    let _ = stdin.write_all(format!("{}\n", crate::state::stop_command(sw)).as_bytes()).await;
                    let _ = stdin.flush().await;
                    let _ = tokio::time::timeout(Duration::from_secs(30), child.wait()).await;
                    break Ok(format!("installed in {installed_in}s; reached Done and stopped with `{}`; launch = {}", crate::state::stop_command(sw), tail.join(" ")));
                }
            }
        }
    };
    let _ = child.kill().await;
    verdict
}
