//! server.properties editor: parse every line, explain known keys, validate changes,
//! and write them back with all other lines, comments, unknown keys and order unchanged.
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub key: String,
    pub value: String,
    pub label: String,
    pub help: String,
    pub group: String,
    /// toggle | number | select | text
    pub control: String,
    pub options: Vec<String>,
    pub min: Option<i64>,
    pub max: Option<i64>,
    pub default: Option<String>,
    pub restart: bool,
    pub known: bool,
}

struct Spec {
    key: &'static str,
    label: &'static str,
    help: &'static str,
    group: &'static str,
    control: &'static str,
    options: &'static [&'static str],
    min: i64,
    max: i64,
    default: &'static str,
}

#[allow(clippy::too_many_arguments)]
const fn s(key: &'static str, label: &'static str, help: &'static str, group: &'static str, control: &'static str, options: &'static [&'static str], min: i64, max: i64, default: &'static str) -> Spec {
    Spec { key, label, help, group, control, options, min, max, default }
}

/// Explanations for common vanilla keys. Anything not listed still shows, as a text field.
const SPECS: &[Spec] = &[
    s("motd", "Server list message", "The line players see under the server name in their server list.", "General", "text", &[], 0, 300, "A Minecraft Server"),
    s("max-players", "Player limit", "Most people who can be online at once.", "General", "number", &[], 1, 1000, "20"),
    s("gamemode", "Game mode", "Mode for new players.", "Gameplay", "select", &["survival", "creative", "adventure", "spectator"], 0, 0, "survival"),
    s("force-gamemode", "Force game mode", "Put players back into the default game mode every time they join.", "Gameplay", "toggle", &[], 0, 0, "false"),
    s("difficulty", "Difficulty", "How dangerous mobs are and whether hunger can kill.", "Gameplay", "select", &["peaceful", "easy", "normal", "hard"], 0, 0, "easy"),
    s("hardcore", "Hardcore", "One life: players become spectators when they die.", "Gameplay", "toggle", &[], 0, 0, "false"),
    s("pvp", "Players can hurt each other", "PvP: player-versus-player damage.", "Gameplay", "toggle", &[], 0, 0, "true"),
    s("allow-flight", "Allow flying", "Lets players fly in survival with mods or plugins without being kicked for cheating.", "Gameplay", "toggle", &[], 0, 0, "false"),
    s("spawn-monsters", "Monsters spawn", "Turn off for a world without hostile mobs.", "Gameplay", "toggle", &[], 0, 0, "true"),
    s("spawn-protection", "Spawn protection", "Radius in blocks around spawn that only operators can change. 0 turns it off.", "Gameplay", "number", &[], 0, 1000, "16"),
    s("view-distance", "View distance", "How far players can see, in chunks. Higher uses more memory and network.", "Performance", "number", &[], 3, 32, "10"),
    s("simulation-distance", "Simulation distance", "How far away crops grow and mobs move, in chunks. Lower saves CPU.", "Performance", "number", &[], 3, 32, "10"),
    s("white-list", "Whitelist", "Only players on the whitelist can join.", "Access", "toggle", &[], 0, 0, "false"),
    s("enforce-whitelist", "Kick non-whitelisted players", "When the whitelist is reloaded, kick online players who aren't on it.", "Access", "toggle", &[], 0, 0, "false"),
    s("online-mode", "Check accounts with Mojang", "Online mode. Turning this off lets anyone join with any name, including yours. Only turn off behind a proxy.", "Access", "toggle", &[], 0, 0, "true"),
    s("level-seed", "World seed", "Seed for a new world. Has no effect on a world that already exists.", "World", "text", &[], 0, 0, ""),
    s("level-name", "World folder", "Folder name of the world. Changing it makes or loads a different world.", "World", "text", &[], 0, 0, "world"),
    s("level-type", "World type", "Type for a new world.", "World", "select", &["minecraft:normal", "minecraft:flat", "minecraft:large_biomes", "minecraft:amplified"], 0, 0, "minecraft:normal"),
    s("generate-structures", "Generate structures", "Villages, temples and similar in new chunks.", "World", "toggle", &[], 0, 0, "true"),
    s("server-port", "Port", "Network port for Java players. Set by CubeDock; each server needs its own.", "Network", "number", &[], 1024, 65535, "25565"),
    s("enable-rcon", "Remote console (RCON)", "Remote admin access over the network. CubeDock keeps this off: it must never be reachable from the internet.", "Network", "toggle", &[], 0, 0, "false"),
];

fn spec(key: &str) -> Option<&'static Spec> { SPECS.iter().find(|s| s.key == key) }

/// Java .properties unescaping (\uXXXX, \t, \n, \\, \:, \=, \ ).
pub fn unescape(v: &str) -> String {
    let mut out = String::new();
    let mut it = v.chars().peekable();
    let mut pending_high: Option<u16> = None;
    while let Some(c) = it.next() {
        if c != '\\' { out.push(c); continue; }
        match it.next() {
            Some('u') => {
                let hex: String = (0..4).filter_map(|_| it.next()).collect();
                if let Ok(u) = u16::from_str_radix(&hex, 16) {
                    if (0xD800..0xDC00).contains(&u) { pending_high = Some(u); continue; }
                    if let Some(h) = pending_high.take() {
                        out.push_str(&String::from_utf16_lossy(&[h, u]));
                    } else {
                        out.push_str(&String::from_utf16_lossy(&[u]));
                    }
                }
            }
            Some('t') => out.push('\t'),
            Some('n') => out.push('\n'),
            Some('r') => out.push('\r'),
            Some(o) => out.push(o),
            None => {}
        }
    }
    out
}

/// key → raw value for every non-comment line, in file order.
pub fn parse(text: &str) -> Vec<(String, String)> {
    text.lines().filter_map(|line| {
        let t = line.trim_start();
        if t.is_empty() || t.starts_with('#') || t.starts_with('!') { return None; }
        let i = t.find(['=', ':']).unwrap_or(t.len());
        let k = t[..i].trim().to_string();
        let v = if i < t.len() { t[i + 1..].trim_start() } else { "" };
        Some((k, unescape(v)))
    }).collect()
}

pub fn entries(text: &str) -> Vec<Entry> {
    parse(text).into_iter().map(|(k, v)| match spec(&k) {
        Some(sp) => Entry {
            key: k, value: v, label: sp.label.into(), help: sp.help.into(), group: sp.group.into(), control: sp.control.into(),
            options: sp.options.iter().map(|x| x.to_string()).collect(),
            min: (sp.control == "number").then_some(sp.min), max: (sp.control == "number").then_some(sp.max),
            default: Some(sp.default.into()), restart: true, known: true,
        },
        None => {
            let control = if is_secret(&k) { "secret" } else if v == "true" || v == "false" { "toggle" } else if v.parse::<i64>().is_ok() { "number" } else { "text" };
            Entry { key: k.clone(), value: v, label: k, help: "No explanation available for this setting.".into(), group: "Other".into(), control: control.into(), options: vec![], min: None, max: None, default: None, restart: true, known: false }
        }
    }).collect()
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct Change { pub key: String, pub value: String }

/// Check proposed changes. `other_ports` are ports used by this app's other servers.
pub fn validate(current: &str, changes: &[Change], other_ports: &[u16]) -> Result<()> {
    let have: Vec<(String, String)> = parse(current);
    for c in changes {
        if !have.iter().any(|(k, _)| *k == c.key) {
            return Err(AppError::Invalid(format!("{} isn't in this file.", c.key)));
        }
        // The server list message may have two lines (one \n); everything else is one line.
        let two_lines = c.key == "motd" && c.value.matches('\n').count() <= 1 && !c.value.contains(['\r', '\0']);
        if (!two_lines && c.value.contains(['\n', '\r', '\0'])) || c.value.len() > 1000 {
            return Err(AppError::Invalid(format!("{}: one line, up to 1000 characters.", c.key)));
        }
        if let Some(msg) = unsafe_value(&c.key, &c.value) { return Err(AppError::Invalid(msg.into())); }
        if let Some(sp) = spec(&c.key) {
            match sp.control {
                "toggle" if c.value != "true" && c.value != "false" => return Err(AppError::Invalid(format!("{} must be on or off.", sp.label))),
                "number" => {
                    let n: i64 = c.value.parse().map_err(|_| AppError::Invalid(format!("{} must be a whole number.", sp.label)))?;
                    if n < sp.min || n > sp.max { return Err(AppError::Invalid(format!("{} must be {}–{}.", sp.label, sp.min, sp.max))); }
                }
                "select" if !sp.options.contains(&c.value.as_str()) => return Err(AppError::Invalid(format!("{}: choose one of the listed options.", sp.label))),
                "text" if sp.max > 0 && c.value.chars().count() as i64 > sp.max => return Err(AppError::Invalid(format!("{} can be up to {} characters.", sp.label, sp.max))),
                _ => {}
            }
        }
        if c.key == "server-port" {
            let p: u16 = c.value.parse().map_err(|_| AppError::Invalid("Port must be a number.".into()))?;
            if other_ports.contains(&p) { return Err(AppError::Invalid(format!("Port {p} is used by another of your servers."))); }
        }
    }
    Ok(())
}

/// Remote admin interfaces (RCON, and the management server in Minecraft 1.21.9+/26.x) must
/// never be reachable from the internet, so the app refuses to turn them on.
pub fn unsafe_value(key: &str, value: &str) -> Option<&'static str> {
    match (key, value) {
        ("enable-rcon", "true") => Some("CubeDock keeps RCON off so it can't be reached from the internet."),
        ("management-server-enabled", "true") => Some("CubeDock keeps the management server off so it can't be reached from the internet."),
        ("management-server-host", v) if !matches!(v, "localhost" | "127.0.0.1" | "") => Some("The management server may only listen on this PC (localhost)."),
        _ => None,
    }
}

pub fn is_secret(key: &str) -> bool { key.contains("secret") || key.contains("password") }

pub fn apply(current: &str, changes: &[Change]) -> String {
    let pairs: Vec<(&str, String)> = changes.iter().map(|c| (c.key.as_str(), c.value.clone())).collect();
    let out = crate::props::set_values(current, &pairs);
    // Keep the file's own line endings.
    if current.contains("\r\n") { out.replace('\n', "\r\n") } else { out }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "#Minecraft server properties\n#Thu Nov 26 18:36:30 CET 2026\naccepts-transfers=false\nmotd=Sam\\u0027s caf\\u00e9 \\: 1\nmax-players=10\nwhite-list=false\nsome-plugin-key=abc\nserver-port=25565\n";

    #[test]
    fn parses_and_unescapes() {
        let p = parse(SAMPLE);
        assert_eq!(p[1], ("motd".into(), "Sam's café : 1".into()));
        assert_eq!(unescape("\\ud83d\\ude42"), "🙂");
        let e = entries(SAMPLE);
        assert!(e.iter().any(|x| x.key == "some-plugin-key" && !x.known && x.control == "text"));
        assert!(e.iter().any(|x| x.key == "accepts-transfers" && x.control == "toggle"));
    }

    #[test]
    fn round_trip_keeps_everything_else() {
        let ch = vec![Change { key: "max-players".into(), value: "12".into() }, Change { key: "motd".into(), value: "Hi é".into() }];
        validate(SAMPLE, &ch, &[]).unwrap();
        let out = apply(SAMPLE, &ch);
        assert_eq!(out, SAMPLE.replace("max-players=10", "max-players=12").replace("motd=Sam\\u0027s caf\\u00e9 \\: 1", "motd=Hi \\u00e9"));
        // Reading back gives the new values.
        assert_eq!(parse(&out)[1].1, "Hi é");
        let crlf = SAMPLE.replace('\n', "\r\n");
        assert!(apply(&crlf, &ch).contains("max-players=12\r\n"));
    }

    #[test]
    fn validation() {
        let v = |k: &str, x: &str| validate(SAMPLE, &[Change { key: k.into(), value: x.into() }], &[25566]);
        assert!(v("max-players", "0").is_err());
        assert!(v("max-players", "abc").is_err());
        assert!(v("white-list", "yes").is_err());
        assert!(v("server-port", "25566").is_err(), "taken by another server");
        assert!(v("server-port", "25570").is_ok());
        assert!(v("not-there", "1").is_err());
        assert!(v("motd", "a\nb").is_ok(), "two lines allowed");
        assert!(v("motd", "a\nb\nc").is_err());
        assert!(v("level-name", "a\nb").is_err());
        assert!(validate("enable-rcon=false\n", &[Change { key: "enable-rcon".into(), value: "true".into() }], &[]).is_err());
        assert!(validate("management-server-enabled=false\n", &[Change { key: "management-server-enabled".into(), value: "true".into() }], &[]).is_err());
        assert!(validate("management-server-host=localhost\n", &[Change { key: "management-server-host".into(), value: "0.0.0.0".into() }], &[]).is_err());
        assert_eq!(entries("management-server-secret=abc\n")[0].control, "secret");
    }
}
