//! Server software sources, each from its official publisher:
//! - Vanilla: Mojang version manifest v2 (sha1).
//! - Paper, Folia, Velocity: PaperMC Fill v3 API at fill.papermc.io (sha256).
//! - Purpur: api.purpurmc.org v2 (md5, the only hash it publishes).
//! - Fabric: meta.fabricmc.net v2 + official installer from maven.fabricmc.net (sha256 file).
//! - Quilt: meta.quiltmc.org v3 + official installer (sha256 in the meta answer).
//! - Forge: files.minecraftforge.net promotions + installer from maven.minecraftforge.net (sha256 file).
//! - NeoForge: maven.neoforged.net versions API + installer (sha256 file).
//! - Spigot, CraftBukkit: built locally with official BuildTools from hub.spigotmc.org Jenkins
//!   (md5 fingerprint published by Jenkins).
use crate::error::{AppError, Result};
use crate::http::{Hash, Http};
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

const MOJANG_MANIFEST: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const FILL: &str = "https://fill.papermc.io/v3/projects";
const PURPUR: &str = "https://api.purpurmc.org/v2/purpur";
const FABRIC_META: &str = "https://meta.fabricmc.net/v2";
const QUILT_META: &str = "https://meta.quiltmc.org/v3";
const FORGE_PROMOS: &str = "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json";
const FORGE_MAVEN: &str = "https://maven.minecraftforge.net/net/minecraftforge/forge";
const NEO_VERSIONS: &str = "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge";
const NEO_MAVEN: &str = "https://maven.neoforged.net/releases/net/neoforged/neoforge";
const SPIGOT_VERSIONS: &str = "https://hub.spigotmc.org/versions/";
const BUILDTOOLS_JOB: &str = "https://hub.spigotmc.org/jenkins/job/BuildTools";

/// Every software the app can set up. "Custom JAR" uses a file the user picks.
pub const SOFTWARE: &[&str] = &["Vanilla", "Paper", "Purpur", "Folia", "Spigot", "CraftBukkit", "Fabric", "Quilt", "Forge", "NeoForge", "Velocity", "Custom JAR"];

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VersionInfo {
    pub id: String,
    pub latest: bool,
}

/// How the downloaded file turns into a runnable server.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum Kind {
    /// The download is the server jar.
    Jar,
    /// The download is the Fabric installer; `vanilla` is Mojang's server jar it wraps.
    Fabric { loader: String, vanilla: Box<Resolved> },
    Quilt { loader: String, vanilla: Box<Resolved> },
    /// The download is the Forge / NeoForge installer, run with `--installServer`.
    Forge,
    NeoForge,
    /// The download is BuildTools.jar, run with `--compile <target>`. Needs a JDK.
    BuildTools { target: String },
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Resolved {
    pub software: String,
    pub version: String,
    pub build: Option<u32>,
    /// Loader / build label shown to the user ("Fabric loader 0.20.1", "Forge 60.1.18").
    pub build_label: Option<String>,
    pub url: String,
    pub sha1: Option<String>,
    pub sha256: Option<String>,
    pub md5: Option<String>,
    pub size: Option<u64>,
    pub file_name: String,
    pub java_major: u32,
    /// The installer or build tool needs a full JDK, not only a JRE.
    pub needs_jdk: bool,
    pub jvm_flags: Vec<String>,
    pub kind: Kind,
}

impl Resolved {
    /// The strongest published hash, and a cache key for the file.
    pub fn hash(&self) -> Option<(Hash<'_>, String)> {
        if let Some(h) = &self.sha256 { return Some((Hash::Sha256(h), h.clone())); }
        if let Some(h) = &self.sha1 { return Some((Hash::Sha1(h), h.clone())); }
        if let Some(h) = &self.md5 { return Some((Hash::Md5(h), h.clone())); }
        None
    }
}

fn base(software: &str, version: &str, url: String, java: u32) -> Resolved {
    Resolved {
        software: software.into(), version: version.into(), build: None, build_label: None, url,
        sha1: None, sha256: None, md5: None, size: None, file_name: "server.jar".into(),
        java_major: java, needs_jdk: false, jvm_flags: vec![], kind: Kind::Jar,
    }
}

fn bad(what: &str) -> AppError {
    AppError::Other(format!("The {what} answered in a format this app doesn't understand. Try again later."))
}

