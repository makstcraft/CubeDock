// CubeDock's small C wrapper around cubiomes (vendor/cubiomes, MIT). Rust only sees these
// functions and an opaque generator pointer, so it never depends on cubiomes' struct layouts.
#include <stdlib.h>
#include <string.h>
#include "vendor/cubiomes/generator.h"
#include "vendor/cubiomes/finders.h"

typedef struct { Generator g; int mc; uint64_t seed; } CdGen;

CdGen *cd_new(int mc, uint32_t flags, uint64_t seed, int dim) {
    CdGen *c = (CdGen *)calloc(1, sizeof *c);
    if (!c) return NULL;
    setupGenerator(&c->g, mc, flags);
    applySeed(&c->g, dim, seed);
    c->mc = mc; c->seed = seed;
    return c;
}

void cd_free(CdGen *c) { free(c); }

int cd_biome_at(const CdGen *c, int scale, int x, int y, int z) { return getBiomeAt(&c->g, scale, x, y, z); }

/// Biomes for an sx × sz area at one height. `out` must hold sx*sz ints. Returns 0 on success.
int cd_biomes(const CdGen *c, int scale, int x, int z, int sx, int sz, int y, int *out) {
    Range r = { scale, x, z, sx, sz, y, 1 };
    int *cache = allocCache(&c->g, r);
    if (!cache) return -1;
    int err = genBiomes(&c->g, cache, r);
    if (!err) memcpy(out, cache, sizeof(int) * (size_t)sx * (size_t)sz);
    free(cache);
    return err;
}

/// Region size in chunks for a structure type, or 0 if the version doesn't have it.
int cd_region_size(int stype, int mc) {
    StructureConfig sc;
    if (!getStructureConfig(stype, mc, &sc)) return 0;
    return sc.regionSize;
}

/// Where a structure generation attempt is in one region. Returns 1 if the region has one.
int cd_structure_pos(int stype, int mc, uint64_t seed, int rx, int rz, int *x, int *z) {
    Pos p = { 0, 0 };
    int ok = getStructurePos(stype, mc, seed, rx, rz, &p);
    *x = p.x; *z = p.z;
    return ok;
}

/// Whether biomes (and, where cubiomes can, terrain) allow the structure there.
int cd_viable(CdGen *c, int stype, int x, int z) { return isViableStructurePos(stype, &c->g, x, z, 0); }

/// First `n` strongholds (block positions). `c` must be an Overworld generator. Returns count.
int cd_strongholds(CdGen *c, int n, int *xs, int *zs) {
    StrongholdIter sh;
    initFirstStronghold(&sh, c->mc, c->seed);
    int i = 0;
    while (i < n) {
        int more = nextStronghold(&sh, &c->g);
        xs[i] = sh.pos.x; zs[i] = sh.pos.z; i++;
        if (more <= 0) break;
    }
    return i;
}

/// World spawn as cubiomes estimates it (may be off by a few blocks: it depends on grass).
void cd_spawn(CdGen *c, int *x, int *z) { Pos p = getSpawn(&c->g); *x = p.x; *z = p.z; }

int cd_slime(uint64_t seed, int cx, int cz) { return isSlimeChunk(seed, cx, cz); }

#include "vendor/cubiomes/util.h"
/// Biome id → name ("plains"), or NULL.
const char *cd_biome_name(int mc, int id) { return biome2str(mc, id); }
/// cubiomes' default biome colours, 256 × RGB.
void cd_biome_colors(unsigned char out[256][3]) { initBiomeColors(out); }
