//! Runs server processes: start, graceful stop (`stop` on stdin), restart, force stop,
//! live console, crash detection, and leftover-process detection after an app crash.
use crate::error::{AppError, Result};
use crate::fsx::atomic_write_json;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};

pub const LOG_KEEP: usize = 3000;
pub const STOP_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Stopped,
    Starting,
    Running,
    Stopping,
    Restarting,
    Crashed,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LogLine {
    pub t: String,
    pub lvl: String,
    pub msg: String,
    /// True for lines we echo for commands typed in the app.
    pub mine: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub id: String,
    pub status: Status,
    pub pid: Option<u32>,
    /// Unix seconds when the process started.
    pub started_at: Option<u64>,
    pub players: Vec<String>,
    pub crash: Option<String>,
    /// Graceful stop has taken longer than STOP_TIMEOUT: the UI offers Force stop.
    pub stop_overdue: bool,
}

/// Where status and console updates go (the Tauri window in the app, a channel in tests).
pub trait Sink: Send + Sync + 'static {
    fn status(&self, s: &Snapshot);
    fn lines(&self, id: &str, lines: &[LogLine]);
    /// A new start began: the on-screen console starts empty.
    fn cleared(&self, _id: &str) {}
}

#[derive(Debug, Clone)]
pub struct LaunchSpec {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    /// The game version understands `tick query` (Minecraft 1.20.3+), used to read tick time.
    pub probe: bool,
    /// Console command that saves and stops the server.
    pub stop_cmd: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunRecord {
    pub pid: u32,
    pub start_time: u64,
}

pub fn run_record_path(dir: &Path) -> PathBuf { dir.join(".si").join("run.json") }

struct Rt {
    status: Status,
    pid: Option<u32>,
    started_at: Option<u64>,
    stdin: Option<ChildStdin>,
    players: BTreeSet<String>,
    log: VecDeque<LogLine>,
    crash: Option<String>,
    expect_exit: bool,
    restart_with: Option<LaunchSpec>,
    stop_overdue: bool,
    generation: u64,
    /// Total lines ever pushed (for waiting on new lines).
    seq: u64,
    probe: bool,
    stop_cmd: String,
    probe_until: Option<std::time::Instant>,
    mspt: Option<f32>,
    mspt_hist: VecDeque<f32>,
    /// World map: answers to our position commands are read (and kept out of the console) until then.
    pos_until: Option<std::time::Instant>,
    pos_last: Option<std::time::Instant>,
    live_pos: std::collections::HashMap<String, LivePos>,
}

/// A player's position as the running server last reported it (world map).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LivePos { pub name: String, pub pos: Option<[f64; 3]>, pub dim: Option<String>, pub at_ms: u64 }

#[derive(Debug, PartialEq)]
pub enum EntityAnswer { Pos([f64; 3]), Dim(String), NotFound }

/// Answers to `data get entity <name> Pos` / `… Dimension`, e.g.
/// `Steve has the following entity data: [12.5d, 64.0d, -3.25d]` or `… data: "minecraft:the_nether"`.
pub fn parse_entity_answer(msg: &str) -> Option<(String, EntityAnswer)> {
    let msg = msg.strip_prefix("System chat: ").unwrap_or(msg);
    if msg.starts_with("No entity was found") { return Some((String::new(), EntityAnswer::NotFound)); }
    let (name, rest) = msg.split_once(" has the following entity data: ")?;
    if !(1..=16).contains(&name.len()) || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') { return None; }
    let rest = rest.trim();
    if let Some(d) = rest.strip_prefix('"').and_then(|r| r.strip_suffix('"')) {
        return d.contains(':').then(|| (name.to_string(), EntityAnswer::Dim(d.to_string())));
    }
    let inner = rest.strip_prefix('[')?.strip_suffix(']')?;
    let v: Vec<f64> = inner.split(',').filter_map(|p| p.trim().trim_end_matches(['d', 'D']).parse().ok()).collect();
    (v.len() == 3 && v.iter().all(|x| x.is_finite())).then(|| (name.to_string(), EntityAnswer::Pos([v[0], v[1], v[2]])))
}

/// Names we may put in a command: Java names only (Bedrock "." names are skipped).
pub fn pollable_name(n: &str) -> bool { (1..=16).contains(&n.len()) && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') }
impl Rt {
    fn clone_tick(&self) -> TickInfo {
        let live = self.status == Status::Running;
        TickInfo {
            supported: self.probe,
            mspt: if live { self.mspt } else { None },
            tps: if live { self.mspt.map(tps_from_mspt) } else { None },
            history: self.mspt_hist.iter().copied().collect(),
        }
    }
    fn new() -> Self {
        Self { status: Status::Stopped, pid: None, started_at: None, stdin: None, players: BTreeSet::new(), log: VecDeque::new(), crash: None, expect_exit: false, restart_with: None, stop_overdue: false, generation: 0, seq: 0, probe: false, stop_cmd: "stop".into(), probe_until: None, mspt: None, mspt_hist: VecDeque::new(), pos_until: None, pos_last: None, live_pos: std::collections::HashMap::new() }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TickInfo {
    /// Whether this server can report tick time at all.
    pub supported: bool,
    pub mspt: Option<f32>,
    pub tps: Option<f32>,
    pub history: Vec<f32>,
}

/// Lines printed by `tick query`. They are read for metrics and kept out of the console.
pub fn is_probe_line(msg: &str) -> bool {
    let msg = msg.strip_prefix("System chat: ").unwrap_or(msg);
    ["The game is running normally", "The game is frozen", "The game is sprinting", "Target tick rate", "Average time per tick", "Percentiles:", "P50:", "P95:", "P99:", "Sample:"]
        .iter().any(|p| msg.starts_with(p))
        || msg.contains("Unknown or incomplete command") || msg.contains("<--[HERE]")
}

/// "Average time per tick: 0.4ms (Target: 50.0ms)" → 0.4
pub fn parse_mspt(msg: &str) -> Option<f32> {
    let rest = msg.strip_prefix("System chat: ").unwrap_or(msg).strip_prefix("Average time per tick: ")?;
    rest.split("ms").next()?.trim().parse().ok()
}

pub fn tps_from_mspt(mspt: f32) -> f32 { (1000.0 / mspt.max(0.01)).min(20.0) }

pub struct Manager {
    inner: Mutex<HashMap<String, Arc<tokio::sync::Mutex<Rt>>>>,
    sink: Arc<dyn Sink>,
    job: Option<crate::platform::job::Job>,
}

fn now_hms() -> String {
    let t = time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc());
    format!("{:02}:{:02}:{:02}", t.hour(), t.minute(), t.second())
}

/// Turn a raw server line into time/level/message. Handles Vanilla
/// `[12:00:01] [Server thread/INFO]: msg` and Paper `[12:00:01 INFO]: msg`.
pub fn parse_line(raw: &str, from_stderr: bool) -> LogLine {
    let raw = raw.trim_end_matches(['\r', '\n']);
    let mut lvl = if from_stderr { "WARN" } else { "INFO" }.to_string();
    let mut t = now_hms();
    let mut msg = raw.to_string();
    if raw.starts_with('[') && raw.len() > 10 && raw.as_bytes()[3] == b':' {
        t = raw[1..9].to_string();
        if let Some(end) = raw.find("]: ") {
            let head = &raw[..end];
            for l in ["ERROR", "FATAL", "WARN", "INFO", "DEBUG"] {
                if head.ends_with(&format!("/{l}")) || head.ends_with(&format!(" {l}")) {
                    lvl = if l == "FATAL" { "ERROR".into() } else if l == "DEBUG" { "INFO".into() } else { l.into() };
                    break;
                }
            }
            msg = raw[end + 3..].to_string();
        }
    }
    LogLine { t, lvl, msg, mine: false }
}

/// Remove terminal colour codes (ESC [ … letter) that some installers and servers print.
pub fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\u{1b}' {
            if it.peek() == Some(&'[') {
                it.next();
                for d in it.by_ref() { if d.is_ascii_alphabetic() { break; } }
            }
            continue;
        }
        out.push(c);
    }
    out
}

