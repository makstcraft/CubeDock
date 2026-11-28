//! Read-only access to world files for the world map (Phase 3F, stage 1).
//!
//! Safety rules:
//! - Files are only ever opened for reading. Nothing here writes, renames or locks world files.
//! - A region file is read into memory in one go and parsed from that copy, so the server can keep
//!   writing. A chunk the server was writing at that moment may fail to decompress or parse: it is
//!   reported as unreadable and simply tried again on the next read, never "repaired".
//! - Only chunks from Minecraft 1.18 and later (DataVersion >= 2860) are understood. Older chunks
//!   are reported as `TooOld`, never guessed.
//! - Item data is kept as the raw NBT value so nothing is lost or reinterpreted.

use fastnbt::Value;
use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

/// First DataVersion with the 1.18 chunk layout (no "Level" wrapper, sections with palettes).
pub const MIN_DATA_VERSION: i32 = 2860;
const SECTOR: usize = 4096;

#[derive(Debug, PartialEq)]
pub enum ChunkError {
    /// The chunk slot is empty: never generated.
    Missing,
    /// Compression type we can't read (for example LZ4 or "custom").
    UnsupportedCompression(u8),
    /// Bytes don't decompress or parse. Often a chunk being written right now; try again later.
    Unreadable(String),
    /// Saved by a version before 1.18.
    TooOld(i32),
}

/// One region file (32×32 chunks) held in memory.
pub struct Region { bytes: Vec<u8> }

impl Region {
    pub fn read(path: &Path) -> std::io::Result<Self> {
        // std::fs::read opens with shared read/write access on Windows, so a running server isn't blocked.
        let bytes = std::fs::read(path)?;
        Ok(Self { bytes })
    }
    pub fn from_bytes(bytes: Vec<u8>) -> Self { Self { bytes } }

    /// Local chunk coordinates 0..32 inside this region.
    fn location(&self, x: usize, z: usize) -> Option<(usize, usize)> {
        let i = 4 * ((x & 31) + (z & 31) * 32);
        let h = self.bytes.get(i..i + 4)?;
        let offset = ((h[0] as usize) << 16) | ((h[1] as usize) << 8) | h[2] as usize;
        let count = h[3] as usize;
        if offset < 2 || count == 0 { return None; }
        Some((offset * SECTOR, count * SECTOR))
    }

    pub fn has_chunk(&self, x: usize, z: usize) -> bool { self.location(x, z).is_some() }

    /// Decompressed NBT bytes of a chunk.
    pub fn chunk_nbt(&self, x: usize, z: usize) -> Result<Vec<u8>, ChunkError> {
        let (start, max) = self.location(x, z).ok_or(ChunkError::Missing)?;
        let head = self.bytes.get(start..start + 5).ok_or_else(|| ChunkError::Unreadable("chunk outside the file".into()))?;
        let len = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let kind = head[4];
        if len < 1 || len + 4 > max { return Err(ChunkError::Unreadable("bad chunk length".into())); }
        if kind & 0x80 != 0 { return Err(ChunkError::Unreadable("chunk stored outside the region file (.mcc), not read".into())); }
        let data = self.bytes.get(start + 5..start + 4 + len).ok_or_else(|| ChunkError::Unreadable("chunk cut short".into()))?;
        let mut out = Vec::new();
        let res = match kind {
            1 => flate2::read::GzDecoder::new(data).read_to_end(&mut out).map(|_| ()),
            2 => flate2::read::ZlibDecoder::new(data).read_to_end(&mut out).map(|_| ()),
            3 => { out.extend_from_slice(data); Ok(()) }
            k => return Err(ChunkError::UnsupportedCompression(k)),
        };
        res.map_err(|e| ChunkError::Unreadable(e.to_string()))?;
        Ok(out)
    }

    pub fn chunk(&self, x: usize, z: usize) -> Result<Chunk, ChunkError> {
        let nbt = self.chunk_nbt(x, z)?;
        Chunk::parse(&nbt)
    }
}

