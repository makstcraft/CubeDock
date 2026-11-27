//! Plugins and mods from Modrinth (API v2, api.modrinth.com). Search with loader and game
//! version filters, install with required dependencies, sha512 checks, enable/disable,
//! updates, removal to the Recycle Bin, and local .jar files.
//!
//! Records of what the app installed live in `<server>/.si/mods.json`. Files the user put in
//! the folder themselves are listed too ("Local file"); the app looks them up on Modrinth by
//! hash only to offer updates.
use crate::error::{AppError, Result};
use crate::fsx::atomic_write_json;
use crate::http::{Hash, Http};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

const API: &str = "https://api.modrinth.com/v2";
const CDN: &str = "https://cdn.modrinth.com/";
const MAX_PLAN: usize = 30;

/// Modrinth loader names a server can load, best match first, and the folder they go in.
pub fn loaders_for(software: &str) -> Option<(&'static [&'static str], &'static str)> {
    Some(match software {
        "Paper" => (&["paper", "spigot", "bukkit"], "plugins"),
        "Purpur" => (&["purpur", "paper", "spigot", "bukkit"], "plugins"),
        "Folia" => (&["folia"], "plugins"),
        "Spigot" => (&["spigot", "bukkit"], "plugins"),
        "CraftBukkit" => (&["bukkit"], "plugins"),
        "Velocity" => (&["velocity"], "plugins"),
        "Fabric" => (&["fabric"], "mods"),
        "Quilt" => (&["quilt", "fabric"], "mods"),
        "Forge" => (&["forge"], "mods"),
        "NeoForge" => (&["neoforge"], "mods"),
        _ => return None,
    })
}

/// Mod loaders run code on players' games too, so client-side mods matter. Plugin servers don't.
pub fn is_mod_loader(software: &str) -> bool { matches!(software, "Fabric" | "Quilt" | "Forge" | "NeoForge") }

/// Velocity is a proxy: its plugins aren't tied to a Minecraft version.
fn game_filter(software: &str, version: &str) -> Option<String> { (software != "Velocity").then(|| version.to_string()) }

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub project_id: String,
    pub slug: String,
    pub title: String,
    pub author: String,
    pub description: String,
    pub downloads: u64,
    pub icon_url: Option<String>,
    pub client_side: String,
    pub server_side: String,
    pub loaders: Vec<String>,
}

pub fn parse_hits(v: &Value) -> Vec<Hit> {
    let s = |x: &Value, k: &str| x.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    v.get("hits").and_then(Value::as_array).map(|a| a.iter().map(|h| Hit {
        project_id: s(h, "project_id"), slug: s(h, "slug"), title: s(h, "title"), author: s(h, "author"),
        description: s(h, "description"), downloads: h.get("downloads").and_then(Value::as_u64).unwrap_or(0),
        icon_url: h.get("icon_url").and_then(Value::as_str).filter(|u| u.starts_with(CDN)).map(String::from),
        client_side: s(h, "client_side"), server_side: s(h, "server_side"),
        loaders: h.get("categories").and_then(Value::as_array).map(|c| c.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default(),
    }).collect()).unwrap_or_default()
}

pub fn search_url(query: &str, loaders: &[&str], game: Option<&str>, offset: u32) -> String {
    let mut facets: Vec<Vec<String>> = vec![loaders.iter().map(|l| format!("categories:{l}")).collect()];
    if let Some(g) = game { facets.push(vec![format!("versions:{g}")]); }
    facets.push(vec!["server_side:required".into(), "server_side:optional".into(), "server_side:unknown".into()]);
    let q: String = query.chars().take(100).collect();
    reqwest::Url::parse_with_params(&format!("{API}/search"), &[
        ("query", q), ("facets", serde_json::to_string(&facets).unwrap_or_default()),
        ("limit", "20".into()), ("offset", offset.min(1000).to_string()), ("index", "relevance".into()),
    ]).map(|u| u.to_string()).unwrap_or_default()
}

pub async fn search(http: &Http, software: &str, version: &str, query: &str, offset: u32) -> Result<Vec<Hit>> {
    let (loaders, _) = loaders_for(software).ok_or_else(|| unsupported(software))?;
    let url = search_url(query, loaders, game_filter(software, version).as_deref(), offset);
    Ok(parse_hits(&http.get_json(&url, Duration::from_secs(600)).await?))
}

fn unsupported(software: &str) -> AppError {
    AppError::Invalid(format!("{software} servers can't load plugins or mods."))
}

fn bad() -> AppError { AppError::Other("Modrinth answered in a format this app doesn't understand. Try again later.".into()) }

// ---------- versions and install plans -----------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Pick {
    pub project_id: String,
    pub version_id: String,
    pub version_number: String,
    pub version_type: String,
    pub title: String,
    pub file_name: String,
    pub url: String,
    pub sha512: String,
    pub size: u64,
    pub client_side: String,
    /// Required dependencies (project ids).
    pub requires: Vec<String>,
    /// Set when this was pulled in as a dependency of another project.
    pub needed_by: Option<String>,
}