/// Compare dotted numeric versions ("1.21.10" > "1.21.9", "26.1" > "1.21.11").
pub fn cmp_version(a: &str, b: &str) -> std::cmp::Ordering {
    let p = |s: &str| s.split('.').map(|x| x.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    p(a).cmp(&p(b))
}

/// Compare "0.31.0-beta.6" style versions: numeric base first; a release beats any
/// pre-release of the same base; pre-releases compare by their trailing number.
pub fn cmp_prerelease(a: &str, b: &str) -> std::cmp::Ordering {
    let split = |s: &str| {
        let (base, pre) = s.split_once('-').map(|(b, p)| (b.to_string(), Some(p.to_string()))).unwrap_or((s.to_string(), None));
        let n = pre.as_ref().and_then(|p| p.rsplit('.').next()?.parse::<u64>().ok());
        (base, pre.is_none(), n.unwrap_or(0))
    };
    let (ab, ar, an) = split(a);
    let (bb, br, bn) = split(b);
    cmp_version(&ab, &bb).then(ar.cmp(&br)).then(an.cmp(&bn))
}

fn is_release_id(s: &str) -> bool {
    !s.is_empty() && s.split('.').all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
}

fn finish(mut out: Vec<VersionInfo>) -> Vec<VersionInfo> {
    out.sort_by(|a, b| cmp_version(&b.id, &a.id));
    out.dedup_by(|a, b| a.id == b.id);
    if !out.iter().any(|x| x.latest) {
        if let Some(f) = out.first_mut() { f.latest = true; }
    }
    out
}

fn ids(ids: impl IntoIterator<Item = String>) -> Vec<VersionInfo> {
    finish(ids.into_iter().map(|id| VersionInfo { id, latest: false }).collect())
}

pub fn parse_mojang_releases(v: &Value) -> Result<Vec<VersionInfo>> {
    let latest = v.pointer("/latest/release").and_then(Value::as_str).unwrap_or("");
    let arr = v.get("versions").and_then(Value::as_array).ok_or_else(|| bad("Mojang version list"))?;
    Ok(arr
        .iter()
        .filter(|x| x.get("type").and_then(Value::as_str) == Some("release"))
        .filter_map(|x| x.get("id").and_then(Value::as_str))
        .map(|id| VersionInfo { id: id.into(), latest: id == latest })
        .collect())
}

/// Fill v3 `GET /v3/projects/<p>` returns `versions: { "1.21": ["1.21.11", "1.21.11-rc3", …], … }`.
/// Pre-releases, release candidates and snapshots contain a dash and are skipped.
pub fn parse_fill_versions(v: &Value) -> Result<Vec<VersionInfo>> {
    let groups = v.get("versions").and_then(Value::as_object).ok_or_else(|| bad("PaperMC version list"))?;
    Ok(ids(groups.values().filter_map(Value::as_array).flatten().filter_map(Value::as_str).filter(|id| !id.contains('-')).map(String::from)))
}

pub fn parse_purpur_versions(v: &Value) -> Result<Vec<VersionInfo>> {
    let arr = v.get("versions").and_then(Value::as_array).ok_or_else(|| bad("Purpur version list"))?;
    let cur = v.pointer("/metadata/current").and_then(Value::as_str).unwrap_or("");
    let mut out = ids(arr.iter().filter_map(Value::as_str).filter(|s| is_release_id(s)).map(String::from));
    if out.iter().any(|x| x.id == cur) { for x in &mut out { x.latest = x.id == cur; } }
    Ok(out)
}

/// Fabric `/v2/versions/game` and Quilt `/v3/versions/game`: `[{version, stable}]`.
pub fn parse_meta_games(v: &Value) -> Result<Vec<VersionInfo>> {
    let arr = v.as_array().ok_or_else(|| bad("loader version list"))?;
    Ok(ids(arr.iter()
        .filter(|x| x.get("stable").and_then(Value::as_bool) == Some(true))
        .filter_map(|x| x.get("version").and_then(Value::as_str))
        .filter(|s| is_release_id(s))
        .map(String::from)))
}

/// Forge promotions: `promos: {"1.21.10-recommended": "60.1.18", "1.21.10-latest": …}`.
/// Only Minecraft 1.17+ is offered: older Forge uses a different launcher this app doesn't run.
pub fn parse_forge_promos(v: &Value) -> Result<Vec<(String, String)>> {
    let p = v.get("promos").and_then(Value::as_object).ok_or_else(|| bad("Forge version list"))?;
    let mut out: Vec<(String, String)> = vec![];
    for (k, b) in p {
        let Some(b) = b.as_str() else { continue };
        let (mc, kind) = match k.rsplit_once('-') { Some(x) => x, None => continue };
        if !is_release_id(mc) || cmp_version(mc, "1.17") == std::cmp::Ordering::Less { continue; }
        match kind {
            "recommended" => { out.retain(|(m, _)| m != mc); out.push((mc.into(), b.into())); }
            "latest" if !out.iter().any(|(m, _)| m == mc) => out.push((mc.into(), b.into())),
            _ => {}
        }
    }
    out.sort_by(|a, b| cmp_version(&b.0, &a.0));
    Ok(out)
}

/// NeoForge version → Minecraft version. "21.10.64" → "1.21.10", "21.0.5" → "1.21",
/// "26.3.0.118" → "26.3", "26.1.2.7" → "26.1.2". Betas (with a dash) are skipped.
pub fn neoforge_mc(v: &str) -> Option<String> {
    if v.contains('-') { return None; }
    let p: Vec<&str> = v.split('.').collect();
    if p.iter().any(|x| x.parse::<u32>().is_err()) { return None; }
    let major: u32 = p[0].parse().ok()?;
    if major >= 26 {
        if p.len() != 4 { return None; }
        return Some(if p[2] == "0" { format!("{}.{}", p[0], p[1]) } else { format!("{}.{}.{}", p[0], p[1], p[2]) });
    }
    if p.len() != 3 || major < 20 { return None; }
    Some(if p[1] == "0" { format!("1.{}", p[0]) } else { format!("1.{}.{}", p[0], p[1]) })
}

/// Newest NeoForge release for each Minecraft version.
pub fn parse_neoforge(v: &Value) -> Result<Vec<(String, String)>> {
    let arr = v.get("versions").and_then(Value::as_array).ok_or_else(|| bad("NeoForge version list"))?;
    let mut best: Vec<(String, String)> = vec![];
    for nv in arr.iter().filter_map(Value::as_str) {
        let Some(mc) = neoforge_mc(nv) else { continue };
        match best.iter_mut().find(|(m, _)| *m == mc) {
            Some(e) => if cmp_version(nv, &e.1).is_gt() { e.1 = nv.into() },
            None => best.push((mc, nv.into())),
        }
    }
    best.sort_by(|a, b| cmp_version(&b.0, &a.0));
    Ok(best)
}

/// hub.spigotmc.org/versions/ is a plain directory listing of `<version>.json` files.
pub fn parse_spigot_index(html: &str) -> Vec<VersionInfo> {
    ids(html.split("href=\"").skip(1)
        .filter_map(|s| s.split('"').next())
        .filter_map(|f| f.strip_suffix(".json"))
        .filter(|s| is_release_id(s) && cmp_version(s, "1.8").is_ge())
        .map(String::from))
}

pub async fn list_versions(http: &Http, software: &str) -> Result<Vec<VersionInfo>> {
    let hour = Duration::from_secs(3600);
    let pairs = |v: Vec<(String, String)>| finish(v.into_iter().map(|(id, _)| VersionInfo { id, latest: false }).collect());
    match software {
        "Vanilla" => parse_mojang_releases(&http.get_json(MOJANG_MANIFEST, hour).await?),
        "Paper" | "Folia" | "Velocity" => parse_fill_versions(&http.get_json(&format!("{FILL}/{}", software.to_lowercase()), hour).await?),
        "Purpur" => parse_purpur_versions(&http.get_json(PURPUR, hour).await?),
        "Fabric" => parse_meta_games(&http.get_json(&format!("{FABRIC_META}/versions/game"), hour).await?),
        "Quilt" => parse_meta_games(&http.get_json(&format!("{QUILT_META}/versions/game"), hour).await?),
        "Forge" => Ok(pairs(parse_forge_promos(&http.get_json(FORGE_PROMOS, hour).await?)?)),
        "NeoForge" => Ok(pairs(parse_neoforge(&http.get_json(NEO_VERSIONS, hour).await?)?)),
        "Spigot" | "CraftBukkit" => Ok(parse_spigot_index(&http.get_text(SPIGOT_VERSIONS).await?)),
        "Custom JAR" => Err(AppError::Invalid("A custom JAR has no version list. Choose the file instead.".into())),
        other => Err(AppError::Invalid(format!("{other} isn't supported by this app."))),
    }
}

async fn mojang_version_json(http: &Http, version: &str) -> Result<Value> {
    let m = http.get_json(MOJANG_MANIFEST, Duration::from_secs(3600)).await?;
    let url = m
        .get("versions")
        .and_then(Value::as_array)
        .and_then(|a| a.iter().find(|x| x.get("id").and_then(Value::as_str) == Some(version)))
        .and_then(|x| x.get("url").and_then(Value::as_str))
        .ok_or_else(|| AppError::NotFound(format!("Minecraft {version} isn't in Mojang's version list.")))?;
    // Per-version files are immutable (their URL contains their sha1), so cache for long.
    http.get_json(url, Duration::from_secs(30 * 24 * 3600)).await
}

async fn mojang_java(http: &Http, version: &str) -> Result<u32> {
    let v = mojang_version_json(http, version).await?;
    Ok(v.pointer("/javaVersion/majorVersion").and_then(Value::as_u64).unwrap_or(8) as u32)
}

pub fn parse_mojang_server(version: &str, v: &Value) -> Result<Resolved> {
    let s = v.pointer("/downloads/server").ok_or_else(|| {
        AppError::NotFound(format!("Mojang doesn't publish a server for Minecraft {version}."))
    })?;
    let java = v.pointer("/javaVersion/majorVersion").and_then(Value::as_u64).unwrap_or(8) as u32;
    let mut r = base("Vanilla", version, s.get("url").and_then(Value::as_str).ok_or_else(|| bad("Mojang version file"))?.into(), java);
    r.sha1 = s.get("sha1").and_then(Value::as_str).map(String::from);
    r.size = s.get("size").and_then(Value::as_u64);
    Ok(r)
}

/// Parse a Fill v3 build object and the version object (for Java requirement and flags).
pub fn parse_fill_build(software: &str, version: &str, ver: &Value, build: &Value) -> Result<Resolved> {
    let dl = build.pointer("/downloads/server:default").ok_or_else(|| bad("PaperMC build"))?;
    let java = ver.pointer("/version/java/version/minimum").and_then(Value::as_u64).map(|x| x as u32);
    let mut r = base(software, version, dl.get("url").and_then(Value::as_str).ok_or_else(|| bad("PaperMC build"))?.into(), java.unwrap_or(0));
    r.jvm_flags = ver
        .pointer("/version/java/flags/recommended")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect())
        .unwrap_or_default();
    r.build = build.get("id").and_then(Value::as_u64).map(|x| x as u32);
    r.sha256 = Some(dl.pointer("/checksums/sha256").and_then(Value::as_str).ok_or_else(|| bad("PaperMC build"))?.into());
    r.size = dl.get("size").and_then(Value::as_u64);
    Ok(r)
}