/// Game servers print `Done (3.2s)! For help, type "help"`; Velocity prints `Done (1.84s)!`.
pub fn is_done_line(msg: &str) -> bool {
    msg.starts_with("Done (") && (msg.contains("For help, type") || msg.trim_end().ends_with(")!"))
}

/// Player name from "Name joined the game" / "Name left the game".
pub fn player_event(msg: &str) -> Option<(bool, String)> {
    let valid = |n: &str| (1..=17).contains(&n.len()) && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.');
    if let Some(n) = msg.strip_suffix(" joined the game") {
        return valid(n).then(|| (true, n.to_string()));
    }
    if let Some(n) = msg.strip_suffix(" left the game") {
        return valid(n).then(|| (false, n.to_string()));
    }
    None
}

/// First helpful line of a crash: the newest crash report's description, else the last
/// exception or error line in the log.
pub fn crash_summary(dir: &Path, log: &VecDeque<LogLine>, code: Option<i32>) -> String {
    let newest = std::fs::read_dir(dir.join("crash-reports")).ok().and_then(|rd| {
        rd.flatten().filter(|e| e.path().extension().is_some_and(|x| x == "txt"))
            .max_by_key(|e| e.metadata().and_then(|m| m.modified()).ok())
    });
    if let Some(e) = newest {
        let fresh = e.metadata().and_then(|m| m.modified()).ok()
            .and_then(|m| m.elapsed().ok()).is_some_and(|d| d < Duration::from_secs(300));
        if fresh {
            if let Ok(s) = std::fs::read_to_string(e.path()) {
                if let Some(l) = s.lines().find(|l| l.starts_with("Description:")) {
                    return format!("{} (crash report {})", l.trim(), e.file_name().to_string_lossy());
                }
            }
        }
    }
    // Only the last lines matter: older warnings (e.g. at startup) are usually unrelated.
    let tail: Vec<&LogLine> = log.iter().rev().filter(|l| !l.mine).take(40).collect();
    tail.iter().find(|l| l.lvl == "ERROR")
        .or_else(|| tail.iter().find(|l| l.msg.contains("Exception") || l.msg.contains("Error:")))
        .map(|l| l.msg.chars().take(300).collect())
        .unwrap_or_else(|| format!(
            "The server stopped unexpectedly{}. It didn't log an error, so it may have been ended by another program or by Windows.",
            code.map(|c| format!(" (exit code {c})")).unwrap_or_default()
        ))
}

