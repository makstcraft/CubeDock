//! World map, Phase 3F stage 2: top-down render of one region (512×512 blocks, 1 px per block)
//! and a tile cache in the app's own cache folder.
//!
//! - World files are only read (see `worldread`). Tiles are written only inside
//!   `<app cache>/map/<server id>/…`, atomically.
//! - A tile is re-rendered only when its region file's size or modification time changed.
//! - One render at a time for the whole app, so the map never competes with a server for CPU.
//!   Renders are refused while that server is pre-generating.
//! - Colours are CubeDock's own table (no game textures). Unknown blocks are drawn grey and
//!   counted, so the UI can say what it didn't recognise.
//! - Nether: the bedrock roof is skipped by starting at Y 100 (a slice view), stated in the UI.

use crate::error::{AppError, Result};
use crate::worldread::{ChunkError, Region};
use crate::worlds::Dim;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Bump when the colour table or drawing changes, so old tiles are redrawn.
pub const RENDER_VERSION: u32 = 4;
pub const NETHER_SLICE_Y: i32 = 100;

// ---------- colours -----------------------------------------------------------------------------

type Rgb = [u8; 3];

const UNKNOWN: Rgb = [128, 128, 128];
const WATER: Rgb = [52, 92, 176];

/// Blocks never drawn: the column continues below them.
fn invisible(n: &str) -> bool {
    matches!(n, "air" | "cave_air" | "void_air" | "light" | "barrier" | "structure_void" | "glass" | "glass_pane"
        | "tripwire" | "string" | "torch" | "wall_torch" | "soul_torch" | "soul_wall_torch" | "redstone_torch" | "redstone_wall_torch"
        | "lever" | "rail" | "powered_rail" | "detector_rail" | "activator_rail" | "ladder" | "chain" | "iron_chain")
        || n.ends_with("_glass") || n.ends_with("_glass_pane") || n.ends_with("_button") || n.ends_with("_pressure_plate")
        || n.ends_with("_sign") || n.ends_with("_banner")
}

fn is_water(n: &str) -> bool { matches!(n, "water" | "bubble_column" | "kelp" | "kelp_plant" | "seagrass" | "tall_seagrass") }

const DYES: &[(&str, Rgb)] = &[
    ("white", [233, 236, 236]), ("light_gray", [142, 142, 134]), ("gray", [62, 68, 71]), ("black", [21, 21, 26]),
    ("brown", [114, 71, 40]), ("red", [160, 39, 34]), ("orange", [240, 118, 19]), ("yellow", [248, 197, 39]),
    ("lime", [112, 185, 25]), ("green", [84, 109, 27]), ("cyan", [21, 137, 145]), ("light_blue", [58, 175, 217]),
    ("blue", [53, 57, 157]), ("purple", [121, 42, 172]), ("magenta", [189, 68, 179]), ("pink", [237, 141, 172]),
];

const WOODS: &[(&str, Rgb)] = &[
    ("oak", [162, 130, 78]), ("spruce", [114, 84, 48]), ("birch", [196, 179, 123]), ("jungle", [160, 115, 80]),
    ("acacia", [168, 90, 50]), ("dark_oak", [66, 43, 20]), ("mangrove", [117, 54, 48]), ("cherry", [226, 178, 172]),
    ("pale_oak", [228, 218, 216]), ("bamboo", [193, 173, 80]), ("crimson", [101, 48, 70]), ("warped", [43, 104, 99]),
];