/// File names are used as-is in the server folder, so they must be plain names.
pub fn safe_file_name(n: &str) -> Option<String> {
    let ok = !n.is_empty() && n.len() <= 128 && n.ends_with(".jar") && !n.starts_with('.')
        && n.chars().all(|c| c.is_ascii_alphanumeric() || "._-+ ()[]".contains(c));
    ok.then(|| n.to_string())
}

/// Turn one Modrinth version object into a Pick (its primary .jar file).
pub fn parse_version(v: &Value, title: &str, client_side: &str) -> Option<Pick> {
    let files = v.get("files")?.as_array()?;
    let f = files.iter().find(|f| f.get("primary").and_then(Value::as_bool) == Some(true)).or_else(|| files.first())?;
    let url = f.get("url")?.as_str()?;
    if !url.starts_with(CDN) { return None; }
    Some(Pick {
        project_id: v.get("project_id")?.as_str()?.into(),
        version_id: v.get("id")?.as_str()?.into(),
        version_number: v.get("version_number").and_then(Value::as_str).unwrap_or("").into(),
        version_type: v.get("version_type").and_then(Value::as_str).unwrap_or("release").into(),
        title: title.into(),
        file_name: safe_file_name(f.get("filename")?.as_str()?)?,
        url: url.into(),
        sha512: f.pointer("/hashes/sha512")?.as_str()?.into(),
        size: f.get("size").and_then(Value::as_u64).unwrap_or(0),
        client_side: client_side.into(),
        requires: v.get("dependencies").and_then(Value::as_array).map(|d| d.iter()
            .filter(|x| x.get("dependency_type").and_then(Value::as_str) == Some("required"))
            .filter_map(|x| x.get("project_id").and_then(Value::as_str)).map(String::from).collect()).unwrap_or_default(),
        needed_by: None,
    })
}

/// Newest release first; a beta/alpha only if no release exists for this server.
pub fn choose_version(list: &Value) -> Option<&Value> {
    let a = list.as_array()?;
    a.iter().find(|v| v.get("version_type").and_then(Value::as_str) == Some("release")).or_else(|| a.first())
}

fn incompatible(v: &Value) -> Vec<String> {
    v.get("dependencies").and_then(Value::as_array).map(|d| d.iter()
        .filter(|x| x.get("dependency_type").and_then(Value::as_str) == Some("incompatible"))
        .filter_map(|x| x.get("project_id").and_then(Value::as_str)).map(String::from).collect()).unwrap_or_default()
}

/// The project's official icon URL on Modrinth's CDN, if it has one.
pub async fn project_icon_url(http: &Http, id: &str) -> Result<Option<String>> {
    Ok(project(http, id).await?.get("icon_url").and_then(Value::as_str).filter(|u| u.starts_with(CDN)).map(String::from))
}

async fn project(http: &Http, id: &str) -> Result<Value> {
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(AppError::Invalid("That isn't a Modrinth project.".into()));
    }
    http.get_json(&format!("{API}/project/{id}"), Duration::from_secs(3600)).await
        .map_err(|_| AppError::NotFound(format!("“{id}” isn't on Modrinth.")))
}

