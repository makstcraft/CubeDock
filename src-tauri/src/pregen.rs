//! Built-in world pre-generator, powered by Chunky (GPL-3.0, by pop4959). The app installs the
//! official Chunky build after the owner confirms, then drives it with its own console commands
//! and reads its own progress lines. Nothing here generates chunks itself.

use serde::{Deserialize, Serialize};
use std::path::Path;

pub const CHUNKY_PROJECT: &str = "fALzjamp";

/// Software Chunky has an official build for, and how it names worlds.
pub fn naming(software: &str) -> Option<Naming> {
    match software {
        "Paper" | "Purpur" | "Folia" | "Spigot" | "CraftBukkit" => Some(Naming::Bukkit),
        "Fabric" | "Forge" | "NeoForge" => Some(Naming::Keys),
        _ => None,
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Naming { Bukkit, Keys }

pub fn unsupported_reason(software: &str) -> &'static str {
    match software {
        "Velocity" => "Velocity is a proxy and has no world to pre-generate.",
        "Vanilla" => "Plain Vanilla can't load add-ons, and Chunky needs to be added to the server.",
        "Quilt" => "Chunky publishes no Quilt build, so this hasn't been tested on Quilt.",
        _ => "Chunky has no official build for this server software.",
    }
}

/// Chunky's world name for a dimension of world `level`.
pub fn world_name(n: Naming, level: &str, dim: &str) -> Option<String> {
    Some(match (n, dim) {
        (Naming::Bukkit, "overworld") => level.to_string(),
        (Naming::Bukkit, "nether") => format!("{level}_nether"),
        (Naming::Bukkit, "end") => format!("{level}_the_end"),
        (Naming::Keys, "overworld") => "minecraft:overworld".into(),
        (Naming::Keys, "nether") => "minecraft:the_nether".into(),
        (Naming::Keys, "end") => "minecraft:the_end".into(),
        _ => return None,
    })
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Job { pub world: String, pub dim: String, pub shape: String, pub cx: i64, pub cz: i64, pub radius: u32 }

/// Chunks inside the selection (Chunky counts whole chunks of 16×16 blocks).
pub fn chunk_count(shape: &str, radius: u32) -> u64 {
    let r = radius as f64 / 16.0;
    if shape == "circle" { (std::f64::consts::PI * r * r).ceil() as u64 } else { ((2.0 * r).ceil() as u64).pow(2) }
}

/// Rough disk use: region files typically hold 3–10 KB per generated chunk.
pub fn estimate_bytes(chunks: u64) -> (u64, u64) { (chunks * 3_000, chunks * 10_000) }

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub world: String, pub chunks: u64, pub percent: f64, pub eta_secs: Option<u64>, pub rate: Option<f64>,
    /// Chunk Chunky last reported ("Current: x, z", chunk coordinates). Its own report, not a guess.
    pub current: Option<[i64; 2]>,
}

#[derive(Debug, PartialEq)]
pub enum Event { Update(Progress), Done(Progress), Started(String), Paused(String), Continued(String), Cancelled(String), Stopped(String), AlreadyStarted, Confirm(String), NoTasks, WorldSet(String) }

fn num(s: &str) -> Option<f64> { s.trim().replace(',', "").parse().ok() }

/// Read one console line from Chunky (English messages from its en.json).
pub fn parse(line: &str) -> Option<Event> {
    let l = line.trim();
    let l = l.strip_prefix("[Chunky]").map(str::trim).unwrap_or(l);
    if let Some(rest) = l.strip_prefix("Task running for ") {
        let (world, rest) = rest.split_once(". Processed: ")?;
        let (chunks, rest) = rest.split_once(" chunks (")?;
        let (pct, rest) = rest.split_once("%), ETA: ")?;
        let (eta, rest) = rest.split_once(", Rate: ")?;
        let rate = rest.split_once(" cps").map(|x| x.0);
        let current = rest.split_once("Current: ").and_then(|(_, c)| {
            let (x, z) = c.split_once(',')?;
            Some([x.trim().parse().ok()?, z.trim().trim_end_matches('.').parse().ok()?])
        });
        let e: Vec<u64> = eta.split(':').filter_map(|x| x.trim().parse().ok()).collect();
        let eta_secs = (e.len() == 3).then(|| e[0] * 3600 + e[1] * 60 + e[2]);
        return Some(Event::Update(Progress { world: world.into(), chunks: num(chunks)? as u64, percent: num(pct)?, eta_secs, rate: rate.and_then(num), current }));
    }
    if let Some(rest) = l.strip_prefix("Task finished for ") {
        let (world, rest) = rest.split_once(". Processed: ")?;
        let (chunks, rest) = rest.split_once(" chunks (")?;
        let pct = rest.split_once('%').map(|x| x.0).and_then(num).unwrap_or(100.0);
        return Some(Event::Done(Progress { world: world.into(), chunks: num(chunks)? as u64, percent: pct, eta_secs: Some(0), rate: None, current: None }));
    }
    let tail = |p: &str| l.strip_prefix(p).map(|r| r.trim_end_matches(['.', '!']).to_string());
    if let Some(w) = tail("World changed to ") { return Some(Event::WorldSet(w)); }
    if let Some(r) = l.strip_prefix("Task started in ") { return Some(Event::Started(r.split(" for the ").next()?.to_string())); }
    if let Some(w) = tail("Task paused for ") { return Some(Event::Paused(w)); }
    if let Some(w) = tail("Task continuing for ") { return Some(Event::Continued(w)); }
    if let Some(w) = tail("Task cancelled for ") { return Some(Event::Cancelled(w)); }
    if let Some(w) = tail("Task stopped for ") { return Some(Event::Stopped(w)); }
    if l.starts_with("A task was already started for this world") || l.starts_with("Task already started for ") { return Some(Event::AlreadyStarted); }
    if l.contains("If you are sure you want to cancel, type '") {
        let t = l.split("type '").nth(1)?.split('\'').next()?.trim_start_matches('/').to_string();
        if t.starts_with("chunky ") && t.len() < 40 { return Some(Event::Confirm(t)); }
    }
    if matches!(l, "No tasks running." | "No tasks to pause." | "No tasks to continue." | "No tasks to cancel.") { return Some(Event::NoTasks); }
    None
}

/// What the app remembers so a task can be continued after a server or app restart.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Saved { pub job: Option<Job>, pub active: bool, pub paused: bool }

/// One real progress report from Chunky, as received (never interpolated).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Sample { pub t: u64, pub pct: f64, pub chunks: u64, pub rate: Option<f64> }

/// A state change on the job's timeline. Kinds: started, paused, continued, stopped (Chunky
/// stopped with the server), offline (server not running), cancelled, done, failed.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Mark { pub t: u64, pub kind: String }

/// Progress history of the current job, kept across app and server restarts.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct History { pub world: String, pub samples: Vec<Sample>, pub marks: Vec<Mark> }

pub const MAX_SAMPLES: usize = 4000;

impl History {
    /// Add a report. Reports closer than 2 s are skipped; when full, every second old sample is
    /// dropped (thinning, not averaging, so every point left is a real report).
    pub fn push(&mut self, s: Sample) {
        if self.samples.last().is_some_and(|l| s.t < l.t + 2) { return; }
        if self.samples.len() >= MAX_SAMPLES {
            let half = self.samples.len() / 2;
            let mut i = 0;
            self.samples.retain(|_| { i += 1; i > half || i % 2 == 0 });
        }
        self.samples.push(s);
    }
    pub fn mark(&mut self, t: u64, kind: &str) {
        if self.marks.last().is_some_and(|m| m.kind == kind) { return; }
        if self.marks.len() > 500 { self.marks.remove(0); }
        self.marks.push(Mark { t, kind: kind.into() });
    }
}

pub fn now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }
pub fn load_history(server: &Path) -> History { std::fs::read(server.join(".si/pregen-history.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }
pub fn save_history(server: &Path, h: &History) { let _ = std::fs::create_dir_all(server.join(".si")); let _ = crate::fsx::atomic_write_json(&server.join(".si/pregen-history.json"), h); }

/// What to do when Chunky answers "No tasks …". `waiting` is the app's live status.
/// Returns the new status, or None when the reply wasn't about something the app asked.
pub fn on_no_tasks(waiting: &str, saved_active: bool) -> Option<&'static str> {
    match waiting {
        "cancelling" => Some("cancelled"),
        "starting" | "continuing" | "saved" => Some("failed"),
        _ if saved_active => Some("failed"),
        _ => None,
    }
}

pub fn load(server: &Path) -> Saved { std::fs::read(server.join(".si/pregen.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }
pub fn save(server: &Path, s: &Saved) { let _ = std::fs::create_dir_all(server.join(".si")); let _ = crate::fsx::atomic_write_json(&server.join(".si/pregen.json"), s); }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_chunky_lines() {
        let u = parse("[12:00:01] [Server thread/INFO]: [Chunky] Task running for world. Processed: 1,234 chunks (12.34%), ETA: 0:01:23, Rate: 45.6 cps, Current: 3, -4");
        assert_eq!(u, None, "only the message part is parsed");
        let u = parse("[Chunky] Task running for world_nether. Processed: 1234 chunks (12.34%), ETA: 0:01:23, Rate: 45.6 cps, Current: 3, -4").unwrap();
        assert_eq!(u, Event::Update(Progress { world: "world_nether".into(), chunks: 1234, percent: 12.34, eta_secs: Some(83), rate: Some(45.6), current: Some([3, -4]) }));
        assert!(matches!(parse("Task finished for minecraft:overworld. Processed: 900 chunks (100.00%), Total time: 0:00:20"), Some(Event::Done(p)) if p.chunks == 900));
        assert_eq!(parse("Task paused for world."), Some(Event::Paused("world".into())));
        assert_eq!(parse("Cancelled tasks cannot be continued. If you are sure you want to cancel, type '/chunky confirm'."), Some(Event::Confirm("chunky confirm".into())));
        assert_eq!(parse("Cancelled tasks cannot be continued. If you are sure you want to cancel, type 'op Steve'."), None, "only chunky commands are echoed back");
        assert_eq!(parse("No tasks running."), Some(Event::NoTasks));
        // Paper 26.x: Chunky names the world by its dimension key, not the folder.
        assert_eq!(parse("[Chunky] World changed to minecraft:overworld."), Some(Event::WorldSet("minecraft:overworld".into())));
    }

    #[test]
    fn history_keeps_real_points_only() {
        let mut h = History::default();
        h.push(Sample { t: 10, pct: 1.0, chunks: 10, rate: Some(5.0) });
        h.push(Sample { t: 11, pct: 1.1, chunks: 11, rate: Some(5.0) });
        assert_eq!(h.samples.len(), 1, "reports under 2 s apart are skipped");
        for i in 0..(MAX_SAMPLES as u64 + 10) { h.push(Sample { t: 20 + i * 2, pct: i as f64, chunks: i, rate: None }); }
        assert!(h.samples.len() <= MAX_SAMPLES);
        let last = h.samples.last().unwrap();
        assert_eq!(last.chunks, MAX_SAMPLES as u64 + 9, "newest report kept as is");
        assert!(h.samples.windows(2).all(|w| w[0].t < w[1].t));
        h.mark(1, "paused"); h.mark(2, "paused"); h.mark(3, "continued");
        assert_eq!(h.marks.len(), 2);
    }

    #[test]
    fn no_tasks_clears_only_what_the_app_asked() {
        assert_eq!(on_no_tasks("cancelling", true), Some("cancelled"));
        assert_eq!(on_no_tasks("continuing", true), Some("failed"));
        assert_eq!(on_no_tasks("saved", false), Some("failed"));
        assert_eq!(on_no_tasks("running", true), Some("failed"));
        assert_eq!(on_no_tasks("idle", false), None);
        assert_eq!(on_no_tasks("done", false), None);
    }

    #[test]
    fn names_counts_estimates() {
        assert_eq!(world_name(Naming::Bukkit, "world", "nether").unwrap(), "world_nether");
        assert_eq!(world_name(Naming::Keys, "world", "end").unwrap(), "minecraft:the_end");
        assert_eq!(chunk_count("square", 160), 400);
        assert_eq!(chunk_count("circle", 160), 315);
        assert!(naming("Vanilla").is_none() && naming("Velocity").is_none() && naming("Folia").is_some());
    }
}
