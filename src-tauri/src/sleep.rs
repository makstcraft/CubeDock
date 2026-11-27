//! Auto-sleep: stop a server safely after a chosen time with nobody online. Off by default.
//! It only acts on the player count the app reads from the server's own join/leave lines since
//! it started, never while a backup, update or pre-generation runs, and never on a proxy.
//! Nothing wakes the server again: players can't join until it is started.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SleepSettings { pub enabled: bool, pub minutes: u32 }
impl Default for SleepSettings { fn default() -> Self { Self { enabled: false, minutes: 15 } } }

pub fn supported(software: &str) -> bool { software != "Velocity" }

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SleepState {
    pub enabled: bool,
    pub supported: bool,
    /// Unix seconds when the server became empty (None while players are on, or not running).
    pub idle_since: Option<i64>,
    /// Unix seconds when it will be stopped, if nothing changes.
    pub stops_at: Option<i64>,
    /// Why the countdown is paused.
    pub paused: Option<String>,
}

#[derive(Debug, PartialEq)]
pub enum Action { Nothing, Stop }

/// One tick of the decision. `running` means fully started (not starting/stopping).
pub fn decide(s: &SleepSettings, supported: bool, running: bool, players: usize, busy: Option<&str>, idle_since: Option<i64>, now: i64) -> (SleepState, Action) {
    let base = SleepState { enabled: s.enabled, supported, idle_since: None, stops_at: None, paused: None };
    if !s.enabled || !supported || !running || players > 0 { return (base, Action::Nothing); }
    let since = idle_since.unwrap_or(now);
    if let Some(b) = busy {
        // Busy work restarts the clock afterwards, so the full wait applies again.
        return (SleepState { idle_since: Some(now), paused: Some(b.to_string()), ..base }, Action::Nothing);
    }
    let stops = since + s.minutes as i64 * 60;
    let st = SleepState { idle_since: Some(since), stops_at: Some(stops), ..base };
    (st, if now >= stops { Action::Stop } else { Action::Nothing })
}

#[cfg(test)]
mod tests {
    use super::*;
    const ON: SleepSettings = SleepSettings { enabled: true, minutes: 10 };

    #[test]
    fn counts_down_only_when_empty_and_free() {
        assert_eq!(decide(&SleepSettings::default(), true, true, 0, None, Some(0), 10_000).1, Action::Nothing, "off by default");
        assert_eq!(decide(&ON, false, true, 0, None, Some(0), 10_000).1, Action::Nothing, "proxy");
        assert_eq!(decide(&ON, true, false, 0, None, Some(0), 10_000).1, Action::Nothing, "not running");
        let (s, a) = decide(&ON, true, true, 1, None, Some(0), 10_000);
        assert_eq!((s.idle_since, a), (None, Action::Nothing), "players online reset the clock");
        let (s, a) = decide(&ON, true, true, 0, None, None, 1000);
        assert_eq!((s.idle_since, s.stops_at, a), (Some(1000), Some(1600), Action::Nothing));
        assert_eq!(decide(&ON, true, true, 0, None, Some(1000), 1599).1, Action::Nothing);
        assert_eq!(decide(&ON, true, true, 0, None, Some(1000), 1600).1, Action::Stop);
        let (s, a) = decide(&ON, true, true, 0, Some("A backup is running"), Some(1000), 5000);
        assert_eq!((s.idle_since, a, s.paused.is_some()), (Some(5000), Action::Nothing, true), "busy pauses and restarts the wait");
    }
}