const EXACT: &[(&str, Rgb)] = &[
    ("grass_block", [96, 148, 58]), ("short_grass", [92, 142, 54]), ("tall_grass", [92, 142, 54]), ("fern", [86, 134, 52]),
    ("large_fern", [86, 134, 52]), ("dirt", [134, 96, 67]), ("coarse_dirt", [119, 85, 59]), ("rooted_dirt", [144, 103, 76]),
    ("podzol", [91, 63, 24]), ("mycelium", [111, 99, 105]), ("dirt_path", [148, 121, 65]), ("farmland", [108, 72, 44]),
    ("mud", [60, 57, 60]), ("clay", [160, 166, 179]), ("moss_block", [89, 109, 45]), ("moss_carpet", [89, 109, 45]),
    ("stone", [125, 125, 125]), ("cobblestone", [118, 118, 118]), ("mossy_cobblestone", [110, 118, 94]), ("deepslate", [80, 80, 82]),
    ("cobbled_deepslate", [77, 77, 80]), ("granite", [149, 103, 85]), ("diorite", [188, 188, 188]), ("andesite", [136, 136, 136]),
    ("tuff", [108, 109, 102]), ("calcite", [223, 224, 220]), ("dripstone_block", [134, 107, 92]), ("pointed_dripstone", [134, 107, 92]),
    ("gravel", [131, 127, 126]), ("sand", [219, 207, 163]), ("sandstone", [216, 203, 155]), ("red_sand", [190, 102, 33]),
    ("red_sandstone", [181, 97, 31]), ("suspicious_sand", [219, 207, 163]), ("suspicious_gravel", [131, 127, 126]),
    ("snow", [249, 254, 254]), ("snow_block", [249, 254, 254]), ("powder_snow", [248, 253, 253]), ("ice", [145, 183, 253]),
    ("packed_ice", [141, 180, 250]), ("blue_ice", [116, 167, 253]), ("lava", [207, 92, 15]), ("magma_block", [142, 63, 31]),
    ("obsidian", [15, 10, 24]), ("crying_obsidian", [32, 10, 60]), ("bedrock", [85, 85, 85]), ("bricks", [150, 97, 83]),
    ("terracotta", [152, 94, 67]), ("lily_pad", [32, 128, 48]), ("sugar_cane", [148, 192, 101]), ("cactus", [85, 127, 43]),
    ("pumpkin", [198, 118, 24]), ("melon", [111, 145, 30]), ("hay_block", [166, 136, 38]), ("bookshelf", [117, 94, 59]),
    ("netherrack", [97, 38, 38]), ("nether_bricks", [44, 21, 26]), ("soul_sand", [81, 62, 50]), ("soul_soil", [75, 57, 46]),
    ("basalt", [80, 81, 86]), ("blackstone", [42, 35, 40]), ("glowstone", [171, 131, 84]), ("nether_wart_block", [114, 2, 2]),
    ("warped_wart_block", [22, 119, 121]), ("crimson_nylium", [130, 31, 31]), ("warped_nylium", [43, 114, 101]),
    ("shroomlight", [240, 146, 70]), ("nether_quartz_ore", [117, 65, 62]), ("nether_gold_ore", [115, 54, 42]),
    ("ancient_debris", [94, 66, 58]), ("end_stone", [219, 222, 158]), ("end_stone_bricks", [218, 224, 162]),
    ("purpur_block", [169, 125, 169]), ("chorus_plant", [93, 57, 93]), ("chorus_flower", [151, 120, 151]),
    ("sculk", [12, 29, 36]), ("amethyst_block", [133, 97, 191]), ("budding_amethyst", [132, 96, 186]),
    ("brown_mushroom_block", [149, 111, 81]), ("red_mushroom_block", [200, 46, 45]), ("mushroom_stem", [203, 196, 185]),
    ("prismarine", [99, 156, 151]), ("dark_prismarine", [51, 91, 75]), ("sea_lantern", [172, 199, 190]),
    ("iron_block", [220, 220, 220]), ("gold_block", [246, 208, 61]), ("diamond_block", [98, 237, 228]), ("emerald_block", [42, 203, 87]),
    ("copper_block", [192, 107, 79]), ("chest", [161, 113, 39]), ("crafting_table", [120, 73, 42]), ("furnace", [110, 110, 110]),
    ("vine", [56, 100, 30]), ("azalea", [101, 124, 47]), ("flowering_azalea", [112, 121, 64]), ("big_dripleaf", [112, 141, 46]),
    ("pale_moss_block", [107, 112, 104]), ("pale_moss_carpet", [107, 112, 104]), ("mangrove_roots", [74, 59, 38]),
    ("muddy_mangrove_roots", [70, 59, 44]), ("bamboo", [93, 144, 19]), ("sweet_berry_bush", [72, 110, 40]),
    ("grass", [92, 142, 54]), ("bush", [82, 128, 48]), ("firefly_bush", [86, 118, 52]), ("brown_mushroom", [153, 116, 92]),
    ("red_mushroom", [210, 50, 46]), ("glow_lichen", [112, 131, 121]), ("bell", [236, 196, 70]), ("leaf_litter", [150, 112, 60]),
    ("dead_bush", [148, 116, 66]), ("short_dry_grass", [196, 170, 104]), ("tall_dry_grass", [190, 162, 98]),
];

fn find(table: &[(&str, Rgb)], key: &str) -> Option<Rgb> { table.iter().find(|(k, _)| *k == key).map(|(_, c)| *c) }

/// Colour of a block by id (namespace stripped), or None when not recognised.
pub fn colour(name: &str) -> Option<Rgb> {
    let n = name.strip_prefix("minecraft:").unwrap_or(name);
    if let Some(c) = find(EXACT, n) { return Some(c); }
    if is_water(n) { return Some(WATER); }
    if let Some(rest) = n.strip_suffix("_leaves") {
        return Some(match rest { "birch" => [118, 150, 76], "spruce" => [82, 113, 82], "cherry" => [229, 172, 194], "pale_oak" => [180, 186, 170], "azalea" | "flowering_azalea" => [92, 120, 44], _ => [64, 120, 38] });
    }
    for suf in ["_wool", "_carpet", "_concrete", "_concrete_powder", "_terracotta", "_glazed_terracotta", "_bed", "_candle", "_shulker_box"] {
        if let Some(d) = n.strip_suffix(suf) { if let Some(c) = find(DYES, d) { return Some(c); } }
    }
    for suf in ["_planks", "_log", "_wood", "_stem", "_hyphae", "_slab", "_stairs", "_fence", "_fence_gate", "_door", "_trapdoor", "_roots"] {
        if let Some(w) = n.strip_suffix(suf) {
            let w = w.strip_prefix("stripped_").unwrap_or(w);
            if let Some(c) = find(WOODS, w) { return Some(c); }
        }
    }
    if n.ends_with("_ore") { return Some(if n.starts_with("deepslate_") { [80, 80, 82] } else { [125, 125, 125] }); }
    if n.contains("copper") { return Some([160, 110, 85]); }
    if n.ends_with("_tulip") || matches!(n, "dandelion" | "poppy" | "blue_orchid" | "allium" | "azure_bluet" | "oxeye_daisy" | "cornflower" | "lily_of_the_valley" | "sunflower" | "lilac" | "rose_bush" | "peony" | "torchflower" | "pink_petals" | "wildflowers") {
        return Some([120, 150, 60]);
    }
    if n.contains("coral") { return Some([200, 90, 120]); }
    // Slabs, stairs and walls of stone-like blocks take their base block's colour.
    for suf in ["_slab", "_stairs", "_wall", "s"] {
        if let Some(base) = n.strip_suffix(suf) { if let Some(c) = find(EXACT, base) { return Some(c); } }
    }
    // Worked versions of a block (polished granite, smooth sandstone, cut copper…) take its colour.
    for pre in ["polished_", "smooth_", "chiseled_", "cut_", "cracked_", "infested_", "waxed_"] {
        if let Some(base) = n.strip_prefix(pre) { if let Some(c) = colour(base) { return Some(c); } }
    }
    if n.contains("brick") || n.contains("stone") || n.contains("deepslate") || n.contains("tuff") { return Some([118, 118, 118]); }
    None
}