/// Name of one palette entry. Seen on disk:
/// - 1.18–1.21: `{Name: "minecraft:stone", Properties: {…}}` (biomes: plain strings)
/// - 26.x: a plain string, `{"": "minecraft:stone"}` (an entry wrapped because the list mixes
///   types), or `{id: "minecraft:glow_lichen", properties: {…}}`.
fn palette_name(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Compound(m) => ["Name", "id", ""].iter().find_map(|k| match m.get(*k) { Some(Value::String(s)) => Some(s.clone()), _ => None }),
        _ => None,
    }
}

/// Palette names plus the packed indices, from a `block_states` or `biomes` compound.
type Paletted<'a> = Option<(Vec<String>, Option<&'a [i64]>)>;

fn paletted(v: Option<&Value>) -> Result<Paletted<'_>, ChunkError> {
    let Some(Value::Compound(m)) = v else { return Ok(None) };
    let Some(Value::List(pal)) = m.get("palette") else { return Ok(None) };
    let names = pal.iter().map(|p| palette_name(p).ok_or_else(|| ChunkError::Unreadable("palette entry without a name".into()))).collect::<Result<Vec<_>, _>>()?;
    let data = match m.get("data") { Some(Value::LongArray(a)) => Some(&a[..]), _ => None };
    Ok(Some((names, data)))
}

fn int_of(m: &HashMap<String, Value>, k: &str) -> Option<i64> { m.get(k).and_then(num_i) }

/// A 16×16×16 section: palette names and one palette index per block (YZX order).
pub struct Section {
    pub y: i8,
    pub palette: Vec<String>,
    /// 4096 indices, or empty when the palette has one entry (the whole section is that block).
    pub indices: Vec<u16>,
    pub biome_palette: Vec<String>,
    /// 64 indices (4×4×4 cells), or empty when one biome fills the section.
    pub biome_indices: Vec<u16>,
}

impl Section {
    pub fn block(&self, x: usize, y: usize, z: usize) -> &str {
        if self.indices.is_empty() { return self.palette.first().map(|s| s.as_str()).unwrap_or("minecraft:air"); }
        let i = self.indices[(y & 15) * 256 + (z & 15) * 16 + (x & 15)] as usize;
        self.palette.get(i).map(|s| s.as_str()).unwrap_or("minecraft:air")
    }
    pub fn biome(&self, x: usize, y: usize, z: usize) -> Option<&str> {
        if self.biome_indices.is_empty() { return self.biome_palette.first().map(|s| s.as_str()); }
        let i = self.biome_indices[((y & 15) >> 2) * 16 + ((z & 15) >> 2) * 4 + ((x & 15) >> 2)] as usize;
        self.biome_palette.get(i).map(|s| s.as_str())
    }
}

pub struct Chunk {
    pub data_version: i32,
    pub x: Option<i32>,
    pub z: Option<i32>,
    /// Generation status, e.g. "minecraft:full". Unfinished chunks may be missing blocks.
    pub status: Option<String>,
    /// Sorted from top to bottom.
    pub sections: Vec<Section>,
}

/// Unpack palette indices. Since 1.16 an entry never spans two longs.
fn unpack(data: &[i64], bits: usize, count: usize) -> Option<Vec<u16>> {
    if bits == 0 || bits > 16 { return None; }
    let per_long = 64 / bits;
    if data.len() < count.div_ceil(per_long) { return None; }
    let mask = (1u64 << bits) - 1;
    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        let word = data[i / per_long] as u64;
        out.push(((word >> ((i % per_long) * bits)) & mask) as u16);
    }
    Some(out)
}

fn bits_for(len: usize, min: usize) -> usize {
    let mut b = 0;
    while (1usize << b) < len { b += 1; }
    b.max(min)
}