/// The best compatible version of one project, or None when Modrinth lists no version for
/// this loader and Minecraft version.
pub async fn best_version(http: &Http, software: &str, version: &str, id: &str) -> Result<Option<(Pick, Vec<String>)>> {
    let (loaders, _) = loaders_for(software).ok_or_else(|| unsupported(software))?;
    let p = project(http, id).await?;
    let pid = p.get("id").and_then(Value::as_str).ok_or_else(bad)?;
    let title = p.get("title").and_then(Value::as_str).unwrap_or(id);
    let client = p.get("client_side").and_then(Value::as_str).unwrap_or("unknown");
    let mut params = vec![("loaders", serde_json::to_string(loaders).unwrap_or_default())];
    if let Some(g) = game_filter(software, version) { params.push(("game_versions", serde_json::to_string(&[g]).unwrap_or_default())); }
    let url = reqwest::Url::parse_with_params(&format!("{API}/project/{pid}/version"), &params).map_err(|_| bad())?;
    let list = http.get_json(url.as_str(), Duration::from_secs(600)).await?;
    Ok(choose_version(&list).and_then(|v| parse_version(v, title, client).map(|p| (p, incompatible(v)))))
}

/// Everything to install for `id`: the project plus its required dependencies, skipping what
/// is already installed. Fails if anything has no compatible version, or conflicts.
pub async fn plan(http: &Http, software: &str, version: &str, id: &str, installed: &[Record]) -> Result<Vec<Pick>> {
    let have = |pid: &str| installed.iter().any(|r| r.project_id == pid);
    let mut out: Vec<Pick> = vec![];
    let mut queue: Vec<(String, Option<String>)> = vec![(id.to_string(), None)];
    while let Some((pid, by)) = queue.pop() {
        if out.iter().any(|p| p.project_id == pid) || out.len() >= MAX_PLAN { continue; }
        let (mut pick, bad_with) = best_version(http, software, version, &pid).await?
            .ok_or_else(|| AppError::NotFound(match &by {
                None => format!("“{pid}” has no version for {software} {version} on Modrinth."),
                Some(b) => format!("{b} needs “{pid}”, which has no version for {software} {version} on Modrinth, so neither was installed."),
            }))?;
        if by.is_none() && have(&pick.project_id) {
            return Err(AppError::Busy(format!("{} is already installed.", pick.title)));
        }
        if let Some(c) = installed.iter().find(|r| bad_with.contains(&r.project_id)) {
            return Err(AppError::Invalid(format!("{} doesn't work together with {}, which is installed. Nothing was changed.", pick.title, c.title)));
        }
        if by.is_some() && have(&pick.project_id) { continue; }
        pick.needed_by = by;
        for d in &pick.requires { if !have(d) { queue.push((d.clone(), Some(pick.title.clone()))); } }
        out.push(pick);
    }
    Ok(out)
}

// ---------- records and the folder ----------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub project_id: String,
    pub version_id: String,
    pub version_number: String,
    pub title: String,
    /// File name without `.disabled`.
    pub file_name: String,
    pub sha512: String,
    pub client_side: String,
    #[serde(default)]
    pub needed_by: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Records { pub schema: u32, pub items: Vec<Record> }

fn records_path(dir: &Path) -> PathBuf { dir.join(".si").join("mods.json") }