// ---------- render ------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TileStats {
    /// Chunks drawn.
    pub chunks: u32,
    /// Chunk slots never generated (left transparent).
    pub missing: u32,
    /// Chunks that couldn't be read now (often being saved; drawn next time).
    pub unreadable: u32,
    /// Chunks saved by a version before 1.18 (not drawn).
    pub too_old: u32,
    /// Chunks with a compression CubeDock can't read (e.g. LZ4).
    pub unsupported: u32,
    /// Most common unrecognised blocks (drawn grey), with column counts.
    pub unknown_blocks: Vec<(String, u32)>,
}

/// Image for one region: 512×512 RGBA, row-major, z down, x right. Transparent = no data.
/// What a palette entry looks like on the map, worked out once per section instead of per block.
#[derive(Clone, Copy)]
enum Look { Skip, Water, Solid(Rgb), Unknown }

fn look_of(name: &str) -> Look {
    let short = name.strip_prefix("minecraft:").unwrap_or(name);
    if invisible(short) { Look::Skip } else if is_water(short) { Look::Water } else { colour(name).map(Look::Solid).unwrap_or(Look::Unknown) }
}

/// Threads for one render: at most half the PC's cores (and 4), so a running server keeps the rest.
pub fn render_threads() -> usize {
    std::thread::available_parallelism().map(|n| (n.get() / 2).clamp(1, 4)).unwrap_or(1)
}

/// Draw one row of 32 chunks (16 block rows) into `px` (16×512 pixels) and `height`.
fn render_chunk_row(r: &Region, dim: Dim, cz: usize, px: &mut [u8], height: &mut [i32], st: &mut TileStats, unknown: &mut HashMap<String, u32>) {
    let mut looks: Vec<Look> = Vec::new();
    for cx in 0..32 {
        let chunk = match r.chunk(cx, cz) {
            Ok(c) => c,
            Err(ChunkError::Missing) => { st.missing += 1; continue }
            Err(ChunkError::Unreadable(_)) => { st.unreadable += 1; continue }
            Err(ChunkError::TooOld(_)) => { st.too_old += 1; continue }
            Err(ChunkError::UnsupportedCompression(_)) => { st.unsupported += 1; continue }
        };
        st.chunks += 1;
        // Per section: skip if all air-like; otherwise palette index → look.
        let sec_looks: Vec<Option<Vec<Look>>> = chunk.sections.iter().map(|s| {
            if let Some(u) = s.uniform() { if matches!(look_of(u), Look::Skip) { return None; } }
            looks.clear();
            looks.extend(s.palette.iter().map(|n| look_of(n)));
            Some(looks.clone())
        }).collect();
        for lz in 0..16 {
            for lx in 0..16 {
                let top = if dim == Dim::Nether { NETHER_SLICE_Y } else { i32::MAX };
                let mut water_depth = 0;
                let mut found: Option<(Rgb, i32)> = None;
                'col: for (s, sl) in chunk.sections.iter().zip(&sec_looks) {
                    let base = s.y as i32 * 16;
                    if base > top { continue; }
                    let Some(sl) = sl else { continue };
                    let start = top.saturating_sub(base).min(15);
                    for ly in (0..=start as usize).rev() {
                        let i = s.block_index(lx, ly, lz);
                        match sl.get(i).copied().unwrap_or(Look::Skip) {
                            Look::Skip => continue,
                            Look::Water => { water_depth += 1; if water_depth < 12 { continue; } found = Some((WATER, base + ly as i32)); }
                            Look::Solid(c) => found = Some((c, base + ly as i32)),
                            Look::Unknown => {
                                let n = s.palette[i].strip_prefix("minecraft:").unwrap_or(&s.palette[i]);
                                *unknown.entry(n.to_string()).or_default() += 1;
                                found = Some((UNKNOWN, base + ly as i32));
                            }
                        }
                        break 'col;
                    }
                }
                let i = lz * 512 + cx * 16 + lx;
                let Some((mut c, y)) = found.or(if water_depth > 0 { Some((WATER, 0)) } else { None }) else { continue };
                if water_depth > 0 {
                    let t = (water_depth as f32 / 10.0).min(1.0) * 0.6 + 0.35;
                    for k in 0..3 { c[k] = (c[k] as f32 * (1.0 - t) + WATER[k] as f32 * t) as u8; }
                }
                height[i] = if water_depth > 0 { i32::MIN + 1 } else { y };
                px[i * 4..i * 4 + 4].copy_from_slice(&[c[0], c[1], c[2], 255]);
            }
        }
    }
}

pub fn render_region(r: &Region, dim: Dim) -> (Vec<u8>, TileStats) {
    render_region_with(r, dim, render_threads())
}