impl Chunk {
    pub fn parse(nbt: &[u8]) -> Result<Self, ChunkError> {
        let root: HashMap<String, Value> = fastnbt::from_bytes(nbt).map_err(|e| ChunkError::Unreadable(e.to_string()))?;
        let dv = int_of(&root, "DataVersion").unwrap_or(0) as i32;
        if dv < MIN_DATA_VERSION { return Err(ChunkError::TooOld(dv)); }
        let mut sections = Vec::new();
        if let Some(Value::List(list)) = root.get("sections") {
            for s in list {
                let Value::Compound(sm) = s else { continue };
                let y = int_of(sm, "Y").ok_or_else(|| ChunkError::Unreadable("section without Y".into()))? as i8;
                let (palette, indices) = match paletted(sm.get("block_states"))? {
                    Some((names, data)) => {
                        let idx = match (data, names.len()) {
                            (_, 0 | 1) | (None, _) => Vec::new(),
                            (Some(d), n) => unpack(d, bits_for(n, 4), 4096).ok_or_else(|| ChunkError::Unreadable("block data too short".into()))?,
                        };
                        (names, idx)
                    }
                    None => (vec!["minecraft:air".to_string()], Vec::new()),
                };
                let (biome_palette, biome_indices) = match paletted(sm.get("biomes"))? {
                    Some((names, data)) => {
                        let idx = match (data, names.len()) {
                            (_, 0 | 1) | (None, _) => Vec::new(),
                            (Some(d), n) => unpack(d, bits_for(n, 1), 64).ok_or_else(|| ChunkError::Unreadable("biome data too short".into()))?,
                        };
                        (names, idx)
                    }
                    None => (Vec::new(), Vec::new()),
                };
                sections.push(Section { y, palette, indices, biome_palette, biome_indices });
            }
        }
        sections.sort_by_key(|s| std::cmp::Reverse(s.y));
        let status = match root.get("Status") { Some(Value::String(s)) => Some(s.clone()), _ => None };
        Ok(Chunk { data_version: dv, x: int_of(&root, "xPos").map(|v| v as i32), z: int_of(&root, "zPos").map(|v| v as i32), status, sections })
    }
}

// ---------- player files ------------------------------------------------------------------------

/// What a saved player file says. Every field is optional: missing means "not in the file".
#[derive(Serialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlayerSave {
    pub pos: Option<[f64; 3]>,
    pub dimension: Option<String>,
    pub health: Option<f32>,
    pub food: Option<i32>,
    pub xp_level: Option<i32>,
    pub game_mode: Option<i32>,
    /// Main inventory incl. hotbar (slots 0–35) and, in older versions, armour (100–103) and off hand (-106).
    pub inventory: Vec<ItemSlot>,
    pub ender_chest: Vec<ItemSlot>,
    /// 1.21.5+: armour and off hand live in "equipment" keyed by slot name.
    pub equipment: Vec<ItemSlot>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ItemSlot {
    /// Numeric slot, or the equipment key ("head", "chest", "legs", "feet", "offhand", …).
    pub slot: String,
    pub id: String,
    pub count: i32,
    /// True when the item carries extra data (enchantments, names, contents…). Shown, never dropped.
    pub has_extra_data: bool,
}

fn num_i(v: &Value) -> Option<i64> {
    match v { Value::Byte(b) => Some(*b as i64), Value::Short(s) => Some(*s as i64), Value::Int(i) => Some(*i as i64), Value::Long(l) => Some(*l), _ => None }
}
fn num_f(v: &Value) -> Option<f64> {
    match v { Value::Float(f) => Some(*f as f64), Value::Double(d) => Some(*d), _ => num_i(v).map(|i| i as f64) }
}

fn item_of(slot: String, v: &Value) -> Option<ItemSlot> {
    let Value::Compound(m) = v else { return None };
    let Some(Value::String(id)) = m.get("id") else { return None };
    // 1.20.5+: "count" (int, default 1), "components". Older: "Count" (byte), "tag".
    let count = m.get("count").or_else(|| m.get("Count")).and_then(num_i).unwrap_or(1) as i32;
    let has_extra_data = m.contains_key("components") || m.contains_key("tag");
    Some(ItemSlot { slot, id: id.clone(), count, has_extra_data })
}

