//! Config files other than server.properties. We only generate controls for values whose type
//! is clear (true/false or a plain number on its own line). Everything else is edited raw.
//! Edits change only the value characters on that one line, so comments and layout survive.
use crate::error::{AppError, Result};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Format { Properties, Yaml, Toml, Json, Other }

pub fn format_of(name: &str) -> Format {
    let n = name.to_ascii_lowercase();
    if n.ends_with(".properties") { Format::Properties }
    else if n.ends_with(".yml") || n.ends_with(".yaml") { Format::Yaml }
    else if n.ends_with(".toml") { Format::Toml }
    else if n.ends_with(".json") || n.ends_with(".json5") { Format::Json }
    else { Format::Other }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Scalar {
    /// Dotted path, e.g. `settings.connection-throttle`.
    pub path: String,
    /// 0-based line number.
    pub line: usize,
    /// "bool" | "int" | "float"
    pub kind: String,
    pub value: String,
    /// Comment on the line above or at the end of the line, if any.
    pub comment: Option<String>,
}

fn classify(v: &str) -> Option<&'static str> {
    if v == "true" || v == "false" { Some("bool") }
    else if v.parse::<i64>().is_ok() { Some("int") }
    else if v.parse::<f64>().is_ok() && v.contains('.') && !v.starts_with('.') && !v.ends_with('.') { Some("float") }
    else { None }
}

/// Split `value  # comment` → (value, comment). Only for unquoted scalars.
fn split_comment(rest: &str) -> (&str, Option<&str>) {
    match rest.find(" #") {
        Some(i) => (rest[..i].trim(), Some(rest[i + 2..].trim())),
        None => (rest.trim(), None),
    }
}

pub fn scalars(text: &str, fmt: Format) -> Vec<Scalar> {
    let mut out = vec![];
    let mut prev_comment: Option<String> = None;
    match fmt {
        Format::Yaml => {
            let mut stack: Vec<(usize, String)> = vec![];
            for (n, line) in text.lines().enumerate() {
                let t = line.trim_start();
                let ind = line.len() - t.len();
                if t.starts_with('#') { prev_comment = Some(t.trim_start_matches('#').trim().to_string()); continue; }
                if t.is_empty() || t.starts_with('-') || line.contains('\t') { prev_comment = None; continue; }
                let Some(ci) = t.find(':') else { prev_comment = None; continue };
                let key = t[..ci].trim().trim_matches(['"', '\'']);
                if key.is_empty() || key.contains(' ') { prev_comment = None; continue; }
                while stack.last().is_some_and(|(i, _)| *i >= ind) { stack.pop(); }
                let rest = &t[ci + 1..];
                let path = stack.iter().map(|(_, k)| k.as_str()).chain([key]).collect::<Vec<_>>().join(".");
                if rest.trim().is_empty() || rest.trim().starts_with('#') {
                    stack.push((ind, key.to_string()));
                } else {
                    let (v, c) = split_comment(rest);
                    if let Some(kind) = classify(v) {
                        out.push(Scalar { path, line: n, kind: kind.into(), value: v.into(), comment: c.map(String::from).or(prev_comment.clone()) });
                    }
                }
                prev_comment = None;
            }
        }
        Format::Toml => {
            let mut section = String::new();
            for (n, line) in text.lines().enumerate() {
                let t = line.trim();
                if t.starts_with('#') { prev_comment = Some(t.trim_start_matches('#').trim().to_string()); continue; }
                if t.starts_with('[') { section = t.trim_matches(['[', ']']).trim().to_string(); prev_comment = None; continue; }
                if let Some(eq) = t.find('=') {
                    let key = t[..eq].trim().trim_matches('"');
                    let (v, c) = split_comment(&t[eq + 1..]);
                    if let Some(kind) = classify(v) {
                        let path = if section.is_empty() { key.to_string() } else { format!("{section}.{key}") };
                        out.push(Scalar { path, line: n, kind: kind.into(), value: v.into(), comment: c.map(String::from).or(prev_comment.clone()) });
                    }
                }
                prev_comment = None;
            }
        }
        _ => {}
    }
    out
}