pub fn load_records(dir: &Path) -> Records {
    std::fs::read(records_path(dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Records { schema: 1, items: vec![] })
}

pub fn save_records(dir: &Path, r: &Records) -> Result<()> { atomic_write_json(&records_path(dir), r) }

pub fn folder(dir: &Path, software: &str) -> Result<PathBuf> {
    let (_, f) = loaders_for(software).ok_or_else(|| unsupported(software))?;
    Ok(dir.join(f))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub file_name: String,
    pub title: String,
    pub enabled: bool,
    pub project_id: Option<String>,
    pub version_number: Option<String>,
    pub client_side: String,
    pub needed_by: Option<String>,
    pub size: u64,
    /// Plugins this one says it requires (plugin.yml `depend`, paper-plugin.yml required
    /// server dependencies) that aren't installed and enabled. It won't load without them.
    pub missing: Vec<String>,
}

/// Name and hard dependencies from a Bukkit `plugin.yml` or Paper `paper-plugin.yml`.
pub fn plugin_meta(path: &Path) -> Option<(String, Vec<String>)> {
    let mut z = zip::ZipArchive::new(std::fs::File::open(path).ok()?).ok()?;
    let read = |z: &mut zip::ZipArchive<std::fs::File>, n: &str| -> Option<String> {
        let mut s = String::new();
        z.by_name(n).ok()?.take(512 * 1024).read_to_string(&mut s).ok()?;
        Some(s)
    };
    use yaml_rust2::{Yaml, YamlLoader};
    if let Some(t) = read(&mut z, "paper-plugin.yml") {
        let y = YamlLoader::load_from_str(&t).ok()?.into_iter().next()?;
        let name = y["name"].as_str()?.to_string();
        let deps = match &y["dependencies"]["server"] {
            Yaml::Hash(h) => h.iter().filter(|(_, v)| v["required"].as_bool().unwrap_or(true)).filter_map(|(k, _)| k.as_str().map(String::from)).collect(),
            _ => vec![],
        };
        return Some((name, deps));
    }
    let t = read(&mut z, "plugin.yml")?;
    let y = YamlLoader::load_from_str(&t).ok()?.into_iter().next()?;
    let name = y["name"].as_str()?.to_string();
    let deps = y["depend"].as_vec().map(|v| v.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    Some((name, deps))
}

/// Every .jar (enabled) and .jar.disabled in the plugins/mods folder, with what we know.
pub fn list(dir: &Path, software: &str) -> Result<Vec<Installed>> {
    let f = folder(dir, software)?;
    let recs = load_records(dir);
    let mut out = vec![];
    let Ok(rd) = std::fs::read_dir(&f) else { return Ok(out) };
    for e in rd.flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        let (base, enabled) = if let Some(b) = n.strip_suffix(".disabled") { (b.to_string(), false) } else { (n.clone(), true) };
        if !base.ends_with(".jar") || !e.path().is_file() { continue; }
        let r = recs.items.iter().find(|r| r.file_name == base);
        out.push(Installed {
            title: r.map(|r| r.title.clone()).unwrap_or_else(|| base.trim_end_matches(".jar").to_string()),
            enabled, project_id: r.map(|r| r.project_id.clone()), version_number: r.map(|r| r.version_number.clone()),
            client_side: r.map(|r| r.client_side.clone()).unwrap_or_else(|| "unknown".into()),
            needed_by: r.and_then(|r| r.needed_by.clone()),
            size: e.metadata().map(|m| m.len()).unwrap_or(0), file_name: base, missing: vec![],
        });
    }
    // Hard plugin dependencies that aren't present (enabled). Plugins only: mod loaders check
    // their own dependencies and Modrinth lists them.
    if f.file_name().is_some_and(|n| n == "plugins") {
        let metas: Vec<Option<(String, Vec<String>)>> = out.iter()
            .map(|i| plugin_meta(&if i.enabled { f.join(&i.file_name) } else { f.join(format!("{}.disabled", i.file_name)) }))
            .collect();
        let present: Vec<String> = out.iter().zip(&metas).filter(|(i, _)| i.enabled)
            .filter_map(|(_, m)| m.as_ref().map(|m| m.0.to_lowercase())).collect();
        for (i, m) in out.iter_mut().zip(&metas) {
            if let Some((_, deps)) = m {
                i.missing = deps.iter().filter(|d| !present.contains(&d.to_lowercase())).cloned().collect();
            }
        }
    }
    out.sort_by_key(|a| a.title.to_lowercase());
    Ok(out)
}

/// The installed file on disk (enabled or disabled), by plain file name.
pub fn file_on_disk(dir: &Path, software: &str, name: &str) -> Result<(PathBuf, bool)> {
    let name = safe_file_name(name).ok_or_else(|| AppError::Invalid("Bad file name.".into()))?;
    let f = folder(dir, software)?;
    let on = f.join(&name);
    if on.is_file() { return Ok((on, true)); }
    let off = f.join(format!("{name}.disabled"));
    if off.is_file() { return Ok((off, false)); }
    Err(AppError::NotFound(format!("{name} isn't in the {} folder.", f.file_name().unwrap_or_default().to_string_lossy())))
}

/// Download one pick into the folder (verified sha512) and record it.
pub async fn install_pick(http: &Http, cache: &Path, dir: &Path, software: &str, p: &Pick, cancel: &CancellationToken) -> Result<()> {
    let f = folder(dir, software)?;
    std::fs::create_dir_all(&f)?;
    let cached = cache.join("mods").join(format!("{}.jar", &p.sha512[..p.sha512.len().min(64)]));
    if !crate::http::file_matches(&cached, Hash::Sha512(&p.sha512)) {
        http.download(&p.url, &cached, Hash::Sha512(&p.sha512), cancel, |_, _| {}).await?;
    }
    let dest = f.join(&p.file_name);
    if dest.exists() || f.join(format!("{}.disabled", p.file_name)).exists() {
        return Err(AppError::Busy(format!("A file named {} is already in the folder.", p.file_name)));
    }
    std::fs::copy(&cached, &dest)?;
    let mut recs = load_records(dir);
    recs.items.retain(|r| r.project_id != p.project_id);
    recs.items.push(Record { project_id: p.project_id.clone(), version_id: p.version_id.clone(), version_number: p.version_number.clone(), title: p.title.clone(), file_name: p.file_name.clone(), sha512: p.sha512.clone(), client_side: p.client_side.clone(), needed_by: p.needed_by.clone() });
    save_records(dir, &recs)
}

pub fn set_enabled(dir: &Path, software: &str, name: &str, on: bool) -> Result<()> {
    let (path, is_on) = file_on_disk(dir, software, name)?;
    if is_on == on { return Ok(()); }
    let f = folder(dir, software)?;
    let to = if on { f.join(name) } else { f.join(format!("{name}.disabled")) };
    std::fs::rename(&path, &to).map_err(|e| AppError::Other(format!("Couldn't rename {name}: {e}. If the server is running, stop it first.")))
}

pub fn remove(dir: &Path, software: &str, name: &str) -> Result<()> {
    let (path, _) = file_on_disk(dir, software, name)?;
    trash::delete(&path).map_err(|e| AppError::Other(format!("Couldn't move {name} to the Recycle Bin: {e}")))?;
    let mut recs = load_records(dir);
    recs.items.retain(|r| r.file_name != name);
    save_records(dir, &recs)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRow { pub file_name: String, pub title: String, pub current: String, pub latest: String }

/// Ask Modrinth which installed files have a newer compatible version (by sha512).
pub async fn updates(http: &Http, dir: &Path, software: &str, version: &str) -> Result<Vec<(UpdateRow, Pick)>> {
    let (loaders, _) = loaders_for(software).ok_or_else(|| unsupported(software))?;
    let recs = load_records(dir);
    if recs.items.is_empty() { return Ok(vec![]); }
    let hashes: Vec<&str> = recs.items.iter().map(|r| r.sha512.as_str()).collect();
    let mut body = json!({"hashes": hashes, "algorithm": "sha512", "loaders": loaders});
    if let Some(g) = game_filter(software, version) { body["game_versions"] = json!([g]); }
    let ans = http.post_json(&format!("{API}/version_files/update"), &body).await?;
    let mut out = vec![];
    for r in &recs.items {
        let Some(v) = ans.get(&r.sha512) else { continue };
        if v.get("id").and_then(Value::as_str) == Some(r.version_id.as_str()) { continue; }
        if let Some(mut p) = parse_version(v, &r.title, &r.client_side) {
            p.needed_by = r.needed_by.clone();
            out.push((UpdateRow { file_name: r.file_name.clone(), title: r.title.clone(), current: r.version_number.clone(), latest: p.version_number.clone() }, p));
        }
    }
    Ok(out)
}

/// What a local .jar is, from the files inside it.
pub fn jar_kind(path: &Path) -> Result<&'static str> {
    let f = std::fs::File::open(path).map_err(|_| AppError::Invalid("That file can't be read.".into()))?;
    let mut z = zip::ZipArchive::new(f).map_err(|_| AppError::Invalid("That file isn't a valid .jar.".into()))?;
    let has = |z: &mut zip::ZipArchive<std::fs::File>, n: &str| z.by_name(n).is_ok();
    Ok(if has(&mut z, "velocity-plugin.json") { "velocity" }
        else if has(&mut z, "paper-plugin.yml") { "paper" }
        else if has(&mut z, "plugin.yml") { "bukkit" }
        else if has(&mut z, "quilt.mod.json") { "quilt" }
        else if has(&mut z, "fabric.mod.json") { "fabric" }
        else if has(&mut z, "META-INF/neoforge.mods.toml") { "neoforge" }
        else if has(&mut z, "META-INF/mods.toml") { "forge" }
        else { "unknown" })
}

/// Can `software` load a jar of this kind?
pub fn kind_fits(software: &str, kind: &str) -> bool {
    match kind {
        "velocity" => software == "Velocity",
        "paper" => matches!(software, "Paper" | "Purpur" | "Folia"),
        "bukkit" => matches!(software, "Paper" | "Purpur" | "Folia" | "Spigot" | "CraftBukkit"),
        "fabric" => matches!(software, "Fabric" | "Quilt"),
        "quilt" => software == "Quilt",
        // Forge mods.toml files also appear in NeoForge mods made for older versions.
        "forge" => matches!(software, "Forge" | "NeoForge"),
        "neoforge" => software == "NeoForge",
        _ => false,
    }
}

const MAX_LOCAL: u64 = 256 * 1024 * 1024;

/// Copy a .jar the user picked into the folder after checking it's a plugin/mod for this server.
pub fn add_local(dir: &Path, software: &str, src: &Path) -> Result<String> {
    let meta = std::fs::metadata(src).map_err(|_| AppError::Invalid("That file can't be read.".into()))?;
    if !meta.is_file() { return Err(AppError::Invalid("Choose a file.".into())); }
    if meta.len() > MAX_LOCAL { return Err(AppError::Invalid("That file is larger than 256 MB.".into())); }
    let name = src.file_name().map(|n| n.to_string_lossy().to_string()).and_then(|n| safe_file_name(&n))
        .ok_or_else(|| AppError::Invalid("Plugins and mods are .jar files with a plain name (letters, numbers, - _ . +).".into()))?;
    let kind = jar_kind(src)?;
    if !kind_fits(software, kind) {
        return Err(AppError::Invalid(match kind {
            "unknown" => "This .jar isn't a plugin or mod this app recognises, so it wasn't added.".into(),
            k => format!("This is a {} file, which {software} can't load. It wasn't added.", label(k)),
        }));
    }
    let f = folder(dir, software)?;
    std::fs::create_dir_all(&f)?;
    let dest = f.join(&name);
    if dest.exists() || f.join(format!("{name}.disabled")).exists() { return Err(AppError::Busy(format!("{name} is already in the folder."))); }
    std::fs::copy(src, &dest)?;
    Ok(name)
}

fn label(kind: &str) -> &'static str {
    match kind { "velocity" => "Velocity plugin", "paper" => "Paper plugin", "bukkit" => "Bukkit plugin", "fabric" => "Fabric mod", "quilt" => "Quilt mod", "neoforge" => "NeoForge mod", "forge" => "Forge mod", _ => "unknown" }
}

