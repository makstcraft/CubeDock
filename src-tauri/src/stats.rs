//! Player stats. Two real sources, kept apart and labelled:
//! - App tracking: joins and leaves the app saw in the console (from `tracking_since` only).
//! - Minecraft's own statistics files: `<level>/players/stats/<uuid>.json` (26.x) or
//!   `<level>/stats/<uuid>.json` (older). The server writes them when it saves.
//!
//! Nothing is estimated. Values that don't exist are None ("Not available").

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const MAX_SESSIONS: usize = 200;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Session { pub join: u64, pub leave: Option<u64> }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tracked { pub name: String, pub first_seen: u64, pub last_seen: u64, pub sessions: Vec<Session>, pub play_secs: u64 }

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Store { pub tracking_since: Option<u64>, pub players: Vec<Tracked> }

impl Store {
    fn get(&mut self, name: &str, now: u64) -> &mut Tracked {
        if let Some(i) = self.players.iter().position(|p| p.name.eq_ignore_ascii_case(name)) { return &mut self.players[i]; }
        self.players.push(Tracked { name: name.into(), first_seen: now, last_seen: now, sessions: vec![], play_secs: 0 });
        self.players.last_mut().unwrap()
    }
    pub fn join(&mut self, name: &str, now: u64) {
        self.tracking_since.get_or_insert(now);
        let p = self.get(name, now);
        if p.sessions.last().is_some_and(|s| s.leave.is_none()) { return; }
        p.sessions.push(Session { join: now, leave: None });
        if p.sessions.len() > MAX_SESSIONS { p.sessions.remove(0); }
        p.last_seen = now;
    }
    pub fn leave(&mut self, name: &str, now: u64) {
        let p = self.get(name, now);
        if let Some(s) = p.sessions.last_mut().filter(|s| s.leave.is_none()) { s.leave = Some(now); p.play_secs += now.saturating_sub(s.join); }
        p.last_seen = now;
    }
    /// The server stopped: everyone still marked online left at `now`.
    pub fn close_all(&mut self, now: u64) {
        let open: Vec<String> = self.players.iter().filter(|p| p.sessions.last().is_some_and(|s| s.leave.is_none())).map(|p| p.name.clone()).collect();
        for n in open { self.leave(&n, now); }
    }
}

pub fn load(dir: &Path) -> Store { std::fs::read(dir.join(".si/stats.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default() }
pub fn save(dir: &Path, s: &Store) { let _ = std::fs::create_dir_all(dir.join(".si")); let _ = crate::fsx::atomic_write_json(&dir.join(".si/stats.json"), s); }

/// Minecraft's own numbers for one player.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Game { pub play_secs: Option<u64>, pub deaths: Option<u64>, pub mob_kills: Option<u64>, pub player_kills: Option<u64>, pub mined: Option<u64>, pub distance_cm: Option<u64>, pub updated: Option<u64> }

const DISTANCE: &[&str] = &["walk_one_cm", "sprint_one_cm", "crouch_one_cm", "swim_one_cm", "walk_under_water_one_cm", "walk_on_water_one_cm", "climb_one_cm", "fly_one_cm", "aviate_one_cm", "boat_one_cm", "horse_one_cm", "minecart_one_cm", "pig_one_cm", "strider_one_cm", "happy_ghast_one_cm", "nautilus_one_cm"];

/// Parse a vanilla stats file (format used since 1.13: {"stats": {"minecraft:custom": {...}}}).
pub fn parse_game(v: &serde_json::Value) -> Option<Game> {
    let stats = v.get("stats")?;
    let custom = stats.get("minecraft:custom");
    let c = |k: &str| custom.and_then(|m| m.get(format!("minecraft:{k}"))).and_then(|x| x.as_u64());
    let play_ticks = c("play_time").or_else(|| c("play_one_minute"));
    let dist: Vec<u64> = DISTANCE.iter().filter_map(|k| c(k)).collect();
    let mined = stats.get("minecraft:mined").and_then(|m| m.as_object()).map(|o| o.values().filter_map(|x| x.as_u64()).sum());
    Some(Game {
        play_secs: play_ticks.map(|t| t / 20), deaths: c("deaths").or(custom.map(|_| 0)), mob_kills: c("mob_kills").or(custom.map(|_| 0)),
        player_kills: c("player_kills").or(custom.map(|_| 0)), mined: mined.or(Some(0)), distance_cm: (!dist.is_empty()).then(|| dist.iter().sum()).or(custom.map(|_| 0)), updated: None,
    })
}

/// Folders where this world keeps stats files (both layouts, whichever exist).
pub fn stats_dirs(server: &Path, level: &str) -> Vec<PathBuf> {
    [server.join(level).join("players").join("stats"), server.join(level).join("stats")].into_iter().filter(|p| p.is_dir()).collect()
}

/// uuid → name from usercache.json (the server's own record).
pub fn usercache(server: &Path) -> Vec<(String, String)> {
    std::fs::read(server.join("usercache.json")).ok().and_then(|b| serde_json::from_slice::<Vec<serde_json::Value>>(&b).ok()).unwrap_or_default().iter()
        .filter_map(|v| Some((v.get("uuid")?.as_str()?.to_lowercase(), v.get("name")?.as_str()?.to_string()))).collect()
}

/// All players with a stats file: (uuid, name if known, stats).
pub fn read_world(server: &Path, level: &str) -> Vec<(String, Option<String>, Game)> {
    let names = usercache(server);
    let mut out: Vec<(String, Option<String>, Game)> = vec![];
    for d in stats_dirs(server, level) {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            let Some(uuid) = n.strip_suffix(".json").map(str::to_lowercase) else { continue };
            if uuid.len() != 36 || out.iter().any(|x| x.0 == uuid) { continue; }
            if e.metadata().map(|m| m.len()).unwrap_or(0) > 4_000_000 { continue; }
            let Some(mut g) = std::fs::read(e.path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).and_then(|v| parse_game(&v)) else { continue };
            g.updated = e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs());
            let name = names.iter().find(|(u, _)| *u == uuid).map(|x| x.1.clone());
            out.push((uuid, name, g));
        }
    }
    out
}

// ---------- companion plugin ----------------------------------------------------------------

pub const COMPANION_JAR: &[u8] = include_bytes!("../resources/ServerInstanceStats.jar");
pub const COMPANION_FILE: &str = "ServerInstanceStats.jar";

/// Tested with a real server: Paper only. Others show the in-game command as unavailable.
pub fn companion_supported(software: &str) -> Result<(), &'static str> {
    match software {
        "Paper" => Ok(()),
        "Purpur" | "Spigot" | "CraftBukkit" => Err("The in-game /stats command hasn’t been tested on this software yet."),
        "Folia" => Err("Folia runs players on separate threads; the /stats plugin isn’t made for that."),
        _ => Err("The in-game /stats command needs a Paper server."),
    }
}

