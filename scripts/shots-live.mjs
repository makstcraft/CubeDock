// Hidden, light visual check of the LIVE screens (not the mockup) with fake backend data.
// A headless browser gets a fake Tauri bridge, so the live code paths render without the real
// app, without servers and without touching any files. These screenshots are NOT proof that the
// real app works: label them "not verified in the real app".
// Usage: npm run dev (another terminal), then: node scripts/shots-live.mjs [outDir] [only]
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const out = process.argv[2] ?? "shots-live";
const only = process.argv[3] ?? "";
mkdirSync(out, { recursive: true });

// Everything the fake bridge answers. Runs inside the page.
const bridge = () => {
  const now = Math.floor(Date.now() / 1000);
  const t0 = now - 1500;
  const samples = [];
  for (let i = 0; i <= 120; i++) {
    const t = t0 + i * 6;
    if (i > 50 && i < 70) continue; // a pause: no reports
    const pct = Math.min(100, i * 0.55);
    samples.push({ t, pct, chunks: Math.round(pct * 102), rate: i % 17 === 5 ? null : 38 + 10 * Math.sin(i / 7) });
  }
  const server = (id, name, status, extra = {}) => ({ id, name, iconId: "cube", iconData: null, status, software: "Paper", version: "26.3", build: 12, playersOnline: status === "running" ? 2 : 0, players: status === "running" ? ["jeb_", "Alex"] : [], playersMax: 20, ramMb: 4096, javaPort: 25565, motd: "A throwaway test server", startedAt: status === "running" ? now - 3600 : null, javaVersion: "21", javaMajor: 21, folder: "E:/fake/" + id, crash: null, stopOverdue: false, eulaAccepted: true, joinMethod: "lan", userStarted: true, ...extra });
  const state = {
    saveFails: false,
    props: [
      { key: "motd", value: "A throwaway test server", label: "Server list message", help: "Shown in the multiplayer list.", group: "General", control: "text", options: [], min: null, max: 59, default: "A Minecraft Server", restart: true, known: true },
      { key: "max-players", value: "20", label: "Player limit", help: "How many people can be online at once.", group: "General", control: "number", options: [], min: 1, max: 500, default: "20", restart: true, known: true },
      { key: "pvp", value: "true", label: "Players can hurt each other", help: "PvP.", group: "Gameplay", control: "toggle", options: [], min: null, max: null, default: "true", restart: true, known: true },
      { key: "difficulty", value: "easy", label: "Difficulty", help: "How hard mobs hit.", group: "Gameplay", control: "select", options: ["peaceful", "easy", "normal", "hard"], min: null, max: null, default: "easy", restart: false, known: true },
      { key: "online-mode", value: "true", label: "Check accounts with Mojang", help: "Stops people joining as someone else.", group: "Access", control: "toggle", options: [], min: null, max: null, default: "true", restart: true, known: true },
      { key: "some-mod-key", value: "7", label: "some-mod-key", help: "", group: "Other", control: "text", options: [], min: null, max: null, default: null, restart: true, known: false },
    ],
  };
  const pregen = (kind) => ({
    supported: true, reason: null, installed: kind !== "notinstalled", running: kind !== "stopped", players: 0, level: "world", free: 120e9, awake: kind === "running",
    job: kind === "idle" || kind === "notinstalled" || kind === "stopped" ? null : { world: "minecraft:overworld", dim: "overworld", shape: "square", cx: 0, cz: 0, radius: 800 },
    live: kind === "running" ? { status: "running", message: null, progress: { world: "minecraft:overworld", chunks: 6732, percent: 66.0, etaSecs: 312, rate: 41.3, current: [-40, 20] } }
      : kind === "paused" ? { status: "paused", message: null, progress: null }
      : kind === "failed" ? { status: "failed", message: "Chunky said: No tasks to continue.", progress: null }
      : kind === "done" ? { status: "done", message: null, progress: { world: "minecraft:overworld", chunks: 10201, percent: 100, etaSecs: 0, rate: null } }
      : { status: "idle", message: null, progress: null },
    history: { world: "minecraft:overworld", samples: kind === "done" ? samples : samples.slice(0, -10), marks: [{ t: t0, kind: "started" }, { t: t0 + 51 * 6, kind: "paused" }, { t: t0 + 70 * 6, kind: "continued" }, ...(kind === "done" ? [{ t: t0 + 120 * 6, kind: "done" }] : kind === "failed" ? [{ t: now - 40, kind: "failed" }] : [])] },
    now,
  });
  const answers = {
    list_servers: () => [server("s1", "Weekend Survival", window.__status ?? "running"), server("s2", "Creative Build", "stopped", { javaPort: 25566, software: "Fabric" }), ...Array.from({ length: (window.__many ?? 0) }, (_, i) => server("x" + i, "Test server " + (i + 3), i % 3 ? "stopped" : "running", { javaPort: 25567 + i, crash: null, ...(i === 1 ? { status: "crashed", crash: "Exception in server tick loop" } : {}) }))],
    get_settings: () => ({ theme: window.__theme ?? "dark", motion: "system", gameReserve: true, serversDir: null, checkServerUpdates: false, noobMode: !!window.__noob, dismissedTips: [], closeAction: "ask" }),
    set_settings: (a) => a.settings,
    get_draft: () => null, set_draft: () => null, find_leftovers: () => [], system_memory: () => ({ totalMb: 32768, availableMb: 18000 }),
    memory_budget: () => ({ totalMb: 32768, availableMb: 18000, serversMb: 4096 }),
    app_info: () => ({ version: "0.1.0", dev: true, dataDir: "E:/fake", serversDir: "E:/fake/servers" }),
    server_metrics: () => ({ ramMb: 2900, cpuPct: 14, cpuThreads: 16, diskBytes: 2.1e9, diskFreeBytes: 120e9 }),
    props_get: () => ({ entries: state.props, running: (window.__status ?? "running") === "running" }),
    props_save: async (a) => { await new Promise((r) => setTimeout(r, 600)); if (window.__saveFails) throw { kind: "Invalid", message: "Port 25566 is used by another of your servers." }; for (const c of a.changes) { const e = state.props.find((p) => p.key === c.key); if (e) e.value = c.value; if (c.key === "motd") window.__motdFile = c.value; } return (window.__status ?? "running") === "running"; },
    config_files: () => [{ path: "config/paper-global.yml", format: "yaml" }],
    config_read: () => ({ text: "# Paper settings\nchunk-loading:\n  max-concurrent-sends: 2 # per player\n  autoconfig-send-distance: true\n", scalars: [{ path: "chunk-loading.max-concurrent-sends", line: 3, kind: "int", value: "2", comment: "per player" }, { path: "chunk-loading.autoconfig-send-distance", line: 4, kind: "bool", value: "true", comment: null }] }),
    config_set_values: async () => { await new Promise((r) => setTimeout(r, 400)); },
    config_save_raw: async () => { await new Promise((r) => setTimeout(r, 400)); },
    motd_get: () => null, motd_info: () => ({ legacy: (window.__motdFile ?? "A throwaway test server"), plugins: true, mini: window.__mini ? { fileName: "MiniMOTD.jar", enabled: true, config: "main.conf", lines: window.__miniSaved ?? ["<gold>Hello", "World"], problem: null, count: 1 } : null }),
    motd_set_mini: async (a) => { await new Promise((r) => setTimeout(r, 300)); window.__miniSaved = [a.line1, a.line2]; return true; }, server_log: () => window.__log ?? [], send_command: (a) => { window.__log = [...(window.__log ?? []), { t: "12:00:00", lvl: "INFO", msg: a.text === "seed" ? "Seed: [-4172144997902289642]" : "Unknown command" }]; return null; }, console_sessions: () => [], sleep_get: () => null, update_plan: () => null, storage_report: () => null,
    worlds_list: () => ({ supported: true, current: "world", stopped: false, worlds: [{ name: "world", current: true, size: 4.2e8, layout: "Minecraft 26", dims: [] }] }),
    pregen_get: () => pregen(window.__pregen ?? "running"),
    players_list: () => ({ rows: [{ name: "jeb_", uuid: "1", whitelisted: true, op: false, banned: false, banReason: null, online: true, platform: "Java" }, { name: "Alex", uuid: "2", whitelisted: true, op: false, banned: false, banReason: null, online: false, platform: "Java" }], whitelistOn: true, onlineMode: true, running: true }),
    roles_get: () => { const cat = [["help","Show help"],["list","List players"],["msg","Private message"],["seed","Show the world seed"],["say","Broadcast"],["kick","Kick a player"],["ban","Ban a player"],["pardon","Unban"],["whitelist","Manage whitelist"],["teleport","Teleport"],["spectate","Spectate"],["gamemode","Change game mode"],["time","Set time"],["weather","Set weather"],["give","Give items"],["effect","Give effects"],["setblock","Place a block"],["fill","Fill an area"],["save-all","Save the world"],["stop","Stop the server"],["execute","Run commands as others"],["op","Make operator"]].map(([n, d]) => ({ name: n, node: "minecraft.command." + n, desc: d, dangerous: n === "execute" || n === "op" })); const role = (key, name, w, k) => ({ key, name, weight: w, nodes: cat.slice(0, k).map((c) => c.node), preset: true }); const roles = [role("member", "Member", 10, 4), role("helper", "Helper", 20, 9), role("moderator", "Moderator", 30, 14), role("admin", "Admin", 40, 20)]; return { supported: true, reason: null, installed: true, running: true, loaded: true, roles, applied: roles, members: [["jeb_", "helper"]], ops: [], catalog: cat, presets: roles }; },
    stats_get: () => ({ trackingSince: now - 86400 * 3, level: "world", worldFiles: true, companionSupported: true, companionReason: null, companionInstalled: true, companionCurrent: true, allowOthers: false, running: true,
      rows: [{ name: "jeb_", uuid: "1", online: true, tracked: { name: "jeb_", firstSeen: now - 86400, lastSeen: now, sessions: [{ join: now - 3600, leave: null }], playSecs: 3600 }, game: { playSecs: 98000, deaths: 3, mobKills: 120, playerKills: 0, mined: 4521, distanceCm: 9000000, updated: now - 300 } },
        { name: "Alex", uuid: "2", online: false, tracked: null, game: { playSecs: 7200, deaths: 1, mobKills: 12, playerKills: 1, mined: 310, distanceCm: 400000, updated: now - 9000 } },
        { name: "A_rather_long_player_name", uuid: "3", online: false, tracked: { name: "x", firstSeen: now - 86400 * 2, lastSeen: now - 7000, sessions: [], playSecs: 1200 }, game: null }] }),
    notify_get: () => ({ settings: { windows: true, windowsEvents: { joins: true, leaves: false, crashes: true }, discord: false, discordEvents: { joins: false, leaves: false, crashes: true } }, webhookSaved: false }),
    server_tick: (a) => (a.id === "s1" ? { supported: true, tps: 19.9, mspt: 12.4, history: [] } : a.id === "x0" ? { supported: true, tps: 14.2, mspt: 70.3, history: [] } : { supported: false, tps: null, mspt: null, history: [] }),
    // World map: 4 green regions, one online and one offline player (all fake).
    map_regions: (a) => ({ world: "world", dim: a.dim, hasTerrain: true, regions: [[-1, -1], [0, -1], [-1, 0], [0, 0]].map(([x, z]) => ({ x, z, size: 1, modified: now })), cacheBytes: 5e6, netherSliceY: 64 }),
    map_tile: (a) => ({ x: a.x, z: a.z, pngBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk2Mv4HwAE1gIzdo4XXwAAAABJRU5ErkJggg==", fromCache: true, meta: { version: 1, renderedAt: now, stats: { chunks: 1024, missing: 0, unreadable: 0, tooOld: 0, unsupported: 0, unknownBlocks: [] } } }),
    map_players: () => ({ running: true, online: [{ name: "jeb_", pos: [40, 70, -30], dim: "minecraft:overworld", atMs: Date.now() }, { name: "Notch", pos: [-60, 64, 20], dim: "minecraft:overworld", atMs: Date.now() }], notPollable: [], offline: [{ uuid: "2", name: "Alex", pos: [120, 64, 90], dim: "minecraft:overworld", lastSeen: now - 7300, lastSeenSource: "app" }], unreadableFiles: 0 }),
    map_player_detail: () => ({ uuid: "1", savedAt: now - 7200, save: { pos: [40, 70, -30], dimension: "minecraft:overworld", health: 17, food: 14, xpLevel: 12, gameMode: 0,
      inventory: [["0", "minecraft:diamond_pickaxe", 1, true], ["1", "minecraft:cooked_beef", 23, false], ["2", "minecraft:torch", 64, false], ["9", "minecraft:oak_log", 40, false], ["10", "minecraft:cobblestone", 64, false], ["20", "minecraft:iron_ingot", 9, false]].map(([slot, id, count, hasExtraData]) => ({ slot, id, count, hasExtraData })),
      enderChest: [], equipment: [{ slot: "head", id: "minecraft:iron_helmet", count: 1, hasExtraData: false }, { slot: "chest", id: "minecraft:iron_chestplate", count: 1, hasExtraData: true }] } }),
    map_item_icons: () => ({ source: null, icons: {} }),
    map_pins: () => [], seed_info: () => null,
    // Connect: documentation-range addresses only (never a real IP).
    connect_info: () => ({ port: 25565, software: "Fabric", version: "26.3", lan: { ip: "192.168.1.20", note: null }, boundIp: null, bindProblem: null, onlineMode: true, modsRequired: [], modsUnknown: [], modLoader: true }),
    connect_public_ip: () => ({ ip: "203.0.113.7", service: "ipify.org", checkedAt: Date.now() }),
    "plugin:event|listen":() => Math.floor(Math.random() * 1e6), "plugin:event|unlisten": () => null,
  };
  window.__calls = [];
  window.__TAURI_INTERNALS__ = {
    transformCallback: (cb) => { const id = Math.floor(Math.random() * 1e9); window["_" + id] = cb; return id; },
    unregisterCallback: () => {},
    invoke: async (cmd, args) => { window.__calls.push(cmd); const f = answers[cmd]; if (!f) { console.warn("mock: no answer for " + cmd); return null; } return f(args ?? {}); },
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
};

const browser = await chromium.launch({ channel: "msedge", headless: true });
const errors = [];
const run = async (name, w, h, theme, setup, steps) => {
  if (only && !name.includes(only)) return;
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => (m.type() === "error") && errors.push(`${name}: ${m.text()}`));
  await page.addInitScript(bridge);
  await page.addInitScript(setup ?? (() => {}));
  await page.addInitScript((t) => { window.__theme = t; }, theme);
  await page.goto("http://localhost:5180");
  await page.waitForTimeout(600);
  try { await steps(page); } catch (e) { errors.push(name + ": step failed: " + String(e.message).split(String.fromCharCode(10))[0]); }
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${name}-${theme}-${w}.png`, fullPage: false });
  await page.close();
};
const openTab = async (page, t) => { await page.click(".slot:has-text('Weekend Survival')", { timeout: 5000 }); await page.click(`.tab:has-text("${t}")`); await page.waitForTimeout(500); };
const toPregen = async (page) => { await openTab(page, "Worlds"); const p = page.locator("section:has(h3:text-is('Pre-generate the world')), section[aria-labelledby='pregen-h']").first(); await p.scrollIntoViewIfNeeded().catch(() => {}); };

for (const theme of ["dark", "light"]) {
  for (const [w, h] of [[1440, 900], [760, 1000]]) {
    for (const k of ["running", "paused", "done", "failed", "idle", "notinstalled"]) {
      await run(`pregen-${k}`, w, h, theme, (kk) => { window.__pregen = kk; }, async (p) => { await p.evaluate((kk) => { window.__pregen = kk; }, k); await toPregen(p); });
    }
  }
  for (const [w, h] of [[1440, 900], [1100, 760], [900, 1200]]) {
    for (const who of ["jeb_", "Alex"]) {
      for (const noob of [false, true]) {
        await run(`map-${who}${noob ? "-noob" : ""}`, w, h, theme, noob ? () => { window.__noob = true; } : null, async (p) => { await openTab(p, "Map"); await p.waitForTimeout(800); await p.click(`.map-player:has-text("${who}")`); await p.waitForTimeout(500); });
      }
    }
  }
  for (const [w, h] of [[1440, 900], [1100, 760], [760, 1000], [390, 844]]) {
    for (const noob of [false, true]) {
      await run(`connect-internet${noob ? "-noob" : ""}`, w, h, theme, noob ? () => { window.__noob = true; } : null, async (p) => {
        await openTab(p, "Connect"); await p.getByRole("radio", { name: /internet/i }).click(); await p.getByRole("button", { name: /public address/i }).click(); await p.waitForTimeout(300);
        await p.locator("details.help.text summary, summary[aria-label='How to forward the port']").first().click().catch(() => {});
      });
    }
  }
  await run("config", 1440, 900, theme, null,async (p) => { await openTab(p, "Settings"); });
  await run("worlds-seed", 1440, 900, theme, null, async (p) => { await openTab(p, "Worlds"); await p.waitForTimeout(2500); await p.locator("#seed-h").scrollIntoViewIfNeeded(); });
  await run("lost-edits", 1440, 900, theme, () => { localStorage.setItem("si.pendingProps.v1.s1", JSON.stringify({ at: Date.now(), values: { "max-players": "30" } })); }, async (p) => { await p.click(".slot:has-text('Weekend Survival')"); await p.waitForTimeout(800); });
  await run("tabs-narrow", 760, 1000, theme, null, async (p) => { await openTab(p, "Backups"); });
  await run("config-changed", 1440, 900, theme, null, async (p) => { await openTab(p, "Settings"); await p.fill("input[aria-label='Player limit'], [aria-label='Player limit'] input", "25").catch(() => {}); await p.click("text=Players can hurt each other >> xpath=ancestor::div[contains(@class,'spread')][1] >> [role=switch]").catch(() => {}); });
  await run("config-other", 1440, 900, theme, null, async (p) => { await openTab(p, "Settings"); await p.click("text=config/paper-global.yml"); });
}
await browser.close();
console.log(errors.length ? errors.join("\n") : "no page errors");
