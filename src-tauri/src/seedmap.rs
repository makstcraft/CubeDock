//! Seed prediction (Phase 3F stage 6): biomes, structures, strongholds, spawn and slime chunks
//! predicted from the world seed with cubiomes (vendor/cubiomes, MIT, built by build.rs).
//!
//! Everything here is a prediction. Mods, datapacks, custom world settings and chunks made by
//! older versions can differ, so callers must label results and disable what can't be predicted.

use std::ffi::{c_char, c_int, CStr};

#[repr(C)]
pub struct CdGen { _p: [u8; 0] }

extern "C" {
    fn cd_new(mc: c_int, flags: u32, seed: u64, dim: c_int) -> *mut CdGen;
    fn cd_free(c: *mut CdGen);
    fn cd_biome_at(c: *const CdGen, scale: c_int, x: c_int, y: c_int, z: c_int) -> c_int;
    fn cd_biomes(c: *const CdGen, scale: c_int, x: c_int, z: c_int, sx: c_int, sz: c_int, y: c_int, out: *mut c_int) -> c_int;
    fn cd_region_size(stype: c_int, mc: c_int) -> c_int;
    fn cd_structure_pos(stype: c_int, mc: c_int, seed: u64, rx: c_int, rz: c_int, x: *mut c_int, z: *mut c_int) -> c_int;
    fn cd_viable(c: *mut CdGen, stype: c_int, x: c_int, z: c_int) -> c_int;
    fn cd_strongholds(c: *mut CdGen, n: c_int, xs: *mut c_int, zs: *mut c_int) -> c_int;
    fn cd_spawn(c: *mut CdGen, x: *mut c_int, z: *mut c_int);
    fn cd_slime(seed: u64, cx: c_int, cz: c_int) -> c_int;
    fn cd_biome_name(mc: c_int, id: c_int) -> *const c_char;
    fn cd_biome_colors(out: *mut [u8; 3]);
}

/// cubiomes' MCVersion for a server version, for 1.18 and later only (the versions with today's
/// world generation). None = can't predict.
pub fn mc_enum(version: &str) -> Option<i32> {
    let p: Vec<u32> = version.split(['.', '-', ' ']).take(3).map_while(|s| s.parse().ok()).collect();
    let (a, b, c) = (*p.first()?, *p.get(1)?, p.get(2).copied().unwrap_or(0));
    Some(match (a, b, c) {
        (1, 18, _) => 22,
        (1, 19, 0..=2) => 23,
        (1, 19, _) => 24,
        (1, 20, _) => 25,
        (1, 21, 0..=1) => 26,
        (1, 21, 2..=3) => 27,
        (1, 21, 4) => 28,
        (1, 21, 5) => 29,
        (1, 21, 6..=8) => 30,
        (1, 21, 9..=10) => 31,
        (1, 21, 11) => 32,
        (26, 1, _) => 33,
        (26, 2, _) => 34,
        (26, 3, _) => 35,
        _ => return None,
    })
}

pub const DIM_NETHER: i32 = -1;
pub const DIM_OVERWORLD: i32 = 0;
pub const DIM_END: i32 = 1;
pub const LARGE_BIOMES: u32 = 0x1;

/// A cubiomes generator for one seed and dimension. Not shared between threads.
pub struct Gen { ptr: *mut CdGen, pub mc: i32, pub seed: u64 }

impl Gen {
    pub fn new(mc: i32, seed: u64, dim: i32, large_biomes: bool) -> Option<Self> {
        let ptr = unsafe { cd_new(mc, if large_biomes { LARGE_BIOMES } else { 0 }, seed, dim) };
        (!ptr.is_null()).then_some(Self { ptr, mc, seed })
    }
    /// Biome id at a block position (scale 1) or biome cell (scale 4).
    pub fn biome_at(&self, scale: i32, x: i32, y: i32, z: i32) -> i32 { unsafe { cd_biome_at(self.ptr, scale, x, y, z) } }
    /// Biome ids for an area, row-major (z then x). None if cubiomes reported an error.
    pub fn biomes(&self, scale: i32, x: i32, z: i32, sx: i32, sz: i32, y: i32) -> Option<Vec<i32>> {
        if sx <= 0 || sz <= 0 || sx as i64 * sz as i64 > 4_000_000 { return None; }
        let mut out = vec![0i32; (sx * sz) as usize];
        let err = unsafe { cd_biomes(self.ptr, scale, x, z, sx, sz, y, out.as_mut_ptr()) };
        (err == 0).then_some(out)
    }
    pub fn viable(&self, stype: i32, x: i32, z: i32) -> bool { unsafe { cd_viable(self.ptr, stype, x, z) != 0 } }
    pub fn strongholds(&self, n: usize) -> Vec<(i32, i32)> {
        let n = n.min(128);
        let (mut xs, mut zs) = (vec![0; n], vec![0; n]);
        let k = unsafe { cd_strongholds(self.ptr, n as c_int, xs.as_mut_ptr(), zs.as_mut_ptr()) } as usize;
        (0..k.min(n)).map(|i| (xs[i], zs[i])).collect()
    }
    pub fn spawn(&self) -> (i32, i32) { let (mut x, mut z) = (0, 0); unsafe { cd_spawn(self.ptr, &mut x, &mut z) }; (x, z) }
}

