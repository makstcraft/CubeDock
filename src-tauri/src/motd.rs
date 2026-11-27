//! Server list message (MOTD). Two ways to show it:
//! - the built-in `motd` in server.properties (legacy § colour codes; written by props_save), or
//! - MiniMOTD (MIT, by jpenilla) on Paper-family servers and Velocity, which supports MiniMessage
//!   gradients and hex colours. The app installs it only after the owner confirms (normal
//!   plugin install), and writes its `main.conf` only from the editor.

use crate::error::{AppError, Result};
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};

pub const MINIMOTD_PROJECT: &str = "16vhQOQN";
pub const MAX_LINE: usize = 1024;

/// Where MiniMOTD keeps main.conf on this software, or why the app can't manage it.
/// Bukkit/Paper: `plugins/<name in plugin.yml>/`; Velocity: `plugins/<id in velocity-plugin.json>/`.
pub fn config_dir(server: &Path, software: &str, jar: &Path) -> std::result::Result<PathBuf, &'static str> {
    let mut z = zip::ZipArchive::new(std::fs::File::open(jar).map_err(|_| "The MiniMOTD file couldn't be read.")?).map_err(|_| "The MiniMOTD file isn't a valid JAR.")?;
    let mut read = |n: &str| -> Option<String> { let mut s = String::new(); z.by_name(n).ok()?.take(256 * 1024).read_to_string(&mut s).ok()?; Some(s) };
    let name = match software {
        "Velocity" => read("velocity-plugin.json").and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).and_then(|v| v.get("id").and_then(|x| x.as_str()).map(String::from)),
        "Paper" | "Purpur" | "Folia" | "Spigot" | "CraftBukkit" => {
            let t = read("paper-plugin.yml").or_else(|| read("plugin.yml"));
            t.and_then(|t| yaml_rust2::YamlLoader::load_from_str(&t).ok()).and_then(|d| d.into_iter().next()).and_then(|y| y["name"].as_str().map(String::from))
        }
        _ => return Err("CubeDock can only set up MiniMOTD on Paper-family servers and Velocity. On mod loaders its settings folder isn't confirmed, so the built-in message is used."),
    };
    let name = name.ok_or("The MiniMOTD file doesn't say its plugin name.")?;
    if name.is_empty() || name.len() > 64 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') { return Err("The MiniMOTD file has an unexpected plugin name."); }
    Ok(server.join("plugins").join(name))
}

