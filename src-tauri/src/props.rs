//! Minimal server.properties handling for Phase 1: write new keys or update existing ones
//! while keeping every other line, comment and order untouched. (Full editor: Phase 2.)

/// Java .properties escaping for values: backslash, leading spaces, line breaks and
/// non-ASCII characters (written as \uXXXX, which Minecraft reads back correctly).
pub fn escape_value(v: &str) -> String {
    let mut out = String::new();
    for (i, c) in v.chars().enumerate() {
        match c {
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            ' ' if i == 0 => out.push_str("\\ "),
            c if (c as u32) < 0x20 || (c as u32) > 0x7e => {
                let mut b = [0u16; 2];
                for u in c.encode_utf16(&mut b) {
                    out.push_str(&format!("\\u{:04x}", u));
                }
            }
            c => out.push(c),
        }
    }
    out
}

/// Set `pairs` in `text`, replacing values in place and appending missing keys at the end.
pub fn set_values(text: &str, pairs: &[(&str, String)]) -> String {
    let mut done = vec![false; pairs.len()];
    let mut out: Vec<String> = text
        .lines()
        .map(|line| {
            let t = line.trim_start();
            if t.starts_with('#') || t.starts_with('!') {
                return line.to_string();
            }
            let key = t.split(['=', ':']).next().unwrap_or("").trim();
            match pairs.iter().position(|(k, _)| *k == key) {
                Some(i) => {
                    done[i] = true;
                    format!("{}={}", key, escape_value(&pairs[i].1))
                }
                None => line.to_string(),
            }
        })
        .collect();
    for (i, (k, v)) in pairs.iter().enumerate() {
        if !done[i] {
            out.push(format!("{}={}", k, escape_value(v)));
        }
    }
    let mut s = out.join("\n");
    s.push('\n');
    s
}

/// Template / wizard settings the app is allowed to write in Phase 1.
pub const ALLOWED_KEYS: &[&str] = &[
    "gamemode", "difficulty", "pvp", "spawn-protection", "white-list", "enforce-whitelist",
    "view-distance", "simulation-distance", "allow-flight", "spawn-monsters", "generate-structures",
    "hardcore", "level-type", "force-gamemode", "max-tick-time",
    // Phase 3D: optional world seed from the setup wizard (value checked: one line, ≤64 chars).
    "level-seed",
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_keeps_comments_and_unknown_keys() {
        let src = "#Minecraft server properties\n#Thu Nov 26\nfoo-unknown=1\nmax-players=20\nmotd=A Minecraft Server\n";
        let out = set_values(src, &[("max-players", "8".into()), ("server-port", "25566".into())]);
        assert_eq!(out, "#Minecraft server properties\n#Thu Nov 26\nfoo-unknown=1\nmax-players=8\nmotd=A Minecraft Server\nserver-port=25566\n");
    }

    #[test]
    fn escapes() {
        assert_eq!(escape_value("Sam's café"), "Sam's caf\\u00e9");
        assert_eq!(escape_value(" a\\b\nc"), "\\ a\\\\b\\nc");
        assert_eq!(escape_value("🙂"), "\\ud83d\\ude42");
    }
}