impl Drop for Gen { fn drop(&mut self) { unsafe { cd_free(self.ptr) } } }

/// Structure types (cubiomes' StructureType numbers) the map offers, with names and dimension.
pub const STRUCTURES: &[(i32, &str, &str, i32)] = &[
    (5, "village", "Village", DIM_OVERWORLD),
    (1, "desert_pyramid", "Desert temple", DIM_OVERWORLD),
    (2, "jungle_temple", "Jungle temple", DIM_OVERWORLD),
    (3, "swamp_hut", "Witch hut", DIM_OVERWORLD),
    (4, "igloo", "Igloo", DIM_OVERWORLD),
    (6, "ocean_ruin", "Ocean ruin", DIM_OVERWORLD),
    (7, "shipwreck", "Shipwreck", DIM_OVERWORLD),
    (8, "monument", "Ocean monument", DIM_OVERWORLD),
    (9, "mansion", "Woodland mansion", DIM_OVERWORLD),
    (10, "pillager_outpost", "Pillager outpost", DIM_OVERWORLD),
    (11, "ruined_portal", "Ruined portal", DIM_OVERWORLD),
    (13, "ancient_city", "Ancient city", DIM_OVERWORLD),
    (24, "trail_ruins", "Trail ruins", DIM_OVERWORLD),
    (25, "trial_chambers", "Trial chambers", DIM_OVERWORLD),
    (18, "fortress", "Nether fortress", DIM_NETHER),
    (19, "bastion_remnant", "Bastion remnant", DIM_NETHER),
    (12, "ruined_portal_nether", "Ruined portal", DIM_NETHER),
    (21, "end_city", "End city", DIM_END),
];

/// Structure attempts in regions overlapping a block area, kept only where biomes allow them.
/// Returns (x, z) block positions.
pub fn structures_in(g: &Gen, stype: i32, x0: i32, z0: i32, x1: i32, z1: i32) -> Vec<(i32, i32)> {
    let rs = unsafe { cd_region_size(stype, g.mc) };
    if rs <= 0 { return vec![]; }
    let span = rs * 16;
    let (rx0, rz0, rx1, rz1) = (x0.div_euclid(span), z0.div_euclid(span), x1.div_euclid(span), z1.div_euclid(span));
    if (rx1 - rx0 + 1) as i64 * (rz1 - rz0 + 1) as i64 > 20_000 { return vec![]; }
    let mut out = vec![];
    for rz in rz0..=rz1 {
        for rx in rx0..=rx1 {
            let (mut x, mut z) = (0, 0);
            if unsafe { cd_structure_pos(stype, g.mc, g.seed, rx, rz, &mut x, &mut z) } == 0 { continue; }
            if x < x0 || x > x1 || z < z0 || z > z1 { continue; }
            if g.viable(stype, x, z) { out.push((x, z)); }
        }
    }
    out
}

pub fn slime_chunk(seed: u64, cx: i32, cz: i32) -> bool { unsafe { cd_slime(seed, cx, cz) != 0 } }

pub fn biome_name(mc: i32, id: i32) -> Option<String> {
    let p = unsafe { cd_biome_name(mc, id) };
    if p.is_null() { return None; }
    Some(unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned())
}

pub fn biome_colours() -> Vec<[u8; 3]> {
    let mut c = vec![[0u8; 3]; 256];
    unsafe { cd_biome_colors(c.as_mut_ptr()) };
    c
}

// ---------- world settings ------------------------------------------------------------------------

use fastnbt::Value;
use serde::Serialize;
use std::collections::HashMap;

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DimGen {
    pub dim: &'static str,
    /// True only for the standard generator (or Large Biomes) of that dimension.
    pub supported: bool,
    pub large_biomes: bool,
    /// Plain-English reason when not supported, or a caution when supported (e.g. amplified).
    pub note: Option<String>,
}