/// `plugins/ServerInstanceStats/config.yml` content for the owner's switch.
pub fn companion_config(allow_others: bool) -> String {
    format!("# Managed by CubeDock. When false, players can only see their own stats with /stats.\nallow-view-others: {allow_others}\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tracks_sessions_and_closes_on_stop() {
        let mut s = Store::default();
        s.join("Steve", 100);
        s.join("steve", 105); // duplicate join line: ignored
        s.leave("Steve", 160);
        s.join("Alex", 200);
        s.close_all(260);
        assert_eq!(s.tracking_since, Some(100));
        let st = &s.players[0];
        assert_eq!((st.play_secs, st.sessions.len()), (60, 1));
        assert_eq!(s.players[1].play_secs, 60);
        assert!(s.players.iter().all(|p| p.sessions.iter().all(|x| x.leave.is_some())));
    }

    #[test]
    fn reads_vanilla_stats_and_never_invents() {
        let v = serde_json::json!({"stats": {"minecraft:custom": {"minecraft:play_time": 72000, "minecraft:deaths": 3, "minecraft:walk_one_cm": 1500, "minecraft:sprint_one_cm": 500},
            "minecraft:mined": {"minecraft:stone": 10, "minecraft:dirt": 5}}, "DataVersion": 4000});
        let g = parse_game(&v).unwrap();
        assert_eq!(g.play_secs, Some(3600));
        assert_eq!(g.deaths, Some(3));
        assert_eq!(g.mob_kills, Some(0), "a counter missing from an existing file means none yet");
        assert_eq!(g.mined, Some(15));
        assert_eq!(g.distance_cm, Some(2000));
        assert!(parse_game(&serde_json::json!({"x": 1})).is_none());
        let old = parse_game(&serde_json::json!({"stats": {"minecraft:custom": {"minecraft:play_one_minute": 40}}})).unwrap();
        assert_eq!(old.play_secs, Some(2));
    }

    #[test]
    fn companion_is_bundled() {
        assert!(COMPANION_JAR.starts_with(b"PK"));
        assert!(companion_supported("Paper").is_ok() && companion_supported("Fabric").is_err());
        assert_eq!(companion_config(false), "# Managed by CubeDock. When false, players can only see their own stats with /stats.\nallow-view-others: false\n");
    }
}