pub fn sha512_file(path: &Path) -> Result<String> {
    let mut f = std::fs::File::open(path)?;
    let mut h = crate::http::Hasher::new(Hash::Sha512(""));
    let mut buf = vec![0u8; 1 << 16];
    loop { let n = f.read(&mut buf)?; if n == 0 { break; } h.update(&buf[..n]); }
    Ok(h.hex())
}

/// Identify local files on Modrinth by hash so they can get updates. Unknown files stay "Local file".
pub async fn identify_local(http: &Http, dir: &Path, software: &str) -> Result<usize> {
    let items = list(dir, software)?;
    let f = folder(dir, software)?;
    let mut unknown: Vec<(String, String)> = vec![];
    for it in items.iter().filter(|i| i.project_id.is_none()) {
        let p = if it.enabled { f.join(&it.file_name) } else { f.join(format!("{}.disabled", it.file_name)) };
        if let Ok(h) = sha512_file(&p) { unknown.push((it.file_name.clone(), h)); }
    }
    if unknown.is_empty() { return Ok(0); }
    let ans = http.post_json(&format!("{API}/version_files"), &json!({"hashes": unknown.iter().map(|u| &u.1).collect::<Vec<_>>(), "algorithm": "sha512"})).await?;
    let mut recs = load_records(dir);
    let mut n = 0;
    for (file, h) in unknown {
        let Some(v) = ans.get(&h) else { continue };
        let Some(pid) = v.get("project_id").and_then(Value::as_str) else { continue };
        let title = project(http, pid).await.ok().and_then(|p| p.get("title").and_then(Value::as_str).map(String::from)).unwrap_or_else(|| file.clone());
        let client = project(http, pid).await.ok().and_then(|p| p.get("client_side").and_then(Value::as_str).map(String::from)).unwrap_or_else(|| "unknown".into());
        recs.items.push(Record { project_id: pid.into(), version_id: v.get("id").and_then(Value::as_str).unwrap_or("").into(), version_number: v.get("version_number").and_then(Value::as_str).unwrap_or("").into(), title, file_name: file, sha512: h, client_side: client, needed_by: None });
        n += 1;
    }
    save_records(dir, &recs)?;
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ver(id: &str, t: &str, file: &str, url: &str, deps: Value) -> Value {
        json!({"id": id, "project_id": "P1", "version_number": "1.0", "version_type": t,
            "files": [{"primary": true, "filename": file, "url": url, "size": 10, "hashes": {"sha512": "ab", "sha1": "cd"}}],
            "dependencies": deps})
    }

    #[test]
    fn loaders() {
        assert_eq!(loaders_for("Purpur").unwrap().1, "plugins");
        assert_eq!(loaders_for("NeoForge").unwrap().0, ["neoforge"]);
        assert!(loaders_for("Vanilla").is_none() && loaders_for("Custom JAR").is_none());
    }

    #[test]
    fn search_url_has_filters() {
        let u = search_url("world edit", &["paper", "spigot"], Some("26.3"), 0);
        let d = urlish_decode(&u);
        assert!(d.contains("categories:paper") && d.contains("categories:spigot") && d.contains("versions:26.3") && d.contains("server_side:required"), "{d}");
        assert!(!urlish_decode(&search_url("x", &["velocity"], None, 0)).contains("versions:"));
    }

    fn urlish_decode(s: &str) -> String {
        reqwest::Url::parse(s).unwrap().query_pairs().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&")
    }

    #[test]
    fn version_parsing_and_choice() {
        let list = json!([ver("b", "beta", "x-2.jar", "https://cdn.modrinth.com/data/x-2.jar", json!([])),
            ver("a", "release", "x-1.jar", "https://cdn.modrinth.com/data/x-1.jar", json!([{"project_id":"DEP","dependency_type":"required"},{"project_id":"OPT","dependency_type":"optional"}]))]);
        let v = choose_version(&list).unwrap();
        assert_eq!(v["id"], "a");
        let p = parse_version(v, "X", "optional").unwrap();
        assert_eq!(p.requires, ["DEP"]);
        assert_eq!(p.file_name, "x-1.jar");
        // Only Modrinth's CDN, and plain .jar names.
        assert!(parse_version(&ver("c", "release", "x.jar", "https://evil.example/x.jar", json!([])), "X", "").is_none());
        assert!(parse_version(&ver("c", "release", "../x.jar", "https://cdn.modrinth.com/x.jar", json!([])), "X", "").is_none());
        assert!(parse_version(&ver("c", "release", "x.zip", "https://cdn.modrinth.com/x.zip", json!([])), "X", "").is_none());
    }

    #[test]
    fn hits() {
        let v = json!({"hits":[{"project_id":"1u6JkXh5","slug":"worldedit","title":"WorldEdit","author":"EngineHub","description":"d","downloads":5,"icon_url":"https://cdn.modrinth.com/i.png","client_side":"optional","server_side":"required","categories":["paper","fabric"]}]});
        let h = parse_hits(&v);
        assert_eq!(h[0].slug, "worldedit");
        assert_eq!(h[0].loaders, ["paper", "fabric"]);
    }

    fn make_jar(p: &Path, inner: &str) {
        let mut z = zip::ZipWriter::new(std::fs::File::create(p).unwrap());
        z.start_file(inner, zip::write::SimpleFileOptions::default()).unwrap();
        std::io::Write::write_all(&mut z, b"name: x").unwrap();
        z.finish().unwrap();
    }

    #[test]
    fn local_files_enable_disable_remove() {
        let d = tempfile::tempdir().unwrap();
        let server = d.path().join("srv");
        std::fs::create_dir_all(&server).unwrap();
        let plugin = d.path().join("Cool-1.0.jar");
        make_jar(&plugin, "plugin.yml");
        let fabric = d.path().join("mod.jar");
        make_jar(&fabric, "fabric.mod.json");
        assert!(add_local(&server, "Paper", &fabric).is_err(), "a Fabric mod can't go on Paper");
        assert!(add_local(&server, "Vanilla", &plugin).is_err());
        assert_eq!(add_local(&server, "Paper", &plugin).unwrap(), "Cool-1.0.jar");
        assert!(add_local(&server, "Paper", &plugin).is_err(), "no duplicates");
        let l = list(&server, "Paper").unwrap();
        assert_eq!((l.len(), l[0].enabled, l[0].project_id.is_none()), (1, true, true));
        set_enabled(&server, "Paper", "Cool-1.0.jar", false).unwrap();
        assert!(server.join("plugins/Cool-1.0.jar.disabled").is_file());
        assert!(!list(&server, "Paper").unwrap()[0].enabled);
        set_enabled(&server, "Paper", "Cool-1.0.jar", true).unwrap();
        assert!(server.join("plugins/Cool-1.0.jar").is_file());
        assert!(file_on_disk(&server, "Paper", "../x.jar").is_err());
        // plugin.yml dependencies: WorldGuard-like plugin needing WorldEdit.
        let wg = d.path().join("WG.jar");
        {
            let mut z = zip::ZipWriter::new(std::fs::File::create(&wg).unwrap());
            z.start_file("plugin.yml", zip::write::SimpleFileOptions::default()).unwrap();
            std::io::Write::write_all(&mut z, b"name: WorldGuard\nmain: x.Y\ndepend: [WorldEdit]\n").unwrap();
            z.finish().unwrap();
        }
        add_local(&server, "Paper", &wg).unwrap();
        let l = list(&server, "Paper").unwrap();
        assert_eq!(l.iter().find(|i| i.file_name == "WG.jar").unwrap().missing, ["WorldEdit"]);
        assert!(set_enabled(&server, "Paper", "..\\evil.jar", false).is_err());
    }

    #[test]
    fn names() {
        assert!(safe_file_name("worldedit-bukkit-7.3.10.jar").is_some());
        assert!(safe_file_name("a/b.jar").is_none() && safe_file_name("a\\b.jar").is_none() && safe_file_name("x.jar.exe").is_none());
        assert!(kind_fits("Quilt", "fabric") && !kind_fits("Fabric", "quilt") && kind_fits("Purpur", "bukkit"));
    }
}