pub fn render_region_with(r: &Region, dim: Dim, threads: usize) -> (Vec<u8>, TileStats) {
    let mut px = vec![0u8; 512 * 512 * 4];
    let mut height = vec![i32::MIN; 512 * 512];
    let mut st = TileStats::default();
    let mut unknown: HashMap<String, u32> = HashMap::new();
    {
        // Each chunk row owns 16 pixel rows, so threads write to separate slices.
        let rows: Vec<(usize, &mut [u8], &mut [i32])> = px.chunks_mut(16 * 512 * 4).zip(height.chunks_mut(16 * 512)).enumerate().map(|(i, (p, h))| (i, p, h)).collect();
        let next = std::sync::Mutex::new(rows);
        let results = std::sync::Mutex::new(Vec::new());
        std::thread::scope(|sc| {
            for _ in 0..threads.max(1) {
                sc.spawn(|| {
                    let (mut s, mut u) = (TileStats::default(), HashMap::new());
                    loop {
                        let job = next.lock().unwrap().pop();
                        let Some((cz, p, h)) = job else { break };
                        render_chunk_row(r, dim, cz, p, h, &mut s, &mut u);
                    }
                    results.lock().unwrap().push((s, u));
                });
            }
        });
        for (s, u) in results.into_inner().unwrap() {
            st.chunks += s.chunks; st.missing += s.missing; st.unreadable += s.unreadable; st.too_old += s.too_old; st.unsupported += s.unsupported;
            for (k, v) in u { *unknown.entry(k).or_default() += v; }
        }
    }
    // Relief: lighter where a column is higher than the one north of it, darker where lower.
    for z in 1..512 {
        for x in 0..512 {
            let (i, n) = (z * 512 + x, (z - 1) * 512 + x);
            let (h, hn) = (height[i], height[n]);
            if h <= i32::MIN + 1 || hn <= i32::MIN + 1 || px[i * 4 + 3] == 0 { continue; }
            let f = match h.cmp(&hn) { std::cmp::Ordering::Greater => 1.12, std::cmp::Ordering::Less => 0.86, _ => 1.0 };
            for k in 0..3 { px[i * 4 + k] = (px[i * 4 + k] as f32 * f).min(255.0) as u8; }
        }
    }
    let mut u: Vec<(String, u32)> = unknown.into_iter().collect();
    u.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    u.truncate(10);
    st.unknown_blocks = u;
    (px, st)
}

pub fn encode_png(px: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, 512, 512);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        // Fast compression: a little bigger on disk, much quicker to write.
        enc.set_compression(png::Compression::Fast);
        let mut w = enc.write_header().map_err(|e| AppError::Other(e.to_string()))?;
        w.write_image_data(px).map_err(|e| AppError::Other(e.to_string()))?;
    }
    Ok(out)
}

// ---------- regions and cache -------------------------------------------------------------------

/// `r.<x>.<z>.mca` → (x, z). Anything else is ignored.
pub fn region_coords(file: &str) -> Option<(i32, i32)> {
    let mut p = file.strip_prefix("r.")?.strip_suffix(".mca")?.split('.');
    let (x, z) = (p.next()?.parse().ok()?, p.next()?.parse().ok()?);
    if p.next().is_some() { return None; }
    Some((x, z))
}

pub fn dim_key(d: Dim) -> &'static str { match d { Dim::Overworld => "overworld", Dim::Nether => "nether", Dim::End => "end" } }

pub fn parse_dim(s: &str) -> Result<Dim> {
    match s { "overworld" => Ok(Dim::Overworld), "nether" => Ok(Dim::Nether), "end" => Ok(Dim::End), _ => Err(AppError::Invalid("Unknown dimension.".into())) }
}

/// Region folder of a dimension (layout detected from disk).
pub fn region_dir(server: &Path, level: &str, d: Dim) -> Option<PathBuf> {
    let (_, dims) = crate::worlds::dim_dirs(server, level);
    dims.into_iter().find(|(x, _)| *x == d).map(|(_, p)| p.join("region")).filter(|p| p.is_dir())
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RegionInfo { pub x: i32, pub z: i32, pub bytes: u64, pub cached: bool }

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TileMeta { pub version: u32, pub src_len: u64, pub src_mtime: u64, pub rendered_at: u64, pub stats: TileStats }

fn stamp(p: &Path) -> Option<(u64, u64)> {
    let m = std::fs::metadata(p).ok()?;
    let t = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
    Some((m.len(), t))
}

/// Cache folder for one server, world and dimension. Level names are validated by the caller.
pub fn cache_dir(cache_root: &Path, server_id: &str, level: &str, d: Dim) -> PathBuf {
    cache_root.join("map").join(server_id).join(level).join(dim_key(d))
}

fn read_meta(p: &Path) -> Option<TileMeta> { serde_json::from_slice(&std::fs::read(p).ok()?).ok() }

/// Cached tile that still matches its region file.
pub fn fresh_tile(cache: &Path, src: &Path, x: i32, z: i32) -> Option<(Vec<u8>, TileMeta)> {
    let meta = read_meta(&cache.join(format!("r.{x}.{z}.json")))?;
    let (len, mt) = stamp(src)?;
    if meta.version != RENDER_VERSION || meta.src_len != len || meta.src_mtime != mt { return None; }
    Some((std::fs::read(cache.join(format!("r.{x}.{z}.png"))).ok()?, meta))
}

pub fn list_regions(region_dir: &Path, cache: &Path) -> Vec<RegionInfo> {
    let Ok(rd) = std::fs::read_dir(region_dir) else { return vec![] };
    let mut v: Vec<RegionInfo> = rd.flatten().filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false)).filter_map(|e| {
        let (x, z) = region_coords(&e.file_name().to_string_lossy())?;
        let bytes = e.metadata().ok()?.len();
        if bytes < 8192 { return None; } // header only: no chunks
        let cached = read_meta(&cache.join(format!("r.{x}.{z}.json"))).zip(stamp(&e.path()))
            .is_some_and(|(m, (l, t))| m.version == RENDER_VERSION && m.src_len == l && m.src_mtime == t);
        Some(RegionInfo { x, z, bytes, cached })
    }).collect();
    v.sort_by_key(|r| (r.z, r.x));
    v
}

/// Render (or reuse) one tile. Writes only inside `cache`.
pub fn tile(src: &Path, cache: &Path, x: i32, z: i32, d: Dim) -> Result<(Vec<u8>, TileMeta, bool)> {
    if let Some((png, meta)) = fresh_tile(cache, src, x, z) { return Ok((png, meta, true)); }
    let before = stamp(src).ok_or_else(|| AppError::NotFound("That part of the map has no saved terrain.".into()))?;
    let region = Region::read(src)?;
    let (px, stats) = render_region(&region, d);
    let png = encode_png(&px)?;
    let rendered_at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    let meta = TileMeta { version: RENDER_VERSION, src_len: before.0, src_mtime: before.1, rendered_at, stats };
    std::fs::create_dir_all(cache)?;
    crate::fsx::atomic_write(&cache.join(format!("r.{x}.{z}.png")), &png)?;
    crate::fsx::atomic_write_json(&cache.join(format!("r.{x}.{z}.json")), &meta)?;
    Ok((png, meta, false))
}