/// Replace the value of the scalar on `line` (found by `scalars`) with `value` of the same kind.
pub fn set_scalar(text: &str, fmt: Format, line: usize, value: &str) -> Result<String> {
    let all = scalars(text, fmt);
    let sc = all.iter().find(|s| s.line == line).ok_or_else(|| AppError::Invalid("That setting changed on disk. Reload the file.".into()))?;
    if classify(value) != Some(sc.kind.as_str()) && !(sc.kind == "float" && classify(value) == Some("int")) {
        return Err(AppError::Invalid(format!("{} must stay a {}.", sc.path, match sc.kind.as_str() { "bool" => "true/false value", "int" => "whole number", _ => "number" })));
    }
    let nl = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = text.split(nl).map(String::from).collect();
    let l = &lines[line];
    let sep = if fmt == Format::Yaml { l.find(':') } else { l.find('=') }.unwrap();
    let after = &l[sep + 1..];
    let start = sep + 1 + (after.len() - after.trim_start().len());
    let end = start + sc.value.len();
    lines[line] = format!("{}{}{}", &l[..start], value, &l[end..]);
    Ok(lines.join(nl))
}

/// Syntax check before a raw save. Returns a plain-English error with the line if it can.
pub fn check_syntax(text: &str, fmt: Format) -> Result<()> {
    let bad = |m: String| Err(AppError::Invalid(format!("This file has a mistake, so it wasn't saved: {m}")));
    match fmt {
        Format::Yaml => if let Err(e) = yaml_rust2::YamlLoader::load_from_str(text) { return bad(e.to_string()) },
        Format::Toml => if let Err(e) = text.parse::<toml::Table>() { return bad(e.to_string()) },
        Format::Json => if let Err(e) = serde_json::from_str::<serde_json::Value>(text) { return bad(e.to_string()) },
        _ => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const YML: &str = "# Bukkit settings\nsettings:\n  allow-end: true\n  # Seconds between pings\n  connection-throttle: 4000 # ms\n  shutdown-message: Server closed\nspawn-limits:\n  monsters: 70\n  ratio: 0.5\nlist:\n- a\n";
    const TOML: &str = "# Create config\n[kinetics]\n\t# Max stress\n\tmaxStress = 4096\n\tdisableStress = false\n[logistics]\ndefaultExtractionLimit = 64\nname = \"x\"\n";

    #[test]
    fn yaml_scalars() {
        let s = scalars(YML, Format::Yaml);
        let paths: Vec<_> = s.iter().map(|x| x.path.as_str()).collect();
        assert_eq!(paths, ["settings.allow-end", "settings.connection-throttle", "spawn-limits.monsters", "spawn-limits.ratio"]);
        assert_eq!(s[1].comment.as_deref(), Some("ms"));
    }

    #[test]
    fn yaml_edit_keeps_comments() {
        let out = set_scalar(YML, Format::Yaml, 4, "3000").unwrap();
        assert_eq!(out, YML.replace("connection-throttle: 4000 # ms", "connection-throttle: 3000 # ms"));
        assert!(set_scalar(YML, Format::Yaml, 2, "maybe").is_err());
        check_syntax(&out, Format::Yaml).unwrap();
    }

    #[test]
    fn toml_scalars_and_edit() {
        let s = scalars(TOML, Format::Toml);
        assert_eq!(s.iter().map(|x| x.path.as_str()).collect::<Vec<_>>(), ["kinetics.maxStress", "kinetics.disableStress", "logistics.defaultExtractionLimit"]);
        assert_eq!(s[0].comment.as_deref(), Some("Max stress"));
        let out = set_scalar(TOML, Format::Toml, 4, "true").unwrap();
        assert!(out.contains("\tdisableStress = true\n"));
        check_syntax(&out, Format::Toml).unwrap();
    }

    #[test]
    fn syntax_errors() {
        assert!(check_syntax("a: [1, 2\n", Format::Yaml).is_err());
        assert!(check_syntax("[x\n", Format::Toml).is_err());
        assert!(check_syntax("{\"a\":}", Format::Json).is_err());
        assert!(check_syntax("anything", Format::Other).is_ok());
    }
}