fn item_list(v: Option<&Value>) -> Vec<ItemSlot> {
    let Some(Value::List(items)) = v else { return vec![] };
    items.iter().filter_map(|it| {
        let Value::Compound(m) = it else { return None };
        let slot = m.get("Slot").and_then(num_i).map(|s| s.to_string()).unwrap_or_else(|| "?".into());
        item_of(slot, it)
    }).collect()
}

/// Parse a gzip-compressed player file (`playerdata/<uuid>.dat` or the 26.x `players` folder).
pub fn read_player(path: &Path) -> Result<PlayerSave, String> {
    let raw = std::fs::read(path).map_err(|e| e.to_string())?;
    parse_player(&raw)
}

pub fn parse_player(raw: &[u8]) -> Result<PlayerSave, String> {
    let mut nbt = Vec::new();
    if raw.starts_with(&[0x1f, 0x8b]) {
        flate2::read::GzDecoder::new(raw).read_to_end(&mut nbt).map_err(|e| e.to_string())?;
    } else {
        nbt.extend_from_slice(raw);
    }
    let root: HashMap<String, Value> = fastnbt::from_bytes(&nbt).map_err(|e| e.to_string())?;
    let mut p = PlayerSave::default();
    if let Some(Value::List(l)) = root.get("Pos") {
        if l.len() == 3 {
            if let (Some(x), Some(y), Some(z)) = (num_f(&l[0]), num_f(&l[1]), num_f(&l[2])) { p.pos = Some([x, y, z]); }
        }
    }
    p.dimension = match root.get("Dimension") {
        Some(Value::String(s)) => Some(s.clone()),
        Some(v) => num_i(v).map(|n| match n { -1 => "minecraft:the_nether".into(), 1 => "minecraft:the_end".into(), _ => "minecraft:overworld".into() }),
        None => None,
    };
    p.health = root.get("Health").and_then(num_f).map(|h| h as f32);
    p.food = root.get("foodLevel").and_then(num_i).map(|n| n as i32);
    p.xp_level = root.get("XpLevel").and_then(num_i).map(|n| n as i32);
    p.game_mode = root.get("playerGameType").and_then(num_i).map(|n| n as i32);
    p.inventory = item_list(root.get("Inventory"));
    p.ender_chest = item_list(root.get("EnderItems"));
    if let Some(Value::Compound(eq)) = root.get("equipment") {
        let mut keys: Vec<&String> = eq.keys().collect();
        keys.sort();
        p.equipment = keys.into_iter().filter_map(|k| item_of(k.clone(), &eq[k])).collect();
    }
    Ok(p)
}

#[cfg(test)]
mod tests {
    use super::*;
    use fastnbt::{LongArray, Value};
    use std::io::Write;

