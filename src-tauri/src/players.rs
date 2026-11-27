//! Whitelist, operators and bans. Names are resolved to the UUID the server will check:
//! - online-mode Java: Mojang profile API
//! - offline-mode Java: the same name-based UUID the server computes ("OfflinePlayer:<name>")
//! - Bedrock (names starting with "."): Floodgate's UUID made from the Xbox XUID (GeyserMC API)
use crate::error::{AppError, Result};
use crate::fsx::atomic_write_json;
use crate::http::Http;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::time::Duration;

pub const BEDROCK_PREFIX: char = '.';

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Profile { pub uuid: String, pub name: String }

pub fn valid_name(n: &str) -> bool {
    let (body, bedrock) = match n.strip_prefix(BEDROCK_PREFIX) { Some(b) => (b, true), None => (n, false) };
    if bedrock {
        // Xbox gamertags: up to 16 characters, letters, digits and spaces (Floodgate replaces spaces with _).
        (1..=16).contains(&body.chars().count()) && body.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == ' ')
    } else {
        (3..=16).contains(&body.len()) && body.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    }
}

fn dashed(hex32: &str) -> String {
    let h = hex32.to_ascii_lowercase();
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
}

/// Same as Java's UUID.nameUUIDFromBytes("OfflinePlayer:" + name).
pub fn offline_uuid(name: &str) -> String {
    use md5::Digest;
    let mut b: [u8; 16] = md5::Md5::digest(format!("OfflinePlayer:{name}").as_bytes()).into();
    b[6] = (b[6] & 0x0f) | 0x30;
    b[8] = (b[8] & 0x3f) | 0x80;
    dashed(&hex::encode(b))
}

/// Floodgate UUID: 0 in the high 64 bits, the XUID in the low 64 bits.
pub fn floodgate_uuid(xuid: u64) -> String { dashed(&format!("{:016x}{:016x}", 0u64, xuid)) }

pub async fn resolve(http: &Http, name: &str, online_mode: bool) -> Result<Profile> {
    if !valid_name(name) {
        return Err(AppError::Invalid("Java names are 3–16 letters, numbers or _. Bedrock names start with a dot.".into()));
    }
    if let Some(tag) = name.strip_prefix(BEDROCK_PREFIX) {
        let v = http.get_json(&format!("https://api.geysermc.org/v2/xbox/xuid/{}", urlencode(tag)), Duration::from_secs(24 * 3600)).await
            .map_err(|_| AppError::NotFound(format!("Couldn't find the Xbox gamertag \"{tag}\". Check the spelling.")))?;
        let xuid = v.get("xuid").and_then(|x| x.as_u64().or_else(|| x.as_str().and_then(|s| s.parse().ok())))
            .ok_or_else(|| AppError::NotFound(format!("Couldn't find the Xbox gamertag \"{tag}\".")))?;
        return Ok(Profile { uuid: floodgate_uuid(xuid), name: format!("{BEDROCK_PREFIX}{}", tag.replace(' ', "_")) });
    }
    if !online_mode {
        return Ok(Profile { uuid: offline_uuid(name), name: name.into() });
    }
    let v = http.get_json(&format!("https://api.mojang.com/users/profiles/minecraft/{name}"), Duration::from_secs(24 * 3600)).await
        .map_err(|e| match e {
            AppError::Network { detail, .. } if detail.contains("404") => AppError::NotFound(format!("No Minecraft account is called \"{name}\". Check the spelling.")),
            other => other,
        })?;
    let id = v.get("id").and_then(Value::as_str).filter(|s| s.len() == 32).ok_or_else(|| AppError::NotFound(format!("No Minecraft account is called \"{name}\".")))?;
    let real = v.get("name").and_then(Value::as_str).unwrap_or(name);
    Ok(Profile { uuid: dashed(id), name: real.into() })
}

fn urlencode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b == b'_' { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

// ---------- list files ------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerRow {
    pub name: String,
    pub uuid: Option<String>,
    pub whitelisted: bool,
    pub op: bool,
    pub banned: bool,
    pub ban_reason: Option<String>,
    pub online: bool,
    pub platform: String,
}

fn read_list(dir: &Path, file: &str) -> Vec<Value> {
    std::fs::read(dir.join(file)).ok().and_then(|b| serde_json::from_slice::<Vec<Value>>(&b).ok()).unwrap_or_default()
}
fn name_of(v: &Value) -> Option<String> { v.get("name").and_then(Value::as_str).map(String::from) }
fn uuid_of(v: &Value) -> Option<String> { v.get("uuid").and_then(Value::as_str).map(String::from) }

