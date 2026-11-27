// The real world seed, read from the server itself (Phase 3D).
// Minecraft answers the console command `seed` with "Seed: [<number>]". The app sends it once
// while the server runs (or finds an earlier answer in the log) and remembers the number per
// server and world, so it shows even while the server is stopped. Never guessed: a seed typed
// in setup is only "requested" until the server confirms it.

const SEED_RE = /Seed: \[(-?\d{1,20})\]/;

/** Newest seed the server reported in these console lines, or null. */
export function parseSeed(lines: { msg: string }[]): string | null {
  // Paper colours the number with ANSI codes ("Seed: [ESC[38;5;10m12345ESC[0m]"), found in the real app.
  // eslint-disable-next-line no-control-regex
  for (let i = lines.length - 1; i >= 0; i--) { const m = SEED_RE.exec(lines[i].msg.replace(/\u001b\[[0-9;]*m/g, "")); if (m) return m[1]; }
  return null;
}

const key = (serverId: string, world: string) => `si.seed.v1.${serverId}.${world}`;
export interface KnownSeed { seed: string; at: number }
export function loadSeed(serverId: string, world: string): KnownSeed | null {
  try { const x = JSON.parse(localStorage.getItem(key(serverId, world)) ?? "null"); return x && typeof x.seed === "string" && /^-?\d+$/.test(x.seed) ? x : null; } catch { return null; }
}
export function saveSeed(serverId: string, world: string, seed: string) {
  try { localStorage.setItem(key(serverId, world), JSON.stringify({ seed, at: Date.now() })); } catch { /* shown for this session only */ }
}