    fn region_with(chunk_nbt: &[u8], kind: u8) -> Vec<u8> {
        let payload = match kind {
            2 => { let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast()); e.write_all(chunk_nbt).unwrap(); e.finish().unwrap() }
            _ => chunk_nbt.to_vec(),
        };
        let mut f = vec![0u8; 2 * SECTOR];
        let sectors = (payload.len() + 5).div_ceil(SECTOR);
        f[0..4].copy_from_slice(&[0, 0, 2, sectors as u8]); // chunk (0,0) at sector 2
        f.extend_from_slice(&((payload.len() + 1) as u32).to_be_bytes());
        f.push(kind);
        f.extend_from_slice(&payload);
        f.resize(2 * SECTOR + sectors * SECTOR, 0);
        f
    }

    fn chunk_value(dv: i32) -> Vec<u8> {
        // Section: palette [air, stone, grass_block], 4 bits per block; block (0,0,0)=2, (1,0,0)=1.
        let mut longs = vec![0i64; 256];
        longs[0] = 2 | (1 << 4);
        let state = |n: &str| { let mut m = HashMap::new(); m.insert("Name".to_string(), Value::String(n.into())); Value::Compound(m) };
        let mut bs = HashMap::new();
        bs.insert("palette".into(), Value::List(vec![state("minecraft:air"), state("minecraft:stone"), state("minecraft:grass_block")]));
        bs.insert("data".into(), Value::LongArray(LongArray::new(longs)));
        let mut bi = HashMap::new();
        bi.insert("palette".into(), Value::List(vec![Value::String("minecraft:plains".into())]));
        let mut sec = HashMap::new();
        sec.insert("Y".into(), Value::Byte(4));
        sec.insert("block_states".into(), Value::Compound(bs));
        sec.insert("biomes".into(), Value::Compound(bi));
        let mut root = HashMap::new();
        root.insert("DataVersion".into(), Value::Int(dv));
        root.insert("xPos".into(), Value::Int(3));
        root.insert("zPos".into(), Value::Int(-2));
        root.insert("Status".into(), Value::String("minecraft:full".into()));
        root.insert("sections".into(), Value::List(vec![Value::Compound(sec)]));
        fastnbt::to_bytes(&Value::Compound(root)).unwrap()
    }

    #[test]
    fn reads_a_zlib_chunk_with_palette() {
        let r = Region::from_bytes(region_with(&chunk_value(4600), 2));
        assert!(r.has_chunk(0, 0) && !r.has_chunk(1, 0));
        let c = r.chunk(0, 0).unwrap();
        assert_eq!((c.x, c.z, c.status.as_deref()), (Some(3), Some(-2), Some("minecraft:full")));
        let s = &c.sections[0];
        assert_eq!(s.y, 4);
        assert_eq!(s.block(0, 0, 0), "minecraft:grass_block");
        assert_eq!(s.block(1, 0, 0), "minecraft:stone");
        assert_eq!(s.block(5, 9, 5), "minecraft:air");
        assert_eq!(s.biome(7, 7, 7), Some("minecraft:plains"));
    }

    #[test]
    fn missing_old_and_unknown_compression_are_reported_not_guessed() {
        let r = Region::from_bytes(region_with(&chunk_value(4600), 2));
        assert_eq!(r.chunk(5, 5).err(), Some(ChunkError::Missing));
        let old = Region::from_bytes(region_with(&chunk_value(2584), 3));
        assert_eq!(old.chunk(0, 0).err(), Some(ChunkError::TooOld(2584)));
        let mut lz4 = region_with(&chunk_value(4600), 3);
        lz4[2 * SECTOR + 4] = 4;
        assert_eq!(Region::from_bytes(lz4).chunk(0, 0).err(), Some(ChunkError::UnsupportedCompression(4)));
    }

    #[test]
    fn torn_chunk_is_unreadable_not_a_panic() {
        let mut f = region_with(&chunk_value(4600), 2);
        for b in &mut f[2 * SECTOR + 8..2 * SECTOR + 40] { *b = 0xAB; }
        assert!(matches!(Region::from_bytes(f).chunk(0, 0), Err(ChunkError::Unreadable(_))));
        assert!(Region::from_bytes(vec![1, 2, 3]).chunk(0, 0).is_err());
    }

    #[test]
    fn reads_player_file_old_and_new_item_formats() {
        let item = |id: &str, slot: i8, new: bool| {
            let mut m = HashMap::new();
            m.insert("id".to_string(), Value::String(id.into()));
            m.insert("Slot".to_string(), Value::Byte(slot));
            if new { m.insert("count".into(), Value::Int(16)); m.insert("components".into(), Value::Compound(HashMap::new())); }
            else { m.insert("Count".into(), Value::Byte(3)); }
            Value::Compound(m)
        };
        let mut eq = HashMap::new();
        let mut helm = HashMap::new();
        helm.insert("id".to_string(), Value::String("minecraft:iron_helmet".into()));
        eq.insert("head".to_string(), Value::Compound(helm));
        let mut root = HashMap::new();
        root.insert("Pos".to_string(), Value::List(vec![Value::Double(1.5), Value::Double(64.0), Value::Double(-20.25)]));
        root.insert("Dimension".into(), Value::String("minecraft:the_nether".into()));
        root.insert("Health".into(), Value::Float(17.0));
        root.insert("Inventory".into(), Value::List(vec![item("minecraft:torch", 0, true), item("minecraft:dirt", 1, false)]));
        root.insert("EnderItems".into(), Value::List(vec![item("minecraft:diamond", 4, true)]));
        root.insert("equipment".into(), Value::Compound(eq));
        let nbt = fastnbt::to_bytes(&Value::Compound(root)).unwrap();
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(&nbt).unwrap();
        let p = parse_player(&gz.finish().unwrap()).unwrap();
        assert_eq!(p.pos, Some([1.5, 64.0, -20.25]));
        assert_eq!(p.dimension.as_deref(), Some("minecraft:the_nether"));
        assert_eq!(p.health, Some(17.0));
        assert_eq!((p.inventory[0].count, p.inventory[0].has_extra_data), (16, true));
        assert_eq!((p.inventory[1].id.as_str(), p.inventory[1].count), ("minecraft:dirt", 3));
        assert_eq!(p.ender_chest[0].slot, "4");
        assert_eq!((p.equipment[0].slot.as_str(), p.equipment[0].count), ("head", 1));
    }

    #[test]
    fn palette_entries_in_every_known_shape() {
        let c = |pairs: &[(&str, &str)]| Value::Compound(pairs.iter().map(|(k, v)| (k.to_string(), Value::String(v.to_string()))).collect());
        assert_eq!(palette_name(&Value::String("minecraft:stone".into())).as_deref(), Some("minecraft:stone"));
        assert_eq!(palette_name(&c(&[("", "minecraft:tuff")])).as_deref(), Some("minecraft:tuff"));
        assert_eq!(palette_name(&c(&[("id", "minecraft:glow_lichen")])).as_deref(), Some("minecraft:glow_lichen"));
        assert_eq!(palette_name(&c(&[("Name", "minecraft:dirt")])).as_deref(), Some("minecraft:dirt"));
        assert_eq!(palette_name(&c(&[("x", "y")])), None);
    }

    /// Reads real region files from throwaway test worlds, if present. Never writes.
    #[test]
    fn reads_real_test_worlds_read_only() {
        let base = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.testdata/servers");
        let worlds = ["clone-test", "live-vanilla-26.3", "live-fabric-26.3", "live-neoforge-1.21.1", "live-forge-1.20.1"];
        for w in worlds {
            let (_, dims) = crate::worlds::dim_dirs(&base.join(w), "world");
            let Some((_, ow)) = dims.first() else { continue };
            let Ok(rd) = std::fs::read_dir(ow.join("region")) else { continue };
            let Some(file) = rd.flatten().map(|e| e.path()).find(|p| p.extension().is_some_and(|e| e == "mca")) else { continue };
            let before = std::fs::metadata(&file).unwrap().modified().unwrap();
            let r = Region::read(&file).unwrap();
            let (mut ok, mut other) = (0, 0);
            for z in 0..32 { for x in 0..32 {
                match r.chunk(x, z) { Ok(c) => { assert!(c.data_version >= MIN_DATA_VERSION); ok += 1 } Err(ChunkError::Missing) => {} Err(e) => { other += 1; eprintln!("{w} {x},{z}: {e:?}") } }
            }}
            eprintln!("{w}: {} → {ok} chunks read, {other} not readable", file.display());
            assert!(ok > 0 || other == 0, "{w}: no chunk could be read");
            assert_eq!(std::fs::metadata(&file).unwrap().modified().unwrap(), before, "file must not change");
        }
    }
}