impl Manager {
    pub fn new(sink: Arc<dyn Sink>) -> Self {
        let job = crate::platform::job::Job::new().map_err(|e| log::error!("job object: {e:?}")).ok();
        Self { inner: Mutex::new(HashMap::new()), sink, job }
    }

    fn rt(&self, id: &str) -> Arc<tokio::sync::Mutex<Rt>> {
        self.inner.lock().unwrap().entry(id.to_string()).or_insert_with(|| Arc::new(tokio::sync::Mutex::new(Rt::new()))).clone()
    }

    fn snap(id: &str, r: &Rt) -> Snapshot {
        Snapshot { id: id.into(), status: r.status, pid: r.pid, started_at: r.started_at, players: r.players.iter().cloned().collect(), crash: r.crash.clone(), stop_overdue: r.stop_overdue }
    }

    pub async fn snapshot(&self, id: &str) -> Snapshot { Self::snap(id, &*self.rt(id).lock().await) }

    /// Add an app message to a server's console (shown to the owner, not sent to the server).
    pub async fn note(&self, id: &str, msg: &str) {
        let rt = self.rt(id);
        let mut r = rt.lock().await;
        self.push(id, &mut r, vec![LogLine { t: now_hms(), lvl: "INFO".into(), msg: msg.into(), mine: true }]);
    }

    pub async fn log(&self, id: &str) -> Vec<LogLine> { self.rt(id).lock().await.log.iter().cloned().collect() }

    pub async fn any_active(&self) -> Vec<String> {
        let all: Vec<_> = self.inner.lock().unwrap().iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        let mut out = vec![];
        for (k, v) in all {
            if !matches!(v.lock().await.status, Status::Stopped | Status::Crashed) {
                out.push(k);
            }
        }
        out
    }

    fn push(&self, id: &str, r: &mut Rt, lines: Vec<LogLine>) {
        for l in &lines {
            r.log.push_back(l.clone());
            r.seq += 1;
        }
        while r.log.len() > LOG_KEEP {
            r.log.pop_front();
        }
        self.sink.lines(id, &lines);
    }

