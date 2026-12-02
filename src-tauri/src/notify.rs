//! Notifications: Windows alerts, per server.
//!
//! Only these events exist: a player joined, a player left, the server crashed. Messages hold the
//! server's name, the player's name and the event, never IP addresses, paths or log text.
//!
//! Earlier versions could also post to a Discord webhook. That is gone; `forget_webhook` removes
//! any webhook URL an older version saved in Windows Credential Manager. Old `discord` fields in
//! instance files are ignored when loading and dropped on the next save.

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
}
impl Default for NotifySettings {
    fn default() -> Self { Self { windows: true, windows_events: Events::default() } }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Event { Join(String), Leave(String), Crash }

impl Event {
    pub fn wanted(&self, e: &Events) -> bool { match self { Event::Join(_) => e.joins, Event::Leave(_) => e.leaves, Event::Crash => e.crashes } }
    /// Plain text. Names are passed through `clean`.
    pub fn text(&self, server: &str) -> (String, String) {
        let s = clean(server);
        match self {
            Event::Join(p) => (format!("{} joined", clean(p)), format!("{} joined {s}.", clean(p))),
            Event::Leave(p) => (format!("{} left", clean(p)), format!("{} left {s}.", clean(p))),
            Event::Crash => (format!("{s} crashed"), format!("{s} stopped unexpectedly. Open CubeDock to see what happened.")),
        }
    }
}

/// Keep letters, digits, spaces and a few safe signs. Also cut length.
pub fn clean(s: &str) -> String {
    let t: String = s.chars().filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.' | '\'' | '(' | ')' | '!' | '?' | ',')).take(60).collect();
    let t = t.trim().to_string();
    if t.is_empty() { "A server".into() } else { t }
}

/// Delete a Discord webhook URL saved by an older version, if there is one.
pub fn forget_webhook(server_id: &str) {
    if let Ok(e) = keyring::Entry::new("ServerInstance.discord", server_id) { let _ = e.delete_credential(); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_are_plain() {
        assert_eq!(clean("@everyone"), "everyone");
        assert_eq!(clean("<@123> **x**"), "123 x");
        let (_, body) = Event::Join("Steve_1".into()).text("My @here server");
        assert!(!body.contains('@') && body.starts_with("Steve_1 joined"));
        assert_eq!(Event::Crash.text("S").1, "S stopped unexpectedly. Open CubeDock to see what happened.");
        let d = NotifySettings::default();
        assert!(d.windows && !Event::Leave("a".into()).wanted(&d.windows_events));
    }

    #[test]
    fn old_discord_fields_are_dropped() {
        let old = r#"{"windows":false,"windowsEvents":{"joins":true,"leaves":true,"crashes":true},"discord":true,"discordEvents":{"joins":true}}"#;
        let s: NotifySettings = serde_json::from_str(old).unwrap();
        assert!(!s.windows && s.windows_events.leaves);
        assert!(!serde_json::to_string(&s).unwrap().contains("discord"));
    }
}