#[derive(Serialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorldGen {
    pub seed: Option<i64>,
    pub structures: bool,
    pub dims: Vec<DimGen>,
    /// Datapacks other than Minecraft's own, which may change world generation.
    pub extra_datapacks: Vec<String>,
    /// Where the settings came from (for the "About" text).
    pub source: Option<&'static str>,
}

fn read_gz_nbt(p: &std::path::Path) -> Option<HashMap<String, Value>> {
    use std::io::Read;
    let raw = std::fs::read(p).ok()?;
    if raw.len() > 8_000_000 { return None; }
    let mut nbt = Vec::new();
    if raw.starts_with(&[0x1f, 0x8b]) { flate2::read::GzDecoder::new(&raw[..]).take(64_000_000).read_to_end(&mut nbt).ok()?; } else { nbt = raw; }
    fastnbt::from_bytes(&nbt).ok()
}

fn get<'a>(m: &'a HashMap<String, Value>, k: &str) -> Option<&'a HashMap<String, Value>> { match m.get(k) { Some(Value::Compound(c)) => Some(c), _ => None } }
fn s<'a>(m: &'a HashMap<String, Value>, k: &str) -> Option<&'a str> { match m.get(k) { Some(Value::String(x)) => Some(x), _ => None } }

/// One dimension's generator: standard ones are supported; anything else is not predicted.
fn dim_gen(dim: &'static str, key: &str, dims: Option<&HashMap<String, Value>>) -> DimGen {
    let no = |why: &str| DimGen { dim, supported: false, large_biomes: false, note: Some(why.into()) };
    let Some(d) = dims.and_then(|d| get(d, key)) else { return no("This world doesn’t say how this dimension is made.") };
    let Some(g) = get(d, "generator") else { return no("This world doesn’t say how this dimension is made.") };
    if s(g, "type") != Some("minecraft:noise") { return no("This dimension uses a custom or flat generator, which can’t be predicted."); }
    let settings = s(g, "settings");
    let bs = get(g, "biome_source");
    let (bt, preset) = (bs.and_then(|b| s(b, "type")), bs.and_then(|b| s(b, "preset")));
    match (key, settings, bt, preset) {
        ("minecraft:overworld", Some("minecraft:overworld"), Some("minecraft:multi_noise"), Some("minecraft:overworld")) => DimGen { dim, supported: true, large_biomes: false, note: None },
        ("minecraft:overworld", Some("minecraft:large_biomes"), Some("minecraft:multi_noise"), Some("minecraft:overworld")) => DimGen { dim, supported: true, large_biomes: true, note: Some("Large Biomes world.".into()) },
        ("minecraft:overworld", Some("minecraft:amplified"), Some("minecraft:multi_noise"), Some("minecraft:overworld")) => DimGen { dim, supported: true, large_biomes: false, note: Some("Amplified world: biomes match, but some structures that depend on terrain may not.".into()) },
        ("minecraft:the_nether", Some("minecraft:nether"), Some("minecraft:multi_noise"), Some("minecraft:nether")) => DimGen { dim, supported: true, large_biomes: false, note: None },
        ("minecraft:the_end", Some("minecraft:end"), Some("minecraft:the_end"), _) => DimGen { dim, supported: true, large_biomes: false, note: None },
        _ => no("This dimension uses custom world settings, which can’t be predicted."),
    }
}