    pub async fn start(self: &Arc<Self>, id: &str, spec: LaunchSpec) -> Result<()> {
        let rt = self.rt(id);
        let mut r = rt.lock().await;
        if !matches!(r.status, Status::Stopped | Status::Crashed | Status::Restarting) {
            return Err(AppError::Busy("This server is already running.".into()));
        }
        let mut cmd = Command::new(&spec.program);
        cmd.args(&spec.args).current_dir(&spec.cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(false);
        #[cfg(windows)]
        cmd.creation_flags(crate::platform::CREATE_NO_WINDOW);
        let mut child = cmd.spawn().map_err(|e| AppError::Other(format!("Couldn't start the server: {e}")))?;
        let pid = child.id().unwrap_or(0);
        if let Some(j) = &self.job {
            if let Err(e) = j.assign(pid) {
                log::error!("assign to job failed: {e:?}");
            }
        }
        let start_time = crate::platform::process_start_time(pid).unwrap_or(0);
        let _ = atomic_write_json(&run_record_path(&spec.cwd), &RunRecord { pid, start_time });
        r.generation += 1;
        let gen = r.generation;
        r.status = if r.status == Status::Restarting { Status::Restarting } else { Status::Starting };
        r.pid = Some(pid);
        r.started_at = Some(time::OffsetDateTime::now_utc().unix_timestamp() as u64);
        r.stdin = child.stdin.take();
        r.players.clear();
        r.crash = None;
        r.expect_exit = false;
        r.stop_overdue = false;
        r.restart_with = None;
        r.probe = spec.probe;
        r.stop_cmd = spec.stop_cmd.clone();
        r.mspt = None;
        r.mspt_hist.clear();
        // Each start is a new console session; the previous one was saved when its process ended.
        r.log.clear();
        self.sink.cleared(id);
        let banner = LogLine { t: now_hms(), lvl: "INFO".into(), msg: format!("Starting server (process {pid})…"), mine: true };
        self.push(id, &mut r, vec![banner]);
        self.sink.status(&Self::snap(id, &r));
        drop(r);

        for (stream, is_err) in [(child.stdout.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>), false),
                                 (child.stderr.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>), true)] {
            let Some(stream) = stream else { continue };
            let me = self.clone();
            let id = id.to_string();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stream).lines();
                while let Ok(Some(raw)) = lines.next_line().await {
                    let l = parse_line(&raw, is_err);
                    let rt = me.rt(&id);
                    let mut r = rt.lock().await;
                    if r.generation != gen { break; }
                    if r.probe_until.is_some_and(|t| t > std::time::Instant::now()) && is_probe_line(&l.msg) {
                        if l.msg.contains("Unknown or incomplete command") { r.probe = false; }
                        if let Some(m) = parse_mspt(&l.msg) {
                            r.mspt = Some(m);
                            r.mspt_hist.push_back(m);
                            while r.mspt_hist.len() > 60 { r.mspt_hist.pop_front(); }
                        }
                        continue;
                    }
                    if r.pos_until.is_some_and(|t| t > std::time::Instant::now()) {
                        if let Some((name, a)) = parse_entity_answer(&l.msg) {
                            let at_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
                            if !name.is_empty() {
                                let e = r.live_pos.entry(name.clone()).or_insert(LivePos { name, pos: None, dim: None, at_ms });
                                e.at_ms = at_ms;
                                match a { EntityAnswer::Pos(p) => e.pos = Some(p), EntityAnswer::Dim(d) => e.dim = Some(d), EntityAnswer::NotFound => {} }
                            }
                            continue;
                        }
                    }
                    let mut changed = false;
                    if is_done_line(&l.msg) && matches!(r.status, Status::Starting | Status::Restarting) {
                        r.status = Status::Running;
                        changed = true;
                    }
                    if let Some((joined, n)) = player_event(&l.msg) {
                        if joined { r.players.insert(n); } else { r.live_pos.remove(&n); r.players.remove(&n); }
                        changed = true;
                    }
                    me.push(&id, &mut r, vec![l]);
                    if changed { me.sink.status(&Self::snap(&id, &r)); }
                }
            });
        }

        let me = self.clone();
        let id2 = id.to_string();
        let dir = spec.cwd.clone();
        tokio::spawn(async move {
            let code = child.wait().await.ok().and_then(|s| s.code());
            // Let readers drain the last lines first.
            tokio::time::sleep(Duration::from_millis(150)).await;
            let rt = me.rt(&id2);
            let mut r = rt.lock().await;
            if r.generation != gen { return; }
            let _ = std::fs::remove_file(run_record_path(&dir));
            let session_start = r.started_at.unwrap_or(0);
            r.stdin = None;
            r.pid = None;
            r.started_at = None;
            r.players.clear();
            r.stop_overdue = false;
            let restart = r.restart_with.take();
            let msg = format!("Server process ended{}.", code.map(|c| format!(" (exit code {c})")).unwrap_or_default());
            me.push(&id2, &mut r, vec![LogLine { t: now_hms(), lvl: "INFO".into(), msg, mine: true }]);
            if r.expect_exit {
                r.status = if restart.is_some() { Status::Restarting } else { Status::Stopped };
            } else {
                r.status = Status::Crashed;
                r.crash = Some(crash_summary(&dir, &r.log, code));
            }
            let ended = time::OffsetDateTime::now_utc().unix_timestamp() as u64;
            let lines: Vec<LogLine> = r.log.iter().cloned().collect();
            let meta = crate::sessions::SessionMeta {
                id: format!("{session_start}-{gen}"), started: session_start, ended, exit_code: code,
                crashed: r.status == Status::Crashed, crash: if r.status == Status::Crashed { r.crash.clone() } else { None },
                crash_report: crate::sessions::crash_report_since(&dir, session_start), lines: lines.len(),
            };
            if let Err(e) = crate::sessions::save(&dir, meta, &lines) { log::warn!("couldn't save console session: {e}"); }
            me.sink.status(&Self::snap(&id2, &r));
            drop(r);
            if let Some(spec) = restart {
                // `start` spawns this task, so call it through a boxed Send future to break the cycle.
                if let Err(e) = me.start_boxed(id2.clone(), spec).await {
                    let rt = me.rt(&id2);
                    let mut r = rt.lock().await;
                    r.status = Status::Crashed;
                    r.crash = Some(e.to_string());
                    me.sink.status(&Self::snap(&id2, &r));
                }
            }
        });
        Ok(())
    }

    fn start_boxed(self: &Arc<Self>, id: String, spec: LaunchSpec) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<()>> + Send>> {
        let me = self.clone();
        Box::pin(async move { me.start(&id, spec).await })
    }

    /// Ask the server to save and stop (`stop` command). Flags it overdue after STOP_TIMEOUT.
    pub async fn stop(self: &Arc<Self>, id: &str, restart_with: Option<LaunchSpec>) -> Result<()> {
        let rt = self.rt(id);
        let mut r = rt.lock().await;
        if !matches!(r.status, Status::Running | Status::Starting) {
            return Err(AppError::Busy("The server isn't running.".into()));
        }
        r.expect_exit = true;
        r.restart_with = restart_with;
        r.status = if r.restart_with.is_some() { Status::Restarting } else { Status::Stopping };
        let gen = r.generation;
        let cmd = format!("{}\n", r.stop_cmd);
        if let Some(stdin) = r.stdin.as_mut() {
            let _ = stdin.write_all(cmd.as_bytes()).await;
            let _ = stdin.flush().await;
        }
        self.sink.status(&Self::snap(id, &r));
        drop(r);
        let me = self.clone();
        let id = id.to_string();
        tokio::spawn(async move {
            tokio::time::sleep(STOP_TIMEOUT).await;
            let rt = me.rt(&id);
            let mut r = rt.lock().await;
            if r.generation == gen && r.pid.is_some() && r.expect_exit {
                r.stop_overdue = true;
                me.sink.status(&Self::snap(&id, &r));
            }
        });
        Ok(())
    }

    /// End the process immediately. Unsaved world changes since the last autosave are lost.
    pub async fn force_stop(&self, id: &str) -> Result<()> {
        let rt = self.rt(id);
        let mut r = rt.lock().await;
        let pid = r.pid.ok_or_else(|| AppError::Busy("The server isn't running.".into()))?;
        r.expect_exit = true;
        r.restart_with = None;
        r.status = Status::Stopping;
        self.sink.status(&Self::snap(id, &r));
        drop(r);
        if !crate::platform::kill_pid(pid) {
            return Err(AppError::Other("Windows wouldn't end the server process.".into()));
        }
        Ok(())
    }

    pub async fn send(&self, id: &str, text: &str) -> Result<()> {
        let text = text.trim();
        if text.is_empty() || text.len() > 1000 || text.contains(['\n', '\r', '\0']) {
            return Err(AppError::Invalid("Commands must be one line, up to 1000 characters.".into()));
        }
        let rt = self.rt(id);
        let mut r = rt.lock().await;
        if r.status != Status::Running {
            return Err(AppError::Busy("Start the server to send commands.".into()));
        }
        let cmd = text.strip_prefix('/').unwrap_or(text).to_string();
        let stdin = r.stdin.as_mut().ok_or_else(|| AppError::Busy("The server isn't accepting commands.".into()))?;
        stdin.write_all(format!("{cmd}\n").as_bytes()).await?;
        stdin.flush().await?;
        if cmd == "stop" {
            r.expect_exit = true;
            r.status = Status::Stopping;
            self.sink.status(&Self::snap(id, &r));
        }
        let echo = LogLine { t: now_hms(), lvl: "INFO".into(), msg: format!("> {text}"), mine: true };
        self.push(id, &mut r, vec![echo]);
        Ok(())
    }

    /// Ask a running server for its tick time without showing it in the console.
    pub async fn probe(&self, id: &str) {
        let rt = self.rt(id);
        let mut r = rt.lock().await;
        if r.status != Status::Running || !r.probe { return; }
        r.probe_until = Some(std::time::Instant::now() + Duration::from_secs(3));
        if let Some(stdin) = r.stdin.as_mut() {
            let _ = stdin.write_all(b"tick query\n").await;
            let _ = stdin.flush().await;
        }
    }

    /// World map: ask the running server where online players are. At most every 3 s and for
    /// up to 20 players; answers are read by the line reader and kept out of the console.
    /// Returns false when nothing was asked (not running, no players, or asked very recently).
    pub async fn poll_positions(&self, id: &str) -> bool {
        let rt = self.rt(id);
        let mut r = rt.lock().await;
        if r.status != Status::Running || r.players.is_empty() { return false; }
        let now = std::time::Instant::now();
        if r.pos_last.is_some_and(|t| now.duration_since(t) < Duration::from_secs(3)) { return false; }
        let names: Vec<String> = r.players.iter().filter(|n| pollable_name(n)).take(20).cloned().collect();
        if names.is_empty() { return false; }
        r.pos_last = Some(now);
        r.pos_until = Some(now + Duration::from_secs(4));
        let mut cmds = String::new();
        for n in &names { cmds.push_str(&format!("data get entity {n} Pos\ndata get entity {n} Dimension\n")); }
        if let Some(stdin) = r.stdin.as_mut() {
            let _ = stdin.write_all(cmds.as_bytes()).await;
            let _ = stdin.flush().await;
        }
        true
    }

    /// Last reported positions of players who are online now.
    pub async fn live_positions(&self, id: &str) -> Vec<LivePos> {
        let rt = self.rt(id);
        let r = rt.lock().await;
        if r.status != Status::Running { return vec![]; }
        r.players.iter().filter_map(|n| r.live_pos.get(n).cloned().or_else(|| Some(LivePos { name: n.clone(), pos: None, dim: None, at_ms: 0 }))).collect()
    }

    pub async fn tick(&self, id: &str) -> TickInfo {
        let r = self.rt(id).lock().await.clone_tick();
        r
    }

    /// Number of lines seen so far, to wait for lines after this point.
    pub async fn seq(&self, id: &str) -> u64 { self.rt(id).lock().await.seq }

    /// Wait for a console line after `since` matching `pred`. False on timeout or exit.
    pub async fn wait_for_line(&self, id: &str, since: u64, pred: impl Fn(&str) -> bool, timeout: Duration) -> bool {
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            {
                let rt = self.rt(id);
                let r = rt.lock().await;
                let first = r.seq - r.log.len() as u64;
                let skip = since.saturating_sub(first) as usize;
                if r.log.iter().skip(skip).any(|l| pred(&l.msg)) { return true; }
                if r.pid.is_none() { return false; }
            }
            if tokio::time::Instant::now() >= deadline { return false; }
            tokio::time::sleep(Duration::from_millis(150)).await;
        }
    }

    /// Console lines after `since` (message text only).
    pub async fn lines_since(&self, id: &str, since: u64) -> Vec<String> {
        let rt = self.rt(id);
        let r = rt.lock().await;
        let first = r.seq - r.log.len() as u64;
        r.log.iter().skip(since.saturating_sub(first) as usize).filter(|l| !l.mine).map(|l| l.msg.clone()).collect()
    }

    /// Send a command without echoing it (used by backups: save-off / save-all / save-on).
    pub async fn send_quiet(&self, id: &str, cmd: &str) -> Result<()> {
        let rt = self.rt(id);
        let mut r = rt.lock().await;
        let stdin = r.stdin.as_mut().ok_or_else(|| AppError::Busy("The server isn't running.".into()))?;
        stdin.write_all(format!("{cmd}\n").as_bytes()).await?;
        stdin.flush().await?;
        Ok(())
    }

    /// Wait until one server has exited, up to `timeout`.
    pub async fn wait_all_stopped_one(&self, id: &str, timeout: Duration) -> bool {
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            if self.rt(id).lock().await.pid.is_none() { return true; }
            if tokio::time::Instant::now() >= deadline { return false; }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }

    /// Wait until every server has exited, up to `timeout`.
    pub async fn wait_all_stopped(&self, timeout: Duration) -> bool {
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            if self.any_active().await.is_empty() { return true; }
            if tokio::time::Instant::now() >= deadline { return false; }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }
}