/// Newest build whose channel is STABLE (Paper, Folia) or RECOMMENDED (Velocity).
/// ALPHA/BETA builds are not offered to beginners.
pub fn pick_fill_build(builds: &Value) -> Option<&Value> {
    builds.as_array()?.iter()
        .filter(|b| matches!(b.get("channel").and_then(Value::as_str), Some("STABLE" | "RECOMMENDED")))
        .max_by_key(|b| b.get("id").and_then(Value::as_u64).unwrap_or(0))
}

/// First entry marked stable (Fabric/Quilt meta lists are newest first); otherwise the first.
fn first_stable<'a>(arr: &'a [Value], ptr: &str) -> Option<&'a Value> {
    arr.iter().find(|x| x.pointer(ptr).and_then(Value::as_bool) == Some(true)).or_else(|| arr.first())
}

fn maven_sha(text: &str) -> Option<String> {
    let h = text.split_whitespace().next()?.to_ascii_lowercase();
    (h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit())).then_some(h)
}

/// Pick a Java major inside Spigot's `javaVersions: [minClass, maxClass]` range (class file
/// version − 44 = Java major), preferring Mojang's own requirement.
pub fn spigot_java(range: Option<(u64, u64)>, mojang: u32) -> u32 {
    const LTS: [u32; 5] = [8, 11, 17, 21, 25];
    let Some((lo, hi)) = range else { return mojang };
    let (lo, hi) = ((lo.saturating_sub(44)) as u32, (hi.saturating_sub(44)) as u32);
    if (lo..=hi).contains(&mojang) { return mojang; }
    LTS.iter().rev().copied().find(|j| (lo..=hi).contains(j)).unwrap_or(lo.max(8))
}