/// Seed and generator settings of a world, from `data/minecraft/world_gen_settings.dat` (26.x)
/// or `level.dat` → `Data.WorldGenSettings` (1.16–1.21). Read-only.
pub fn world_settings(server: &std::path::Path, level: &str) -> WorldGen {
    let w = server.join(level);
    let modern = read_gz_nbt(&w.join("data").join("minecraft").join("world_gen_settings.dat"));
    let level_dat = read_gz_nbt(&w.join("level.dat"));
    let data = level_dat.as_ref().and_then(|l| get(l, "Data"));
    let (gen, source) = match (&modern, data.and_then(|d| get(d, "WorldGenSettings"))) {
        (Some(m), _) if get(m, "data").is_some() => (get(m, "data"), "world_gen_settings.dat"),
        (_, Some(g)) => (Some(g), "level.dat"),
        _ => (None, "none"),
    };
    let Some(gen) = gen else { return WorldGen::default() };
    let seed = match gen.get("seed") { Some(Value::Long(v)) => Some(*v), _ => None };
    let structures = !matches!(gen.get("generate_structures").or_else(|| gen.get("generate_features")), Some(Value::Byte(0)));
    let dims = get(gen, "dimensions");
    let dims = vec![dim_gen("overworld", "minecraft:overworld", dims), dim_gen("nether", "minecraft:the_nether", dims), dim_gen("end", "minecraft:the_end", dims)];
    let extra_datapacks = data.and_then(|d| get(d, "DataPacks")).and_then(|p| match p.get("Enabled") { Some(Value::List(l)) => Some(l.clone()), _ => None })
        .unwrap_or_default().iter().filter_map(|v| match v { Value::String(x) => Some(x.clone()), _ => None })
        // Minecraft's own feature packs and the loaders' built-in packs (they hold mods' data, and
        // mods are checked separately).
        .filter(|n| !(n == "vanilla" || n.starts_with("minecraft:") || matches!(n.as_str(), "bundle" | "trade_rebalance" | "redstone_experiments" | "minecart_improvements" | "fabric" | "paper" | "mod_resources" | "mod_data") || n.starts_with("fabric") || n.starts_with("mod:") || n.starts_with("builtin/")))
        .collect();
    WorldGen { seed, structures, dims, extra_datapacks, source: Some(source) }
}

// ---------- commands ----------------------------------------------------------------------------

use crate::commands4::St;
use crate::error::{AppError, Result};

/// cubiomes versions compared with a real server's `/locate` (2026-11-28, see PROGRESS.md), with
/// the server version used. Prediction is only offered for these.
pub const CHECKED: &[(i32, &str)] = &[(25, "1.20.1"), (26, "1.21.1"), (35, "26.3")];

/// Structure types that disagreed with the real server on that version: not offered there.
const WRONG: &[(i32, &str)] = &[(25, "trail_ruins"), (35, "trail_ruins"), (35, "end_city"), (26, "desert_pyramid")];

/// Structure types confirmed on that version (a predicted one was really there).
const CONFIRMED: &[(i32, &[&str])] = &[
    (25, &["village", "desert_pyramid", "jungle_temple", "swamp_hut", "igloo", "ocean_ruin", "shipwreck", "monument", "mansion", "pillager_outpost", "ruined_portal", "ancient_city", "fortress", "bastion_remnant", "end_city"]),
    (26, &["village", "jungle_temple", "swamp_hut", "igloo", "ocean_ruin", "shipwreck", "monument", "mansion", "pillager_outpost", "ruined_portal", "ancient_city", "trail_ruins", "trial_chambers", "fortress", "bastion_remnant", "end_city"]),
    (35, &["village", "jungle_temple", "swamp_hut", "igloo", "ocean_ruin", "shipwreck", "monument", "mansion", "pillager_outpost", "ruined_portal", "ancient_city", "trial_chambers", "fortress", "bastion_remnant"]),
];

/// Types whose generation also depends on terrain height, which cubiomes can't fully check
/// (its own documentation says they may show where none generated).
const TERRAIN: &[&str] = &["desert_pyramid", "jungle_temple", "mansion"];