fn hocon_str(s: &str) -> String {
    let mut o = String::from("\"");
    for c in s.chars() {
        match c { '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"), '\n' | '\r' => {}, c if (c as u32) < 0x20 => {}, c => o.push(c) }
    }
    o.push('"');
    o
}

fn unquote(v: &str) -> Option<String> {
    let v = v.trim();
    let inner = v.strip_prefix('"')?.strip_suffix('"')?;
    let mut o = String::new();
    let mut it = inner.chars();
    while let Some(c) = it.next() {
        if c == '\\' { match it.next()? { 'n' => o.push('\n'), 't' => o.push('\t'), c => o.push(c) } } else { o.push(c) }
    }
    Some(o)
}

/// line1/line2 of the first entry in `motds`. None if the file has no plain quoted lines
/// (then the editor says it can't read it instead of guessing).
pub fn read_lines(conf: &str) -> Option<(String, String)> {
    let start = conf.find("motds")?;
    let rest = &conf[start..];
    let get = |k: &str| -> Option<String> {
        let l = rest.lines().find(|l| { let t = l.trim_start(); t.starts_with(k) && t[k.len()..].trim_start().starts_with(['=', ':']) })?;
        let v = l.trim_start()[k.len()..].trim_start()[1..].trim();
        unquote(v)
    };
    Some((get("line1")?, get("line2").unwrap_or_default()))
}

/// How many messages MiniMOTD rotates between (entries with a `line1`).
pub fn count_motds(conf: &str) -> usize {
    conf.find("motds").map(|i| conf[i..].lines().filter(|l| { let t = l.trim_start(); t.starts_with("line1") && t[5..].trim_start().starts_with(['=', ':']) }).count()).unwrap_or(0)
}

pub fn render_conf(line1: &str, line2: &str) -> String {
    format!(
        "# Server list message written by CubeDock's MOTD editor.\n\
         # Edit it in the app (Server settings > Server list message); changes here may be overwritten.\n\
         # The file that was here before is kept beside this one as main.conf.before-server-instance.\n\
         icon-enabled=false\n\
         motd-enabled=true\n\
         motds=[\n  {{\n    line1={}\n    line2={}\n  }}\n]\n\
         player-count-settings {{\n  max-players-enabled=false\n}}\n",
        hocon_str(line1), hocon_str(line2))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniState { pub file_name: String, pub enabled: bool, pub config: Option<String>, pub lines: Option<(String, String)>, pub problem: Option<String>, pub count: usize }

pub fn state(server: &Path, software: &str) -> Option<MiniState> {
    let rec = crate::modrinth::load_records(server).items.into_iter().find(|r| r.project_id == MINIMOTD_PROJECT)?;
    let (jar, enabled) = crate::modrinth::file_on_disk(server, software, &rec.file_name).ok()?;
    Some(match config_dir(server, software, &jar) {
        Ok(d) => {
            let p = d.join("main.conf");
            let text = std::fs::read_to_string(&p).ok();
            let lines = text.as_deref().and_then(read_lines);
            let problem = match (&text, &lines) { (Some(_), None) => Some("MiniMOTD's main.conf has a layout the editor can't read. Saving replaces it (the old file is kept).".into()), _ => None };
            MiniState { file_name: rec.file_name, enabled, config: Some(p.strip_prefix(server).unwrap_or(&p).to_string_lossy().replace('\\', "/")), lines, problem, count: text.as_deref().map(count_motds).unwrap_or(0) }
        }
        Err(e) => MiniState { file_name: rec.file_name, enabled, config: None, lines: None, problem: Some(e.into()), count: 0 },
    })
}

/// Write main.conf. The previous file, if any and not ours, is kept once beside it.
pub fn write(server: &Path, software: &str, line1: &str, line2: &str) -> Result<()> {
    for l in [line1, line2] {
        if l.len() > MAX_LINE || l.contains(['\n', '\r']) { return Err(AppError::Invalid("Each line must be one line under 1024 characters.".into())); }
    }
    let rec = crate::modrinth::load_records(server).items.into_iter().find(|r| r.project_id == MINIMOTD_PROJECT)
        .ok_or_else(|| AppError::NotFound("MiniMOTD isn't installed on this server.".into()))?;
    let (jar, _) = crate::modrinth::file_on_disk(server, software, &rec.file_name)?;
    let d = config_dir(server, software, &jar).map_err(|e| AppError::Invalid(e.into()))?;
    std::fs::create_dir_all(&d)?;
    let p = d.join("main.conf");
    let keep = d.join("main.conf.before-server-instance");
    if let Ok(old) = std::fs::read_to_string(&p) {
        // Files written before the rename to CubeDock carry the old app name.
        const LEGACY_MARKER: &str = concat!("# Server list message written by Server", " Instance");
        if !(old.starts_with("# Server list message written by CubeDock") || old.starts_with(LEGACY_MARKER)) && !keep.exists() { crate::fsx::atomic_write(&keep, old.as_bytes())?; }
    }
    crate::fsx::atomic_write(&p, render_conf(line1, line2).as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_escaping() {
        let c = render_conf("<bold>Hi \"you\"</bold>", "back\\slash");
        assert_eq!(read_lines(&c), Some(("<bold>Hi \"you\"</bold>".into(), "back\\slash".into())));
        assert!(!render_conf("a\nicon-enabled=true", "").contains("\nicon-enabled=true\"\n"));
    }

    #[test]
    fn reads_default_layout() {
        let c = "icon-enabled=true\nmotd-enabled=true\nmotds=[\n  {\n    icon=random\n    line1=\"<rainbow>MiniMOTD Default\"\n    line2=\"MiniMessage <gradient:blue:red>Gradients\"\n  }\n]\n";
        assert_eq!(read_lines(c).unwrap().1, "MiniMessage <gradient:blue:red>Gradients");
        assert_eq!(count_motds(c), 1);
        assert_eq!(read_lines("motds=[{line1=${x}}]"), None);
    }
}