/// The MD5 on a Jenkins artifact fingerprint page: the breadcrumb `tooltip="<md5>"`.
pub fn jenkins_md5(html: &str) -> Option<String> {
    html.split("tooltip=\"").skip(1).filter_map(|s| s.get(..32)).find(|h| h.chars().all(|c| c.is_ascii_hexdigit()) && h.len() == 32)
        .map(|h| h.to_ascii_lowercase())
}

pub fn valid_version(v: &str) -> bool {
    !v.is_empty() && v.len() <= 32 && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

pub async fn resolve(http: &Http, software: &str, version: &str) -> Result<Resolved> {
    if !valid_version(version) {
        return Err(AppError::Invalid("That version name isn't valid.".into()));
    }
    let hour = Duration::from_secs(3600);
    match software {
        "Vanilla" => parse_mojang_server(version, &mojang_version_json(http, version).await?),
        "Paper" | "Folia" | "Velocity" => {
            let p = software.to_lowercase();
            let ver = http.get_json(&format!("{FILL}/{p}/versions/{version}"), hour).await?;
            let builds = http.get_json(&format!("{FILL}/{p}/versions/{version}/builds"), Duration::from_secs(600)).await?;
            let latest = pick_fill_build(&builds)
                .ok_or_else(|| AppError::NotFound(format!("{software} has no stable build for {version} yet. Pick another version.")))?;
            let mut r = parse_fill_build(software, version, &ver, latest)?;
            if r.java_major == 0 {
                r.java_major = if software == "Velocity" { 21 } else { mojang_java(http, version).await? };
            }
            Ok(r)
        }
        "Purpur" => {
            let v = http.get_json(&format!("{PURPUR}/{version}"), Duration::from_secs(600)).await?;
            let b = v.pointer("/builds/latest").and_then(Value::as_str)
                .ok_or_else(|| AppError::NotFound(format!("Purpur has no build for {version}.")))?.to_string();
            if !b.chars().all(|c| c.is_ascii_digit()) { return Err(bad("Purpur build list")); }
            let info = http.get_json(&format!("{PURPUR}/{version}/{b}"), Duration::from_secs(30 * 24 * 3600)).await?;
            if info.get("result").and_then(Value::as_str) != Some("SUCCESS") {
                return Err(AppError::NotFound(format!("Purpur's newest build for {version} failed. Try again later.")));
            }
            let mut r = base("Purpur", version, format!("{PURPUR}/{version}/{b}/download"), mojang_java(http, version).await?);
            r.md5 = Some(info.get("md5").and_then(Value::as_str).ok_or_else(|| bad("Purpur build"))?.into());
            r.build = b.parse().ok();
            Ok(r)
        }
        "Fabric" => {
            let vanilla = parse_mojang_server(version, &mojang_version_json(http, version).await?)?;
            let loaders = http.get_json(&format!("{FABRIC_META}/versions/loader/{version}"), hour).await?;
            let la = loaders.as_array().filter(|a| !a.is_empty())
                .ok_or_else(|| AppError::NotFound(format!("Fabric doesn't support Minecraft {version}.")))?;
            let loader = first_stable(la, "/loader/stable").and_then(|x| x.pointer("/loader/version")).and_then(Value::as_str).ok_or_else(|| bad("Fabric loader list"))?.to_string();
            let inst = http.get_json(&format!("{FABRIC_META}/versions/installer"), hour).await?;
            let ia = inst.as_array().ok_or_else(|| bad("Fabric installer list"))?;
            let url = first_stable(ia, "/stable").and_then(|x| x.get("url")).and_then(Value::as_str).ok_or_else(|| bad("Fabric installer list"))?.to_string();
            if !url.starts_with("https://maven.fabricmc.net/") { return Err(bad("Fabric installer list")); }
            let sha = maven_sha(&http.get_text(&format!("{url}.sha256")).await?).ok_or_else(|| bad("Fabric installer checksum"))?;
            let mut r = base("Fabric", version, url, vanilla.java_major);
            r.sha256 = Some(sha);
            r.file_name = "fabric-installer.jar".into();
            r.build_label = Some(format!("Fabric loader {loader}"));
            r.kind = Kind::Fabric { loader, vanilla: Box::new(vanilla) };
            Ok(r)
        }
        "Quilt" => {
            let vanilla = parse_mojang_server(version, &mojang_version_json(http, version).await?)?;
            let loaders = http.get_json(&format!("{QUILT_META}/versions/loader/{version}"), hour).await?;
            // This list isn't sorted newest-first, so pick the highest version.
            let loader = loaders.as_array().into_iter().flatten().filter_map(|x| x.pointer("/loader/version").and_then(Value::as_str))
                .max_by(|a, b| cmp_prerelease(a, b))
                .ok_or_else(|| AppError::NotFound(format!("Quilt doesn't support Minecraft {version}.")))?.to_string();
            let inst = http.get_json(&format!("{QUILT_META}/versions/installer"), hour).await?;
            let i0 = inst.as_array().and_then(|a| a.first()).ok_or_else(|| bad("Quilt installer list"))?;
            let url = i0.get("url").and_then(Value::as_str).ok_or_else(|| bad("Quilt installer list"))?.to_string();
            if !url.starts_with("https://maven.quiltmc.org/") { return Err(bad("Quilt installer list")); }
            let mut r = base("Quilt", version, url, vanilla.java_major);
            r.sha256 = Some(i0.pointer("/hashes/sha256").and_then(Value::as_str).ok_or_else(|| bad("Quilt installer list"))?.into());
            r.size = i0.get("file_size").and_then(Value::as_u64);
            r.file_name = "quilt-installer.jar".into();
            r.build_label = Some(format!("Quilt loader {loader}"));
            r.kind = Kind::Quilt { loader, vanilla: Box::new(vanilla) };
            Ok(r)
        }
        "Forge" => {
            let promos = parse_forge_promos(&http.get_json(FORGE_PROMOS, hour).await?)?;
            let (_, b) = promos.into_iter().find(|(m, _)| m == version)
                .ok_or_else(|| AppError::NotFound(format!("Forge has no release for Minecraft {version} that this app can run (1.17 or newer).")))?;
            let full = format!("{version}-{b}");
            let url = format!("{FORGE_MAVEN}/{full}/forge-{full}-installer.jar");
            let sha = maven_sha(&http.get_text(&format!("{url}.sha256")).await?).ok_or_else(|| AppError::Other("Forge didn't publish a checksum for this installer; refusing to install it.".into()))?;
            let mut r = base("Forge", version, url, mojang_java(http, version).await?);
            r.sha256 = Some(sha);
            r.file_name = "forge-installer.jar".into();
            r.build_label = Some(format!("Forge {b}"));
            r.kind = Kind::Forge;
            Ok(r)
        }
        "NeoForge" => {
            let all = parse_neoforge(&http.get_json(NEO_VERSIONS, hour).await?)?;
            let (_, nv) = all.into_iter().find(|(m, _)| m == version)
                .ok_or_else(|| AppError::NotFound(format!("NeoForge has no release for Minecraft {version}.")))?;
            let url = format!("{NEO_MAVEN}/{nv}/neoforge-{nv}-installer.jar");
            let sha = maven_sha(&http.get_text(&format!("{url}.sha256")).await?).ok_or_else(|| AppError::Other("NeoForge didn't publish a checksum for this installer; refusing to install it.".into()))?;
            let mut r = base("NeoForge", version, url, mojang_java(http, version).await?);
            r.sha256 = Some(sha);
            r.file_name = "neoforge-installer.jar".into();
            r.build_label = Some(format!("NeoForge {nv}"));
            r.kind = Kind::NeoForge;
            Ok(r)
        }
        "Spigot" | "CraftBukkit" => {
            let sv = http.get_json(&format!("{SPIGOT_VERSIONS}{version}.json"), hour).await
                .map_err(|_| AppError::NotFound(format!("BuildTools can't build {software} {version}.")))?;
            let range = sv.get("javaVersions").and_then(Value::as_array).and_then(|a| Some((a.first()?.as_u64()?, a.get(1)?.as_u64()?)));
            let tools_min = sv.get("toolsVersion").and_then(Value::as_u64).unwrap_or(0);
            let job = http.get_json(&format!("{BUILDTOOLS_JOB}/lastSuccessfulBuild/api/json?tree=number"), Duration::from_secs(600)).await?;
            let num = job.get("number").and_then(Value::as_u64).ok_or_else(|| bad("BuildTools build server"))?;
            if num < tools_min {
                return Err(AppError::Other(format!("{software} {version} needs a newer BuildTools than SpigotMC has published.")));
            }
            // Jenkins shows the MD5 of the exact served file on the artifact's fingerprint page.
            // (The build API's "org.spigotmc:BuildTools.jar" fingerprint is a different, pre-shade file.)
            let page = http.get_text(&format!("{BUILDTOOLS_JOB}/{num}/artifact/target/BuildTools.jar/*fingerprint*/")).await?;
            let md5 = jenkins_md5(&page).ok_or_else(|| AppError::Other("SpigotMC didn't publish a checksum for BuildTools; refusing to run it.".into()))?;
            let md5 = md5.as_str();
            let java = spigot_java(range, mojang_java(http, version).await.unwrap_or(8));
            let mut r = base(software, version, format!("{BUILDTOOLS_JOB}/{num}/artifact/target/BuildTools.jar"), java);
            r.md5 = Some(md5.into());
            r.file_name = "BuildTools.jar".into();
            r.needs_jdk = true;
            r.build_label = Some(format!("BuildTools #{num}"));
            r.kind = Kind::BuildTools { target: software.to_lowercase() };
            Ok(r)
        }
        other => Err(AppError::Invalid(format!("{other} isn't supported by this app."))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn mojang_list() {
        let v = json!({"latest":{"release":"26.3","snapshot":"26.4-pre-1"},"versions":[
            {"id":"26.4-pre-1","type":"snapshot"},{"id":"26.3","type":"release"},{"id":"1.21.4","type":"release"},{"id":"b1.7","type":"old_beta"}]});
        let l = parse_mojang_releases(&v).unwrap();
        assert_eq!(l.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["26.3", "1.21.4"]);
        assert!(l[0].latest && !l[1].latest);
    }

    #[test]
    fn fill_list_skips_prereleases_and_sorts() {
        let v = json!({"project":{"id":"paper"},"versions":{"26.3":["26.3","26.3-rc-3"],"1.21":["1.21.11","1.21.11-rc3","1.21.10","1.21.9"]}});
        let l = parse_fill_versions(&v).unwrap();
        assert_eq!(l.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["26.3", "1.21.11", "1.21.10", "1.21.9"]);
        assert!(l[0].latest);
        let vel = json!({"versions":{"4.0.0":["4.3.2-SNAPSHOT","4.3.1"],"3.0.0":["3.5.1"]}});
        assert_eq!(parse_fill_versions(&vel).unwrap()[0].id, "4.3.1");
    }

    #[test]
    fn fill_build_channels() {
        let b = json!([{"id":3,"channel":"ALPHA"},{"id":2,"channel":"STABLE"},{"id":1,"channel":"RECOMMENDED"}]);
        assert_eq!(pick_fill_build(&b).unwrap()["id"], 2);
        assert!(pick_fill_build(&json!([{"id":3,"channel":"BETA"}])).is_none());
    }

    #[test]
    fn mojang_server() {
        let v = json!({"javaVersion":{"component":"java-runtime-epsilon","majorVersion":25},
            "downloads":{"server":{"sha1":"33680f5f","size":62294556,"url":"https://piston-data.mojang.com/x/server.jar"}}});
        let r = parse_mojang_server("26.3", &v).unwrap();
        assert_eq!(r.java_major, 25);
        assert_eq!(r.sha1.as_deref(), Some("33680f5f"));
        assert!(parse_mojang_server("1.0", &json!({})).is_err());
    }

    #[test]
    fn fill_build() {
        let ver = json!({"version":{"id":"26.3","java":{"version":{"minimum":25},"flags":{"recommended":["-XX:+UseG1GC"]}}}});
        let b = json!({"id":263,"channel":"STABLE","downloads":{"server:default":{"name":"paper-26.3-263.jar",
            "checksums":{"sha256":"949a"},"size":5,"url":"https://fill-data.papermc.io/v1/objects/949a/paper-26.3-263.jar"}}});
        let r = parse_fill_build("Paper", "26.3", &ver, &b).unwrap();
        assert_eq!((r.build, r.java_major, r.sha256.as_deref()), (Some(263), 25, Some("949a")));
        assert_eq!(r.jvm_flags, vec!["-XX:+UseG1GC"]);
        assert_eq!(r.hash().unwrap().1, "949a");
    }

    #[test]
    fn purpur_list() {
        let v = json!({"metadata":{"current":"26.3"},"versions":["1.21.10","26.3","26.4-pre-1","1.14.1"]});
        let l = parse_purpur_versions(&v).unwrap();
        assert_eq!(l.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["26.3", "1.21.10", "1.14.1"]);
        assert!(l[0].latest);
    }

    #[test]
    fn meta_games() {
        let v = json!([{"version":"26.4-pre-1","stable":false},{"version":"26.3","stable":true},{"version":"1.21.10","stable":true}]);
        assert_eq!(parse_meta_games(&v).unwrap().iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["26.3", "1.21.10"]);
    }

    #[test]
    fn forge_promos() {
        let v = json!({"promos":{"1.16.5-recommended":"36.2.34","1.21.10-latest":"60.1.18","1.21.10-recommended":"60.1.17","1.21.11-latest":"61.2.5"}});
        let p = parse_forge_promos(&v).unwrap();
        assert_eq!(p, vec![("1.21.11".into(), "61.2.5".into()), ("1.21.10".into(), "60.1.17".into())]);
    }

    #[test]
    fn neoforge_mapping() {
        assert_eq!(neoforge_mc("21.10.64").as_deref(), Some("1.21.10"));
        assert_eq!(neoforge_mc("21.0.167").as_deref(), Some("1.21"));
        assert_eq!(neoforge_mc("20.4.237").as_deref(), Some("1.20.4"));
        assert_eq!(neoforge_mc("26.3.0.118").as_deref(), Some("26.3"));
        assert_eq!(neoforge_mc("26.1.2.7").as_deref(), Some("26.1.2"));
        assert_eq!(neoforge_mc("20.2.3-beta"), None);
        assert_eq!(neoforge_mc("0.25w14craftmine.3-beta"), None);
        let v = json!({"versions":["21.10.63","21.10.64","21.10.65-beta","26.3.0.117","26.3.0.118"]});
        assert_eq!(parse_neoforge(&v).unwrap(), vec![("26.3".into(), "26.3.0.118".into()), ("1.21.10".into(), "21.10.64".into())]);
    }

    #[test]
    fn spigot_index_and_java() {
        let html = r#"<a href="latest.json">latest.json</a> <a href="1.8.json">x</a> <a href="1.7.10.json">x</a> <a href="26.3.json">x</a> <a href="1.21.10-pre1.json">x</a>"#;
        assert_eq!(parse_spigot_index(html).iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["26.3", "1.8"]);
        assert_eq!(spigot_java(Some((69, 70)), 25), 25);
        assert_eq!(spigot_java(Some((52, 60)), 21), 11);
        assert_eq!(spigot_java(None, 21), 21);
    }

    #[test]
    fn maven_sha_text() {
        assert_eq!(maven_sha("61E035BF7BF70153E127440CE34DE47C9036F0A2D0C65D1529454BD35CEEFE4F  file.jar").unwrap().len(), 64);
        assert!(maven_sha("<html>").is_none());
    }

    #[test]
    fn jenkins_fingerprint_page() {
        let html = r#"<li><a tooltip="Dashboard" href="/">x</a></li><li><a tooltip="c79d2f12d08ce70734d24b71c0594fc6" href="/jenkins/">c79d…</a>"#;
        assert_eq!(jenkins_md5(html).as_deref(), Some("c79d2f12d08ce70734d24b71c0594fc6"));
        assert!(jenkins_md5("<html>Not Found</html>").is_none());
    }

    #[test]
    fn prerelease_order() {
        use std::cmp::Ordering::*;
        assert_eq!(cmp_prerelease("0.31.0-beta.6", "0.20.0-beta.9"), Greater);
        assert_eq!(cmp_prerelease("0.31.0-beta.10", "0.31.0-beta.9"), Greater);
        assert_eq!(cmp_prerelease("0.31.0", "0.31.0-beta.9"), Greater);
    }

    #[test]
    fn version_order() {
        use std::cmp::Ordering::*;
        assert_eq!(cmp_version("1.21.10", "1.21.9"), Greater);
        assert_eq!(cmp_version("26.1", "1.21.11"), Greater);
        assert_eq!(cmp_version("1.21", "1.21"), Equal);
    }
}