/// Bytes used by the map cache of one server.
pub fn cache_size(cache_root: &Path, server_id: &str) -> u64 { crate::worlds::dir_size(&cache_root.join("map").join(server_id)) }

// ---------- commands ----------------------------------------------------------------------------

use crate::commands4::St;

/// One render at a time across the app.
static RENDER_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn map_paths(st: &crate::state::AppState, id: &str, dim: &str) -> Result<(PathBuf, String, Dim, PathBuf, Option<PathBuf>)> {
    let (dir, i) = st.instance(id)?;
    if i.software == "Velocity" { return Err(AppError::Invalid("Velocity is a proxy and has no world.".into())); }
    let level = crate::commands4::level_name(&dir);
    if !crate::worlds::valid_name(&level) { return Err(AppError::Invalid("The world folder name in server.properties isn't one CubeDock can read safely.".into())); }
    let d = parse_dim(dim)?;
    let cache = cache_dir(&st.paths.cache(), id, &level, d);
    let rd = region_dir(&dir, &level, d);
    Ok((dir, level, d, cache, rd))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapRegions { pub world: String, pub dim: String, pub has_terrain: bool, pub regions: Vec<RegionInfo>, pub cache_bytes: u64, pub nether_slice_y: i32 }

#[tauri::command]
pub async fn map_regions(st: St<'_>, id: String, dim: String) -> Result<MapRegions> {
    let st = st.inner().clone();
    let (_, level, d, cache, rd) = map_paths(&st, &id, &dim)?;
    let cache_root = st.paths.cache();
    let id2 = id.clone();
    let (regions, cache_bytes) = tokio::task::spawn_blocking(move || {
        (rd.as_deref().map(|r| list_regions(r, &cache)).unwrap_or_default(), cache_size(&cache_root, &id2))
    }).await.map_err(|e| AppError::Other(e.to_string()))?;
    Ok(MapRegions { world: level, dim: dim_key(d).into(), has_terrain: !regions.is_empty(), regions, cache_bytes, nether_slice_y: NETHER_SLICE_Y })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapTile { pub x: i32, pub z: i32, pub png_base64: String, pub from_cache: bool, pub meta: TileMeta }

#[tauri::command]
pub async fn map_tile(st: St<'_>, id: String, dim: String, x: i32, z: i32) -> Result<MapTile> {
    use base64::Engine;
    let st = st.inner().clone();
    let (_, _, d, cache, rd) = map_paths(&st, &id, &dim)?;
    let rd = rd.ok_or_else(|| AppError::NotFound("This dimension has no saved terrain yet.".into()))?;
    let src = rd.join(format!("r.{x}.{z}.mca"));
    // Cached and up to date: no lock, no render.
    let (c2, s2) = (cache.clone(), src.clone());
    if let Some((png, meta)) = tokio::task::spawn_blocking(move || fresh_tile(&c2, &s2, x, z)).await.ok().flatten() {
        return Ok(MapTile { x, z, png_base64: base64::engine::general_purpose::STANDARD.encode(png), from_cache: true, meta });
    }
    let pregen = st.pregen.lock().unwrap().get(&id).is_some_and(|r| r._busy.is_some());
    if pregen { return Err(AppError::Busy("The map isn't drawn while this server is pre-generating, so the two don't compete. It continues when pre-generation stops.".into())); }
    let _g = RENDER_LOCK.lock().await;
    let (png, meta, from_cache) = tokio::task::spawn_blocking(move || tile(&src, &cache, x, z, d)).await.map_err(|e| AppError::Other(e.to_string()))??;
    Ok(MapTile { x, z, png_base64: base64::engine::general_purpose::STANDARD.encode(png), from_cache, meta })
}

// ---------- players on the map ------------------------------------------------------------------

/// Player files of a world: 26.x keeps them in `players/data`, older versions in `playerdata`.
pub fn player_dirs(server: &Path, level: &str) -> Vec<PathBuf> {
    let w = server.join(level);
    [w.join("players").join("data"), w.join("playerdata")].into_iter().filter(|p| p.is_dir()).collect()
}

pub fn dim_of(id: &str) -> Option<Dim> {
    match id { "minecraft:overworld" => Some(Dim::Overworld), "minecraft:the_nether" => Some(Dim::Nether), "minecraft:the_end" => Some(Dim::End), _ => None }
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OfflinePlayer {
    pub uuid: String,
    pub name: Option<String>,
    pub pos: Option<[f64; 3]>,
    pub dim: Option<String>,
    /// Seconds since 1970. From CubeDock's own join/leave record when it saw them leave,
    /// otherwise when the server last saved their file ("file").
    pub last_seen: Option<u64>,
    pub last_seen_source: &'static str,
}

/// Saved positions of everyone with a player file. Read-only; unreadable files are counted.
pub fn offline_players(server: &Path, level: &str) -> (Vec<OfflinePlayer>, u32) {
    let names = crate::stats::usercache(server);
    let tracked = crate::stats::load(server);
    let (mut out, mut bad) = (Vec::new(), 0u32);
    for d in player_dirs(server, level) {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten().take(2000) {
            let f = e.file_name().to_string_lossy().to_lowercase();
            let Some(uuid) = f.strip_suffix(".dat") else { continue };
            if uuid.len() != 36 || out.iter().any(|p: &OfflinePlayer| p.uuid == uuid) { continue; }
            let Ok(m) = e.metadata() else { continue };
            if !m.is_file() || m.len() > 4_000_000 { bad += 1; continue; }
            let Ok(p) = crate::worldread::read_player(&e.path()) else { bad += 1; continue };
            let name = names.iter().find(|(u, _)| u == uuid).map(|x| x.1.clone());
            let app = name.as_ref().and_then(|n| tracked.players.iter().find(|t| t.name.eq_ignore_ascii_case(n))).map(|t| t.last_seen);
            let file = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs());
            let (last_seen, last_seen_source) = match app { Some(t) => (Some(t), "app"), None => (file, "file") };
            out.push(OfflinePlayer { uuid: uuid.to_string(), name, pos: p.pos, dim: p.dimension, last_seen, last_seen_source });
        }
    }
    out.sort_by_key(|p| std::cmp::Reverse(p.last_seen));
    (out, bad)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapPlayers {
    pub running: bool,
    /// Online players with their last reported position (may be missing until the server answers).
    pub online: Vec<crate::process::LivePos>,
    /// Online players CubeDock can't ask about (Bedrock names).
    pub not_pollable: Vec<String>,
    pub offline: Vec<OfflinePlayer>,
    pub unreadable_files: u32,
}

/// Players for the map. While the server runs, also asks it (at most every 3 s) where online
/// players are; the answers arrive a moment later and show on the next call.
#[tauri::command]
pub async fn map_players(st: St<'_>, id: String) -> Result<MapPlayers> {
    let st = st.inner().clone();
    let (dir, i) = st.instance(&id)?;
    if i.software == "Velocity" { return Err(AppError::Invalid("Velocity is a proxy and has no world.".into())); }
    let level = crate::commands4::level_name(&dir);
    if !crate::worlds::valid_name(&level) { return Err(AppError::Invalid("The world folder name in server.properties isn't one CubeDock can read safely.".into())); }
    let snap = st.procs.snapshot(&id).await;
    let running = matches!(snap.status, crate::process::Status::Running);
    if running { st.procs.poll_positions(&id).await; }
    let online = st.procs.live_positions(&id).await;
    let not_pollable = snap.players.iter().filter(|n| !crate::process::pollable_name(n)).cloned().collect();
    let on: Vec<String> = online.iter().map(|p| p.name.to_lowercase()).collect();
    let (mut offline, unreadable_files) = tokio::task::spawn_blocking(move || offline_players(&dir, &level)).await.map_err(|e| AppError::Other(e.to_string()))?;
    offline.retain(|p| !p.name.as_ref().is_some_and(|n| on.contains(&n.to_lowercase())));
    Ok(MapPlayers { running, online, not_pollable, offline, unreadable_files })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerDetail {
    pub uuid: String,
    pub save: crate::worldread::PlayerSave,
    /// When the server last saved this file (seconds). For an online player the file can be
    /// a few minutes behind what they have now.
    pub saved_at: Option<u64>,
}

fn uuid_ok(u: &str) -> bool { u.len() == 36 && u.chars().all(|c| c.is_ascii_hexdigit() || c == '-') }

/// Read one player's saved file (health, food, XP, inventory, armour, off hand, ender chest).
/// Read-only. `who` is a uuid, or a name looked up in usercache.json.
#[tauri::command]
pub async fn map_player_detail(st: St<'_>, id: String, who: String) -> Result<PlayerDetail> {
    let (dir, _) = st.instance(&id)?;
    let level = crate::commands4::level_name(&dir);
    if !crate::worlds::valid_name(&level) { return Err(AppError::Invalid("The world folder name in server.properties isn't one CubeDock can read safely.".into())); }
    let who = who.to_lowercase();
    let uuid = if uuid_ok(&who) { who } else {
        if !crate::process::pollable_name(&who) { return Err(AppError::Invalid("That isn't a player name.".into())); }
        crate::stats::usercache(&dir).into_iter().find(|(_, n)| n.to_lowercase() == who).map(|(u, _)| u)
            .ok_or_else(|| AppError::NotFound("The server hasn’t saved this player yet. Their details appear after the next save (usually within 5 minutes).".into()))?
    };
    tokio::task::spawn_blocking(move || {
        let file = player_dirs(&dir, &level).into_iter().map(|d| d.join(format!("{uuid}.dat"))).find(|p| p.is_file())
            .ok_or_else(|| AppError::NotFound("The server hasn’t saved this player yet. Their details appear after the next save (usually within 5 minutes).".into()))?;
        let m = std::fs::metadata(&file)?;
        if m.len() > 4_000_000 { return Err(AppError::Invalid("This player file is too large to read safely.".into())); }
        let save = crate::worldread::read_player(&file).map_err(|e| AppError::Other(format!("Couldn’t read this player’s file: {e}")))?;
        let saved_at = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs());
        Ok(PlayerDetail { uuid, save, saved_at })
    }).await.map_err(|e| AppError::Other(e.to_string()))?
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PlayerCmd {
    /// Private message from the server console.
    Message { text: String },
    /// Teleport to another online player.
    ToPlayer { target: String },
    /// Teleport to a map point; lands on safe ground at that X, Z (Nether: below the roof).
    ToPoint { x: i64, z: i64, dim: String },
}

/// The console command for an action, or why it isn't allowed. Pure, so it can be tested.
pub fn player_command(name: &str, cmd: &PlayerCmd) -> std::result::Result<String, &'static str> {
    if !crate::process::pollable_name(name) { return Err("CubeDock can only do this for Java player names."); }
    match cmd {
        PlayerCmd::Message { text } => {
            let t: String = text.chars().filter(|c| !c.is_control()).collect::<String>().trim().chars().take(200).collect();
            if t.is_empty() { return Err("Type a message first."); }
            Ok(format!("tell {name} {t}"))
        }
        PlayerCmd::ToPlayer { target } => {
            if !crate::process::pollable_name(target) || target.eq_ignore_ascii_case(name) { return Err("Choose another online player."); }
            Ok(format!("tp {name} {target}"))
        }
        PlayerCmd::ToPoint { x, z, dim } => {
            if x.abs() > 29_999_000 || z.abs() > 29_999_000 { return Err("That point is outside the world border."); }
            let (d, under) = match dim.as_str() { "overworld" => ("minecraft:overworld", ""), "end" => ("minecraft:the_end", ""), "nether" => ("minecraft:the_nether", "under 120 "), _ => return Err("Unknown dimension.") };
            // spreadplayers puts the player on the highest safe block (never inside walls or above lava).
            Ok(format!("execute in {d} run spreadplayers {x} {z} 0 1 {under}false {name}"))
        }
    }
}

/// Teleport or message one online player. The server must be running and the player online.
#[tauri::command]
pub async fn map_player_command(st: St<'_>, id: String, name: String, cmd: PlayerCmd) -> Result<()> {
    st.server_dir(&id)?;
    let snap = st.procs.snapshot(&id).await;
    if !matches!(snap.status, crate::process::Status::Running) { return Err(AppError::Busy("Start the server first.".into())); }
    if !snap.players.iter().any(|p| p == &name) { return Err(AppError::Invalid(format!("{name} isn’t online."))); }
    if let PlayerCmd::ToPlayer { target } = &cmd {
        if !snap.players.iter().any(|p| p == target) { return Err(AppError::Invalid(format!("{target} isn’t online."))); }
    }
    let line = player_command(&name, &cmd).map_err(|e| AppError::Invalid(e.into()))?;
    st.procs.send(&id, &line).await
}

/// Delete this server's map pictures (never the world). They are drawn again when viewed.
#[tauri::command]
pub async fn map_clear_cache(st: St<'_>, id: String) -> Result<u64> {
    let st = st.inner().clone();
    st.server_dir(&id)?;
    let root = st.paths.cache().join("map");
    let dir = root.join(&id);
    if !dir.starts_with(&root) || id.contains(['/', '\\', '.']) { return Err(AppError::Invalid("Bad server id.".into())); }
    let _g = RENDER_LOCK.lock().await;
    let freed = crate::worlds::dir_size(&dir);
    if dir.is_dir() { std::fs::remove_dir_all(&dir)?; }
    Ok(freed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn region_names() {
        assert_eq!(region_coords("r.-1.2.mca"), Some((-1, 2)));
        assert_eq!(region_coords("r.0.0.mcc"), None);
        assert_eq!(region_coords("r.1.2.3.mca"), None);
        assert_eq!(region_coords("../r.1.2.mca"), None);
        assert_eq!(region_coords("r.a.2.mca"), None);
    }

    #[test]
    fn colours_known_and_unknown() {
        assert_eq!(colour("minecraft:grass_block"), Some([96, 148, 58]));
        assert_eq!(colour("minecraft:red_wool"), colour("minecraft:red_concrete"));
        assert_eq!(colour("minecraft:stripped_birch_log"), Some([196, 179, 123]));
        assert_eq!(colour("minecraft:cobblestone_slab"), Some([118, 118, 118]));
        assert!(colour("minecraft:deepslate_diamond_ore").is_some());
        assert_eq!(colour("somemod:weird_block"), None);
        assert_eq!(colour("minecraft:polished_granite"), colour("minecraft:granite"));
        assert_eq!(colour("minecraft:polished_andesite_stairs"), colour("minecraft:andesite"));
        assert!(invisible("air") && invisible("blue_stained_glass") && !invisible("stone"));
    }

    #[test]
    fn offline_players_from_both_layouts() {
        use fastnbt::Value;
        use std::io::Write;
        let tmp = tempfile::tempdir().unwrap();
        let s = tmp.path();
        let file = |x: f64, dim: &str| {
            let mut root = HashMap::new();
            root.insert("Pos".to_string(), Value::List(vec![Value::Double(x), Value::Double(70.0), Value::Double(-5.0)]));
            root.insert("Dimension".to_string(), Value::String(dim.into()));
            let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
            gz.write_all(&fastnbt::to_bytes(&Value::Compound(root)).unwrap()).unwrap();
            gz.finish().unwrap()
        };
        let a = "11111111-1111-1111-1111-111111111111";
        let b = "22222222-2222-2222-2222-222222222222";
        std::fs::create_dir_all(s.join("world/players/data")).unwrap();
        std::fs::create_dir_all(s.join("world/playerdata")).unwrap();
        std::fs::write(s.join(format!("world/players/data/{a}.dat")), file(10.0, "minecraft:the_nether")).unwrap();
        std::fs::write(s.join(format!("world/playerdata/{b}.dat")), file(20.0, "minecraft:overworld")).unwrap();
        std::fs::write(s.join("world/playerdata/not-a-uuid.dat"), b"x").unwrap();
        std::fs::write(s.join("world/playerdata/33333333-3333-3333-3333-333333333333.dat"), b"broken").unwrap();
        std::fs::write(s.join("usercache.json"), format!(r#"[{{"uuid":"{a}","name":"Alex"}}]"#)).unwrap();
        let mut store = crate::stats::Store::default();
        store.join("Alex", 1000); store.leave("Alex", 2000);
        crate::stats::save(s, &store);
        let (p, bad) = offline_players(s, "world");
        assert_eq!(bad, 1);
        assert_eq!(p.len(), 2);
        let alex = p.iter().find(|x| x.uuid == a).unwrap();
        assert_eq!((alex.name.as_deref(), alex.last_seen, alex.last_seen_source), (Some("Alex"), Some(2000), "app"));
        assert_eq!(alex.dim.as_deref(), Some("minecraft:the_nether"));
        let other = p.iter().find(|x| x.uuid == b).unwrap();
        assert_eq!((other.name.as_deref(), other.last_seen_source), (None, "file"));
        assert_eq!(other.pos, Some([20.0, 70.0, -5.0]));
    }

    #[test]
    fn player_commands_are_checked() {
        let m = |t: &str| PlayerCmd::Message { text: t.into() };
        assert_eq!(player_command("Steve", &m("  hi there ")).unwrap(), "tell Steve hi there");
        assert_eq!(player_command("Steve", &m("a\nop Steve")).unwrap(), "tell Steve aop Steve");
        assert!(player_command("Steve", &m(" \n ")).is_err());
        assert_eq!(player_command("Steve", &m(&"x".repeat(500))).unwrap().len(), "tell Steve ".len() + 200);
        assert!(player_command(".Bedrock", &m("hi")).is_err());
        assert!(player_command("Steve;op", &m("hi")).is_err());
        assert_eq!(player_command("Steve", &PlayerCmd::ToPlayer { target: "Alex".into() }).unwrap(), "tp Steve Alex");
        assert!(player_command("Steve", &PlayerCmd::ToPlayer { target: "steve".into() }).is_err());
        assert!(player_command("Steve", &PlayerCmd::ToPlayer { target: "@a".into() }).is_err());
        assert_eq!(player_command("Steve", &PlayerCmd::ToPoint { x: 10, z: -5, dim: "nether".into() }).unwrap(), "execute in minecraft:the_nether run spreadplayers 10 -5 0 1 under 120 false Steve");
        assert_eq!(player_command("Steve", &PlayerCmd::ToPoint { x: 1, z: 2, dim: "overworld".into() }).unwrap(), "execute in minecraft:overworld run spreadplayers 1 2 0 1 false Steve");
        assert!(player_command("Steve", &PlayerCmd::ToPoint { x: 40_000_000, z: 0, dim: "overworld".into() }).is_err());
        assert!(player_command("Steve", &PlayerCmd::ToPoint { x: 0, z: 0, dim: "x".into() }).is_err());
    }

    #[test]
    fn parse_dims() {
        assert_eq!(parse_dim("nether").unwrap(), Dim::Nether);
        assert!(parse_dim("../x").is_err());
    }

    /// Drawing with several threads must give exactly the same picture as one thread.
    #[test]
    fn threaded_render_matches_single_thread() {
        let base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.testdata/servers");
        for (w, d) in [("clone-test", Dim::Overworld), ("clone-test", Dim::End), ("live-forge-1.20.1", Dim::Overworld), ("live-neoforge-1.21.1", Dim::Overworld)] {
            let Some(rd) = region_dir(&base.join(w), "world", d) else { continue };
            let Some(f) = std::fs::read_dir(&rd).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "mca")).max_by_key(|p| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0)) else { continue };
            let r = Region::read(&f).unwrap();
            let t = std::time::Instant::now();
            let (slow, s1) = render_region_with(&r, d, 1);
            let t_slow = t.elapsed();
            let t = std::time::Instant::now();
            let (fast, s2) = render_region_with(&r, d, 4);
            let t_fast = t.elapsed();
            let diff = slow.chunks(4).zip(fast.chunks(4)).filter(|(a, b)| a != b).count();
            eprintln!("{w} {d:?}: 1 thread {t_slow:?}, 4 threads {t_fast:?}, {diff} pixels differ");
            assert_eq!(diff, 0, "{w} {d:?}");
            assert_eq!(s1, s2);
        }
    }

    /// Renders real throwaway test worlds into a temp cache. Never writes to the world.
    #[test]
    fn renders_and_caches_real_test_worlds() {
        let base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.testdata/servers");
        let tmp = tempfile::tempdir().unwrap();
        let out = std::env::var("CUBEDOCK_MAP_SHOTS").ok().map(PathBuf::from);
        for (w, d) in [("clone-test", Dim::Overworld), ("clone-test", Dim::Nether), ("clone-test", Dim::End), ("live-vanilla-26.3", Dim::Overworld), ("live-forge-1.20.1", Dim::Overworld)] {
            let Some(rd) = region_dir(&base.join(w), "world", d) else { eprintln!("{w} {d:?}: no region folder"); continue };
            let cache = cache_dir(tmp.path(), w, "world", d);
            let regions = list_regions(&rd, &cache);
            let Some(r) = regions.iter().max_by_key(|r| r.bytes) else { continue };
            assert!(!r.cached);
            let src = rd.join(format!("r.{}.{}.mca", r.x, r.z));
            let before = stamp(&src).unwrap();
            let t0 = std::time::Instant::now();
            let (png, meta, from_cache) = tile(&src, &cache, r.x, r.z, d).unwrap();
            let ms = t0.elapsed().as_millis();
            assert!(!from_cache && png.starts_with(b"\x89PNG"));
            eprintln!("{w} {d:?} r.{}.{}: {} chunks, {} unreadable, {} KB png, {ms} ms, unknown {:?}", r.x, r.z, meta.stats.chunks, meta.stats.unreadable, png.len() / 1024, meta.stats.unknown_blocks);
            assert!(meta.stats.chunks > 0);
            let (_, _, again) = tile(&src, &cache, r.x, r.z, d).unwrap();
            assert!(again, "second request must come from the cache");
            assert!(list_regions(&rd, &cache).iter().any(|x| x.x == r.x && x.z == r.z && x.cached));
            assert_eq!(stamp(&src).unwrap(), before, "world file must not change");
            if let Some(o) = &out { std::fs::create_dir_all(o).unwrap(); std::fs::write(o.join(format!("{w}-{}.png", dim_key(d))), &png).unwrap(); }
        }
    }
}