pub fn rows(dir: &Path, online: &[String]) -> Vec<PlayerRow> {
    let wl = read_list(dir, "whitelist.json");
    let ops = read_list(dir, "ops.json");
    let bans = read_list(dir, "banned-players.json");
    let mut names: Vec<(String, Option<String>)> = vec![];
    for v in wl.iter().chain(&ops).chain(&bans) {
        if let Some(n) = name_of(v) {
            if !names.iter().any(|(x, _)| x.eq_ignore_ascii_case(&n)) { names.push((n, uuid_of(v))); }
        }
    }
    for n in online {
        if !names.iter().any(|(x, _)| x.eq_ignore_ascii_case(n)) { names.push((n.clone(), None)); }
    }
    let has = |l: &[Value], n: &str| l.iter().any(|v| name_of(v).is_some_and(|x| x.eq_ignore_ascii_case(n)));
    names.into_iter().map(|(n, uuid)| PlayerRow {
        whitelisted: has(&wl, &n), op: has(&ops, &n), banned: has(&bans, &n),
        ban_reason: bans.iter().find(|v| name_of(v).is_some_and(|x| x.eq_ignore_ascii_case(&n))).and_then(|v| v.get("reason").and_then(Value::as_str).map(String::from)),
        online: online.iter().any(|o| o.eq_ignore_ascii_case(&n)),
        platform: if n.starts_with(BEDROCK_PREFIX) { "Bedrock".into() } else { "Java".into() },
        name: n, uuid,
    }).collect()
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Action { WhitelistAdd, WhitelistRemove, Op, Deop, Ban, Unban, Kick }

/// The console command for an action while the server runs (the server then saves its own files).
pub fn command(a: Action, name: &str) -> Option<String> {
    Some(match a {
        Action::WhitelistAdd => format!("whitelist add {name}"),
        Action::WhitelistRemove => format!("whitelist remove {name}"),
        Action::Op => format!("op {name}"),
        Action::Deop => format!("deop {name}"),
        Action::Ban => format!("ban {name}"),
        Action::Unban => format!("pardon {name}"),
        Action::Kick => format!("kick {name}"),
    })
}

/// Edit the JSON list files directly while the server is stopped.
pub fn apply_offline(dir: &Path, a: Action, p: &Profile) -> Result<()> {
    let edit = |file: &str, add: Option<Value>| -> Result<()> {
        let mut l = read_list(dir, file);
        l.retain(|v| !(uuid_of(v).is_some_and(|u| u.eq_ignore_ascii_case(&p.uuid)) || name_of(v).is_some_and(|n| n.eq_ignore_ascii_case(&p.name))));
        if let Some(x) = add { l.push(x); }
        atomic_write_json(&dir.join(file), &l)
    };
    let now = time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc());
    let stamp = now.format(time::macros::format_description!("[year]-[month]-[day] [hour]:[minute]:[second] [offset_hour sign:mandatory][offset_minute]")).unwrap_or_default();
    match a {
        Action::WhitelistAdd => edit("whitelist.json", Some(serde_json::json!({"uuid": p.uuid, "name": p.name}))),
        Action::WhitelistRemove => edit("whitelist.json", None),
        Action::Op => edit("ops.json", Some(serde_json::json!({"uuid": p.uuid, "name": p.name, "level": 4, "bypassesPlayerLimit": false}))),
        Action::Deop => edit("ops.json", None),
        Action::Ban => {
            edit("ops.json", None)?;
            edit("banned-players.json", Some(serde_json::json!({"uuid": p.uuid, "name": p.name, "created": stamp, "source": "CubeDock", "expires": "forever", "reason": "Banned by an operator."})))
        }
        Action::Unban => edit("banned-players.json", None),
        Action::Kick => Err(AppError::Busy("Kicking only works while the server is running.".into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_uuid_matches_java() {
        // Known value of UUID.nameUUIDFromBytes("OfflinePlayer:Notch").
        assert_eq!(offline_uuid("Notch"), "b50ad385-829d-3141-a216-7e7d7539ba7f");
    }

    #[test]
    fn floodgate() {
        assert_eq!(floodgate_uuid(2535453759792258), "00000000-0000-0000-0009-01fb54b26482");
    }

    #[test]
    fn names() {
        assert!(valid_name("Sam_1") && valid_name(".Tom On Switch") && !valid_name("ab") && !valid_name("bad-name") && !valid_name("."));
    }

    #[test]
    fn offline_lists_round_trip() {
        let d = tempfile::tempdir().unwrap();
        let p = Profile { uuid: offline_uuid("Sam"), name: "Sam".into() };
        apply_offline(d.path(), Action::WhitelistAdd, &p).unwrap();
        apply_offline(d.path(), Action::WhitelistAdd, &p).unwrap();
        apply_offline(d.path(), Action::Op, &p).unwrap();
        let r = rows(d.path(), &["Alex".into()]);
        assert_eq!(r.len(), 2);
        assert!(r[0].whitelisted && r[0].op && !r[0].banned);
        assert!(r[1].online && !r[1].whitelisted);
        apply_offline(d.path(), Action::Ban, &p).unwrap();
        let r = rows(d.path(), &[]);
        assert!(r[0].banned && !r[0].op);
        apply_offline(d.path(), Action::Unban, &p).unwrap();
        assert!(!rows(d.path(), &[])[0].banned);
        assert!(apply_offline(d.path(), Action::Kick, &p).is_err());
    }
}
