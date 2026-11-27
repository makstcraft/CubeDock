//! Notifications: Windows alerts and an optional Discord webhook, per server.
//!
//! Only these events exist: a player joined, a player left, the server crashed. Messages hold the
//! server's name, the player's name and the event, never IP addresses, paths or log text.
//! The webhook URL is a secret: it lives in Windows Credential Manager, is never written to
//! app files or logs, and the UI only sees whether one is saved.

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Events { pub joins: bool, pub leaves: bool, pub crashes: bool }
impl Default for Events { fn default() -> Self { Self { joins: true, leaves: false, crashes: true } } }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct NotifySettings {
    /// Windows alerts (on by default for joins and crashes).
    pub windows: bool,
    pub windows_events: Events,
    /// Discord: off until the owner saves a webhook and turns it on.
    pub discord: bool,
    pub discord_events: Events,
}
impl Default for NotifySettings {
    fn default() -> Self { Self { windows: true, windows_events: Events::default(), discord: false, discord_events: Events { joins: true, leaves: true, crashes: true } } }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Event { Join(String), Leave(String), Crash }

impl Event {
    pub fn wanted(&self, e: &Events) -> bool { match self { Event::Join(_) => e.joins, Event::Leave(_) => e.leaves, Event::Crash => e.crashes } }
    /// Plain text. Names are passed through `clean` so nothing can ping, link or format.
    pub fn text(&self, server: &str) -> (String, String) {
        let s = clean(server);
        match self {
            Event::Join(p) => (format!("{} joined", clean(p)), format!("{} joined {s}.", clean(p))),
            Event::Leave(p) => (format!("{} left", clean(p)), format!("{} left {s}.", clean(p))),
            Event::Crash => (format!("{s} crashed"), format!("{s} stopped unexpectedly. Open CubeDock to see what happened.")),
        }
    }
}

/// Keep letters, digits, spaces and a few safe signs; break up @ and markdown so Discord shows
/// text only. Also cut length.
pub fn clean(s: &str) -> String {
    let t: String = s.chars().filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.' | '\'' | '(' | ')' | '!' | '?' | ',')).take(60).collect();
    let t = t.trim().to_string();
    if t.is_empty() { "A server".into() } else { t }
}

/// Only official Discord webhook URLs: https://discord.com/api/webhooks/<id>/<token>.
pub fn valid_webhook(u: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(u.trim()) else { return false };
    let host_ok = matches!(url.host_str(), Some("discord.com" | "discordapp.com" | "ptb.discord.com" | "canary.discord.com"));
    let segs: Vec<&str> = url.path_segments().map(|s| s.collect()).unwrap_or_default();
    url.scheme() == "https" && host_ok && url.query().is_none() && url.fragment().is_none() && url.username().is_empty()
        && segs.len() == 4 && segs[0] == "api" && segs[1] == "webhooks" && segs[2].chars().all(|c| c.is_ascii_digit()) && !segs[2].is_empty()
        && !segs[3].is_empty() && segs[3].chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Discord message body: plain content, mentions fully blocked.
pub fn discord_body(content: &str) -> serde_json::Value {
    // Names like jeb_ would otherwise turn into italics.
    let content: String = content.chars().take(1900).flat_map(|c| if c == '_' { vec!['\\', '_'] } else { vec![c] }).collect();
    serde_json::json!({ "content": content, "username": "CubeDock", "allowed_mentions": { "parse": [] } })
}

// ---------- secret storage (Windows Credential Manager) ---------------------------------------

fn entry(server_id: &str) -> Option<keyring::Entry> { keyring::Entry::new("ServerInstance.discord", server_id).ok() }
pub fn webhook_get(server_id: &str) -> Option<String> { entry(server_id)?.get_password().ok() }
pub fn webhook_set(server_id: &str, url: &str) -> Result<(), String> {
    entry(server_id).ok_or("Windows Credential Manager isn't available.")?.set_password(url).map_err(|_| "Couldn't save it in Windows Credential Manager.".to_string())
}
pub fn webhook_clear(server_id: &str) { if let Some(e) = entry(server_id) { let _ = e.delete_credential(); } }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webhook_urls_are_checked() {
        assert!(valid_webhook("https://discord.com/api/webhooks/123456/abcDEF-_x"));
        assert!(!valid_webhook("http://discord.com/api/webhooks/123/abc"));
        assert!(!valid_webhook("https://evil.example/api/webhooks/123/abc"));
        assert!(!valid_webhook("https://discord.com.evil.example/api/webhooks/123/abc"));
        assert!(!valid_webhook("https://discord.com/api/webhooks/123/abc?wait=true"));
        assert!(!valid_webhook("https://user@discord.com/api/webhooks/123/abc"));
        assert!(!valid_webhook("https://discord.com/api/webhooks/abc/abc"));
    }

    #[test]
    fn messages_cant_ping_or_leak() {
        assert_eq!(clean("@everyone"), "everyone");
        assert_eq!(clean("<@123> **x**"), "123 x");
        let (_, body) = Event::Join("Steve_1".into()).text("My @here server");
        assert!(!body.contains('@') && body.starts_with("Steve_1 joined"));
        assert_eq!(discord_body("jeb_ joined")["content"], "jeb\\_ joined");
        assert_eq!(discord_body("hi")["allowed_mentions"]["parse"], serde_json::json!([]));
        assert_eq!(Event::Crash.text("S").1, "S stopped unexpectedly. Open CubeDock to see what happened.");
        let d = NotifySettings::default();
        assert!(!d.discord && d.windows && !Event::Leave("a".into()).wanted(&d.windows_events));
    }
}