/// "checked", "uncertain" (shown with a warning) or "off" (not offered), with a reason.
pub fn structure_status(mc: i32, key: &str) -> (&'static str, Option<&'static str>) {
    if WRONG.contains(&(mc, key)) { return ("off", Some("Predictions for this didn’t match the real game on this version, so it’s off.")); }
    if mc == 25 && key == "trial_chambers" { return ("off", Some("Not in this Minecraft version.")); }
    let confirmed = CONFIRMED.iter().any(|(m, ks)| *m == mc && ks.contains(&key));
    if TERRAIN.contains(&key) { return ("uncertain", Some("Also depends on the terrain, so some shown may not be there.")); }
    if !confirmed { return ("uncertain", Some("Not checked against the real game on this version yet.")); }
    ("checked", None)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeedInfo {
    /// Why prediction is off for this whole server (version, mods, missing seed…), or None.
    pub blocked: Option<String>,
    /// The world seed as text (64-bit, too big for JavaScript numbers).
    pub seed: Option<String>,
    pub version: String,
    /// Compared with the real server's /locate for this version.
    pub checked: bool,
    pub world: WorldGen,
    /// Things that may make predictions wrong even though they're shown.
    pub cautions: Vec<String>,
    pub structures: Vec<StructureKind>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StructureKind { pub key: &'static str, pub label: &'static str, pub dim: &'static str, pub status: &'static str, pub note: Option<&'static str> }

fn dim_key(d: i32) -> &'static str { match d { DIM_NETHER => "nether", DIM_END => "end", _ => "overworld" } }
fn dim_num(s: &str) -> Result<i32> { match s { "overworld" => Ok(DIM_OVERWORLD), "nether" => Ok(DIM_NETHER), "end" => Ok(DIM_END), _ => Err(AppError::Invalid("Unknown dimension.".into())) } }

/// Mods (other than the ones Optimise server added) on a mod-loader server: they may change world generation.
fn other_mods(dir: &std::path::Path, software: &str) -> Vec<String> {
    if !matches!(software, "Fabric" | "Quilt" | "Forge" | "NeoForge") { return vec![]; }
    let ours: Vec<String> = crate::optimise::load_applied(dir).map(|a| a.mods.into_iter().map(|m| m.file_name.to_lowercase()).collect()).unwrap_or_default();
    let Ok(rd) = std::fs::read_dir(dir.join("mods")) else { return vec![] };
    let mut v: Vec<String> = rd.flatten().map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| n.to_lowercase().ends_with(".jar") && !ours.contains(&n.to_lowercase())).collect();
    v.sort();
    v
}

struct Ctx { mc: i32, seed: u64, world: WorldGen }

fn context(st: &crate::state::AppState, id: &str) -> Result<(SeedInfo, Option<Ctx>)> {
    let (dir, i) = st.instance(id)?;
    let mc = mc_enum(&i.mc_version);
    let structures = STRUCTURES.iter().map(|(_, k, l, d)| { let (status, note) = structure_status(mc.unwrap_or(0), k); StructureKind { key: k, label: l, dim: dim_key(*d), status, note } }).collect();
    let checked_with = mc.and_then(|m| CHECKED.iter().find(|c| c.0 == m)).map(|c| c.1);
    let mut info = SeedInfo { blocked: None, seed: None, version: i.mc_version.clone(), checked: checked_with.is_some(), world: WorldGen::default(), cautions: vec![], structures };
    if i.software == "Velocity" { info.blocked = Some("Velocity is a proxy and has no world.".into()); return Ok((info, None)); }
    // The seed is shown (Worlds tab) even where prediction is off.
    let level0 = crate::commands4::level_name(&dir);
    if crate::worlds::valid_name(&level0) { info.seed = world_settings(&dir, &level0).seed.map(|s| s.to_string()); }
    let (Some(mc), Some(with)) = (mc, checked_with) else {
        info.blocked = Some(format!("Seed prediction has been checked against the real game for Minecraft 1.20.x, 1.21–1.21.1 and 26.3 only. This server runs {}, so it’s off rather than possibly wrong.", i.mc_version));
        return Ok((info, None));
    };
    let level = crate::commands4::level_name(&dir);
    if !crate::worlds::valid_name(&level) { info.blocked = Some("The world folder name in server.properties isn’t one CubeDock can read safely.".into()); return Ok((info, None)); }
    let world = world_settings(&dir, &level);
    info.world = world.clone();
    let Some(seed) = world.seed else {
        info.blocked = Some("The world hasn’t been created yet, so its seed isn’t known. Start the server once.".into());
        return Ok((info, None));
    };
    info.seed = Some(seed.to_string());
    let mods = other_mods(&dir, &i.software);
    if !mods.is_empty() {
        info.blocked = Some(format!("This server has mods ({}{}), and mods can change how the world is made, so predictions could be wrong. Seed prediction is off.",
            mods.iter().take(3).cloned().collect::<Vec<_>>().join(", "), if mods.len() > 3 { format!(" and {} more", mods.len() - 3) } else { String::new() }));
        return Ok((info, None));
    }
    if !world.extra_datapacks.is_empty() {
        info.cautions.push(format!("Datapacks are on ({}). If one changes world generation, predictions won’t match.", world.extra_datapacks.join(", ")));
    }
    if matches!(i.software.as_str(), "Paper" | "Purpur" | "Folia" | "Spigot" | "CraftBukkit") {
        info.cautions.push("A plugin that makes its own terrain would make predictions wrong. Most plugins don’t.".into());
    }
    if !world.structures { info.cautions.push("This world was made with structures turned off.".into()); }
    if with != i.mc_version { info.cautions.push(format!("Checked against Minecraft {with}; {} uses the same world generation in the predictor, but wasn’t checked itself.", i.mc_version)); }
    info.cautions.push("Chunks made by an older Minecraft version keep their old terrain.".into());
    Ok((info, Some(Ctx { mc, seed: seed as u64, world })))
}

fn dim_ok(c: &Ctx, d: i32) -> Result<bool> {
    let g = c.world.dims.iter().find(|x| x.dim == dim_key(d)).ok_or_else(|| AppError::Invalid("Unknown dimension.".into()))?;
    if !g.supported { return Err(AppError::Invalid(g.note.clone().unwrap_or_else(|| "This dimension can’t be predicted.".into()))); }
    Ok(g.large_biomes)
}

#[tauri::command]
pub async fn seed_info(st: St<'_>, id: String) -> Result<SeedInfo> { Ok(context(&st, &id)?.0) }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiomeTile { pub png_base64: String, pub cells: u32, pub names: Vec<(i32, String)> }

/// Predicted biomes for a 512×512-block area (one map region), one pixel per 4×4 blocks.
#[tauri::command]
pub async fn seed_biomes(st: St<'_>, id: String, dim: String, rx: i32, rz: i32) -> Result<BiomeTile> {
    use base64::Engine;
    let (_, ctx) = context(&st, &id)?;
    let c = ctx.ok_or_else(|| AppError::Invalid("Seed prediction is off for this server.".into()))?;
    let d = dim_num(&dim)?;
    let large = dim_ok(&c, d)?;
    if rx.abs() > 60_000 || rz.abs() > 60_000 { return Err(AppError::Invalid("Outside the world.".into())); }
    tokio::task::spawn_blocking(move || {
        let g = Gen::new(c.mc, c.seed, d, large).ok_or_else(|| AppError::Other("Couldn’t start the predictor.".into()))?;
        // Biome cells are 4 blocks; y 16 cells = height 64 (sea level) in the Overworld.
        let ids = g.biomes(4, rx * 128, rz * 128, 128, 128, 16).ok_or_else(|| AppError::Other("The predictor couldn’t make this area.".into()))?;
        let cols = biome_colours();
        let mut px = Vec::with_capacity(128 * 128 * 4);
        let mut seen: Vec<i32> = vec![];
        for &b in &ids {
            let c = if (0..256).contains(&b) { cols[b as usize] } else { [0, 0, 0] };
            px.extend_from_slice(&[c[0], c[1], c[2], 255]);
            if !seen.contains(&b) { seen.push(b); }
        }
        let mut png_out = Vec::new();
        {
            let mut e = png::Encoder::new(&mut png_out, 128, 128);
            e.set_color(png::ColorType::Rgba);
            e.set_depth(png::BitDepth::Eight);
            e.write_header().map_err(|e| AppError::Other(e.to_string()))?.write_image_data(&px).map_err(|e| AppError::Other(e.to_string()))?;
        }
        let names = seen.into_iter().filter_map(|b| biome_name(c.mc, b).map(|n| (b, n))).collect();
        Ok(BiomeTile { png_base64: base64::engine::general_purpose::STANDARD.encode(png_out), cells: 128, names })
    }).await.map_err(|e| AppError::Other(e.to_string()))?
}

/// Biome name at one block (for the pointer readout and "what's here").
#[tauri::command]
pub async fn seed_biome_at(st: St<'_>, id: String, dim: String, x: i32, z: i32) -> Result<Option<String>> {
    let (_, ctx) = context(&st, &id)?;
    let Some(c) = ctx else { return Ok(None) };
    let d = dim_num(&dim)?;
    let large = dim_ok(&c, d)?;
    tokio::task::spawn_blocking(move || {
        let g = Gen::new(c.mc, c.seed, d, large)?;
        biome_name(c.mc, g.biome_at(4, x >> 2, 16, z >> 2))
    }).await.map_err(|e| AppError::Other(e.to_string()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found { pub key: &'static str, pub label: &'static str, pub x: i32, pub z: i32 }

fn kind(key: &str) -> Result<(i32, &'static str, &'static str, i32)> {
    STRUCTURES.iter().find(|s| s.1 == key).copied().ok_or_else(|| AppError::Invalid("Unknown structure.".into()))
}

/// Predicted structures of the given kinds inside a block area (at most 4096 × 4096 blocks).
#[allow(clippy::too_many_arguments)] // Tauri command arguments come from the UI one by one.
#[tauri::command]
pub async fn seed_structures(st: St<'_>, id: String, dim: String, kinds: Vec<String>, x0: i32, z0: i32, x1: i32, z1: i32) -> Result<Vec<Found>> {
    let (_, ctx) = context(&st, &id)?;
    let c = ctx.ok_or_else(|| AppError::Invalid("Seed prediction is off for this server.".into()))?;
    let d = dim_num(&dim)?;
    let large = dim_ok(&c, d)?;
    if !c.world.structures { return Ok(vec![]); }
    if x1 < x0 || z1 < z0 || (x1 - x0) > 4096 || (z1 - z0) > 4096 { return Err(AppError::Invalid("Area too large.".into())); }
    let ks: Vec<_> = kinds.iter().take(32).map(|k| kind(k)).collect::<Result<_>>()?;
    tokio::task::spawn_blocking(move || {
        let g = Gen::new(c.mc, c.seed, d, large).ok_or_else(|| AppError::Other("Couldn’t start the predictor.".into()))?;
        let mut out = vec![];
        for (t, k, l, kd) in ks {
            if kd != d || structure_status(c.mc, k).0 == "off" { continue; }
            for (x, z) in structures_in(&g, t, x0, z0, x1, z1) { out.push(Found { key: k, label: l, x, z }); }
        }
        Ok(out)
    }).await.map_err(|e| AppError::Other(e.to_string()))?
}

/// Nearest predicted structure of one kind to a point, searching outwards up to `max` blocks.
#[tauri::command]
pub async fn seed_nearest(st: St<'_>, id: String, kind_key: String, x: i32, z: i32, max: Option<i32>) -> Result<Option<Found>> {
    let (_, ctx) = context(&st, &id)?;
    let c = ctx.ok_or_else(|| AppError::Invalid("Seed prediction is off for this server.".into()))?;
    let (t, k, l, d) = kind(&kind_key)?;
    if let ("off", Some(why)) = structure_status(c.mc, k) { return Err(AppError::Invalid(why.into())); }
    let large = dim_ok(&c, d)?;
    let max = max.unwrap_or(10_000).clamp(512, 30_000);
    tokio::task::spawn_blocking(move || {
        let g = Gen::new(c.mc, c.seed, d, large).ok_or_else(|| AppError::Other("Couldn’t start the predictor.".into()))?;
        let mut r = 512;
        while r <= max * 2 {
            let mut best: Option<(i64, i32, i32)> = None;
            for (sx, sz) in structures_in(&g, t, x - r, z - r, x + r, z + r) {
                let dd = (sx as i64 - x as i64).pow(2) + (sz as i64 - z as i64).pow(2);
                if best.is_none_or(|b| dd < b.0) { best = Some((dd, sx, sz)); }
            }
            // Only trust a hit closer than the searched radius (something nearer can't be outside the box).
            if let Some((dd, sx, sz)) = best { if dd <= (r as i64).pow(2) && (dd as f64).sqrt() <= max as f64 { return Ok(Some(Found { key: k, label: l, x: sx, z: sz })); } }
            r *= 2;
            if r > 4096 { break; }
        }
        Ok(None)
    }).await.map_err(|e| AppError::Other(e.to_string()))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Landmarks { pub spawn: Option<(i32, i32)>, pub strongholds: Vec<(i32, i32)> }

/// Predicted world spawn and the nearest 128 strongholds (Overworld).
#[tauri::command]
pub async fn seed_landmarks(st: St<'_>, id: String) -> Result<Landmarks> {
    let (_, ctx) = context(&st, &id)?;
    let c = ctx.ok_or_else(|| AppError::Invalid("Seed prediction is off for this server.".into()))?;
    let large = dim_ok(&c, DIM_OVERWORLD)?;
    tokio::task::spawn_blocking(move || {
        let g = Gen::new(c.mc, c.seed, DIM_OVERWORLD, large).ok_or_else(|| AppError::Other("Couldn’t start the predictor.".into()))?;
        let strongholds = if c.world.structures { g.strongholds(128) } else { vec![] };
        Ok(Landmarks { spawn: Some(g.spawn()), strongholds })
    }).await.map_err(|e| AppError::Other(e.to_string()))?
}

/// Slime chunks in a chunk area (at most 256 × 256 chunks), as chunk coordinates. Overworld only.
#[tauri::command]
pub async fn seed_slime(st: St<'_>, id: String, cx0: i32, cz0: i32, cx1: i32, cz1: i32) -> Result<Vec<(i32, i32)>> {
    let (_, ctx) = context(&st, &id)?;
    let c = ctx.ok_or_else(|| AppError::Invalid("Seed prediction is off for this server.".into()))?;
    if cx1 < cx0 || cz1 < cz0 || cx1 - cx0 > 256 || cz1 - cz0 > 256 { return Err(AppError::Invalid("Area too large.".into())); }
    let mut v = vec![];
    for cz in cz0..=cz1 { for cx in cx0..=cx1 { if slime_chunk(c.seed, cx, cz) { v.push((cx, cz)); } } }
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn structure_status_follows_the_real_checks() {
        assert_eq!(structure_status(35, "trail_ruins").0, "off");
        assert_eq!(structure_status(35, "end_city").0, "off");
        assert_eq!(structure_status(26, "end_city").0, "checked");
        assert_eq!(structure_status(26, "desert_pyramid").0, "off");
        assert_eq!(structure_status(25, "trial_chambers").0, "off");
        assert_eq!(structure_status(35, "village").0, "checked");
        assert_eq!(structure_status(35, "mansion").0, "uncertain");
        assert_eq!(structure_status(35, "desert_pyramid").0, "uncertain");
        assert_eq!(structure_status(35, "ruined_portal_nether").0, "uncertain");
    }

    #[test]
    fn versions_map_to_cubiomes() {
        assert_eq!(mc_enum("26.3"), Some(35));
        assert_eq!(mc_enum("1.21.4"), Some(28));
        assert_eq!(mc_enum("1.20.1"), Some(25));
        assert_eq!(mc_enum("1.17.1"), None);
        assert_eq!(mc_enum("27.1"), None);
        assert_eq!(mc_enum("junk"), None);
    }

    #[test]
    fn reads_world_settings_of_real_test_worlds() {
        let base = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.testdata/servers");
        for w in ["live-fabric-26.3", "live-vanilla-26.3", "live-forge-1.20.1", "live-neoforge-1.21.1"] {
            let s = world_settings(&base.join(w), "world");
            eprintln!("{w}: {s:?}");
            if base.join(w).join("world").is_dir() {
                assert!(s.seed.is_some(), "{w}: seed");
                assert!(s.dims.iter().all(|d| d.supported), "{w}: {:?}", s.dims);
            }
        }
    }

    /// Prints predictions to compare by hand with a real server's /locate (run with --ignored).
    /// CUBEDOCK_SEED and CUBEDOCK_MC (cubiomes number) pick the world.
    #[test]
    #[ignore]
    fn print_predictions_for_locate_check() {
        let seed: i64 = std::env::var("CUBEDOCK_SEED").unwrap().parse().unwrap();
        let mc: i32 = std::env::var("CUBEDOCK_MC").map(|v| v.parse().unwrap()).unwrap_or(35);
        for d in [DIM_OVERWORLD, DIM_NETHER, DIM_END] {
            let g = Gen::new(mc, seed as u64, d, false).unwrap();
            for (t, k, _, kd) in STRUCTURES { if *kd != d { continue; }
                let mut v = structures_in(&g, *t, -8000, -8000, 8000, 8000);
                v.sort_by_key(|(x, z)| (*x as i64).pow(2) + (*z as i64).pow(2));
                eprintln!("PRED {k}: {:?}", v.first());
                if let Ok(want) = std::env::var("CUBEDOCK_ALL") { if want.split(',').any(|w| w == *k) { eprintln!("ALL {k}: {:?}", &v[..v.len().min(8)]); } }
            }
            if d == DIM_OVERWORLD { eprintln!("PRED stronghold: {:?}", g.strongholds(3)); eprintln!("PRED spawn: {:?}", g.spawn());
                for (x, z) in [(0, 0), (500, -300), (-1200, 800)] { eprintln!("PRED biome {x},{z}: {:?}", biome_name(mc, g.biome_at(1, x, 64, z))); } }
        }
    }

    #[test]
    fn cubiomes_runs() {
        let g = Gen::new(35, 12345, DIM_OVERWORLD, false).unwrap();
        let b = g.biome_at(4, 0, 16, 0);
        let name = biome_name(35, b).unwrap();
        let area = g.biomes(4, -8, -8, 16, 16, 16).unwrap();
        assert_eq!(area.len(), 256);
        let sh = g.strongholds(3);
        let sp = g.spawn();
        let v = structures_in(&g, 5, -3000, -3000, 3000, 3000);
        eprintln!("seed 12345 @26.3: biome at 0,0 = {name}; strongholds {sh:?}; spawn {sp:?}; {} villages within 3000", v.len());
        assert_eq!(sh.len(), 3);
        assert!(!v.is_empty());
        assert_eq!(biome_colours().len(), 256);
    }
}