/// A server process from an earlier app session that is still running.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Leftover {
    pub server_id: String,
    pub pid: u32,
}

/// Check one server folder's run.json. Stale records (process gone, or PID reused by another
/// program) are deleted; a live match is reported.
pub fn check_leftover(server_id: &str, dir: &Path) -> Option<Leftover> {
    let p = run_record_path(dir);
    let rec: RunRecord = serde_json::from_slice(&std::fs::read(&p).ok()?).ok()?;
    let alive = crate::platform::process_start_time(rec.pid) == Some(rec.start_time)
        && crate::platform::process_name(rec.pid).is_some_and(|n| n.to_ascii_lowercase().starts_with("java"));
    if alive {
        Some(Leftover { server_id: server_id.into(), pid: rec.pid })
    } else {
        let _ = std::fs::remove_file(p);
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::mpsc;

    #[test]
    fn parses_vanilla_and_paper() {
        let v = parse_line("[12:00:01] [Server thread/WARN]: Can't keep up!", false);
        assert_eq!((v.t.as_str(), v.lvl.as_str(), v.msg.as_str()), ("12:00:01", "WARN", "Can't keep up!"));
        let p = parse_line("[12:00:02 INFO]: Done (3.1s)! For help, type \"help\"", false);
        assert_eq!(p.lvl, "INFO");
        assert!(is_done_line(&p.msg));
        let raw = parse_line("Exception in thread main", true);
        assert_eq!(raw.lvl, "WARN");
    }

    #[test]
    fn tick_query_parsing() {
        assert_eq!(parse_mspt("Average time per tick: 0.4ms (Target: 50.0ms)"), Some(0.4));
        assert_eq!(tps_from_mspt(25.0), 20.0);
        assert_eq!(tps_from_mspt(100.0), 10.0);
        assert!(is_probe_line("Target tick rate: 20.0 per second."));
        assert!(is_probe_line("System chat: Percentiles: P50: 0.1ms P95: 0.3ms P99: 389.1ms. Sample: 100"));
        assert_eq!(parse_mspt("System chat: Average time per tick: 4.1ms (Target: 50.0ms)"), Some(4.1));
        assert!(!is_probe_line("Sam joined the game"));
    }

    #[test]
    fn entity_answers_for_the_map() {
        assert_eq!(parse_entity_answer("Steve has the following entity data: [12.5d, 64.0d, -3.25d]"), Some(("Steve".into(), EntityAnswer::Pos([12.5, 64.0, -3.25]))));
        assert_eq!(parse_entity_answer("Alex_2 has the following entity data: \"minecraft:the_nether\""), Some(("Alex_2".into(), EntityAnswer::Dim("minecraft:the_nether".into()))));
        assert_eq!(parse_entity_answer("No entity was found").map(|x| x.1), Some(EntityAnswer::NotFound));
        // Exact line from a real Fabric 26.3 server (2026-11-28).
        assert_eq!(parse_entity_answer("System chat: MapTest has the following entity data: [0.5d, 100.0d, 0.5d]"), Some(("MapTest".into(), EntityAnswer::Pos([0.5, 100.0, 0.5]))));
        assert_eq!(parse_entity_answer("<Steve> Steve has the following entity data: [1d, 2d, 3d]"), None);
        assert_eq!(parse_entity_answer("Steve has the following entity data: [1d, 2d]"), None);
        assert_eq!(parse_entity_answer("Steve joined the game"), None);
        assert!(pollable_name("Steve_1") && !pollable_name(".BedrockGuy") && !pollable_name("a b") && !pollable_name("x;stop"));
    }

    #[test]
    fn players() {
        assert_eq!(player_event("Sam_1 joined the game"), Some((true, "Sam_1".into())));
        assert_eq!(player_event(".Tom left the game"), Some((false, ".Tom".into())));
        assert_eq!(player_event("<Sam> I joined the game"), None);
    }

    struct Chan(mpsc::UnboundedSender<Snapshot>);
    impl Sink for Chan {
        fn status(&self, s: &Snapshot) { let _ = self.0.send(s.clone()); }
        fn lines(&self, _: &str, _: &[LogLine]) {}
    }

    /// A stand-in server: prints the "Done" line, echoes commands, exits 0 on `stop`,
    /// exits 3 on `crash`, and ignores `stop` when started with `stubborn`.
    fn fake(dir: &Path, stubborn: bool) -> LaunchSpec {
        let stop = if stubborn { "'ignoring stop'" } else { "'Stopping server'; exit 0" };
        let script = format!(
            "Write-Output '[10:00:00] [Server thread/INFO]: Done (0.1s)! For help, type \"help\"'; \
             while(($l=[Console]::In.ReadLine()) -ne $null){{ if($l -eq 'stop'){{ {stop} }} elseif($l -eq 'crash'){{ exit 3 }} else {{ Write-Output \"[10:00:01] [Server thread/INFO]: $l joined the game\" }} }}"
        );
        LaunchSpec { program: "powershell.exe".into(), args: vec!["-NoProfile".into(), "-NonInteractive".into(), "-Command".into(), script], cwd: dir.into(), probe: false, stop_cmd: "stop".into() }
    }

    async fn wait_for(rx: &mut mpsc::UnboundedReceiver<Snapshot>, want: Status) -> Snapshot {
        tokio::time::timeout(Duration::from_secs(30), async {
            loop {
                let s = rx.recv().await.unwrap();
                if s.status == want { return s; }
            }
        }).await.expect("status not reached")
    }

    #[tokio::test]
    async fn start_command_graceful_stop() {
        let d = tempfile::tempdir().unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let m = Arc::new(Manager::new(Arc::new(Chan(tx))));
        m.start("a", fake(d.path(), false)).await.unwrap();
        assert!(run_record_path(d.path()).exists());
        wait_for(&mut rx, Status::Running).await;
        assert!(m.start("a", fake(d.path(), false)).await.is_err(), "no double start");
        m.send("a", "/Alex").await.unwrap();
        let s = tokio::time::timeout(Duration::from_secs(10), async { loop { let s = rx.recv().await.unwrap(); if !s.players.is_empty() { return s; } } }).await.unwrap();
        assert_eq!(s.players, vec!["Alex".to_string()]);
        assert!(m.send("a", "a\nb").await.is_err());
        m.stop("a", None).await.unwrap();
        wait_for(&mut rx, Status::Stopped).await;
        assert!(!run_record_path(d.path()).exists(), "run record removed");
    }

    #[tokio::test]
    async fn crash_is_detected() {
        let d = tempfile::tempdir().unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let m = Arc::new(Manager::new(Arc::new(Chan(tx))));
        m.start("c", fake(d.path(), false)).await.unwrap();
        wait_for(&mut rx, Status::Running).await;
        m.send("c", "crash").await.unwrap();
        let s = wait_for(&mut rx, Status::Crashed).await;
        assert!(s.crash.is_some());
    }

    #[tokio::test]
    async fn force_stop_stubborn_and_restart() {
        let d = tempfile::tempdir().unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let m = Arc::new(Manager::new(Arc::new(Chan(tx))));
        m.start("f", fake(d.path(), true)).await.unwrap();
        wait_for(&mut rx, Status::Running).await;
        m.stop("f", None).await.unwrap();
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert_eq!(m.snapshot("f").await.status, Status::Stopping, "still running: it ignored stop");
        m.force_stop("f").await.unwrap();
        wait_for(&mut rx, Status::Stopped).await;

        m.start("f", fake(d.path(), false)).await.unwrap();
        wait_for(&mut rx, Status::Running).await;
        m.stop("f", Some(fake(d.path(), false))).await.unwrap();
        wait_for(&mut rx, Status::Restarting).await;
        wait_for(&mut rx, Status::Running).await;
        m.stop("f", None).await.unwrap();
        assert!(m.wait_all_stopped(Duration::from_secs(20)).await);
    }

    #[test]
    fn crash_summary_ignores_old_lines() {
        let d = tempfile::tempdir().unwrap();
        let mut log: VecDeque<LogLine> = VecDeque::new();
        log.push_back(parse_line("[10:00:00 WARN]: com.sun.jna.platform.win32.Win32Exception: The parameter is incorrect.", false));
        for i in 0..50 { log.push_back(parse_line(&format!("[10:00:01 INFO]: line {i}"), false)); }
        assert!(crash_summary(d.path(), &log, Some(1)).contains("exit code 1"));
        log.push_back(parse_line("[10:00:02 ERROR]: Encountered an unexpected exception", false));
        assert_eq!(crash_summary(d.path(), &log, Some(1)), "Encountered an unexpected exception");
    }

    #[test]
    fn stale_run_record_is_cleared() {
        let d = tempfile::tempdir().unwrap();
        atomic_write_json(&run_record_path(d.path()), &RunRecord { pid: 999_999, start_time: 1 }).unwrap();
        assert_eq!(check_leftover("x", d.path()), None);
        assert!(!run_record_path(d.path()).exists());
    }
}
