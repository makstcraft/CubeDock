// Typed bridge to the Rust backend. Every call goes through a named command; the UI never
// sends file paths the backend trusts, only server ids and validated values.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { ServerStatus } from "../data/types";

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Browser preview with fake data. Only possible in dev builds: in release this is `false`
 *  at build time, so the demo switcher and sample data paths are dropped from the bundle. */
export const DEMO: boolean = import.meta.env.DEV && !isTauri();

export interface ApiError { kind: string; message: string }
/** Thrown when the user cancelled something on purpose: callers show nothing. */
export class Silent extends Error {}
export const errText = (e: unknown) =>
  e instanceof Silent ? "" : typeof e === "object" && e && "message" in e ? String((e as ApiError).message) : String(e);

export interface EulaState { record: boolean; file: boolean; needsFile: boolean }
export const apiEula = {
  status: (id: string) => invoke<EulaState>("eula_status", { id }),
  /** Only the EULA dialog calls this, after the user ticked the box and clicked the button. */
  accept: (id: string, agreed: boolean) => invoke<void>("eula_accept", { id, agreed }),
};
/** The EULA dialog registers here. It resolves true only after the user's own acceptance. */
let eulaGate: ((id: string) => Promise<boolean>) | null = null;
export const setEulaGate = (f: typeof eulaGate) => { eulaGate = f; };
export const isEulaNeeded = (e: unknown) => typeof e === "object" && !!e && (e as ApiError).kind === "eula_needed";
export const isJavaMissing = (e: unknown) => typeof e === "object" && !!e && (e as ApiError).kind === "java_missing";
/** The Java dialog registers here. It resolves true only after Java was downloaded. */
let javaGate: ((id: string, message: string) => Promise<boolean>) | null = null;
export const setJavaGate = (f: typeof javaGate) => { javaGate = f; };
export const apiJava = { repair: (id: string) => invoke<string>("java_repair", { id }) };
/** Start (or restart). If the EULA isn't accepted or Java is missing, ask the user, fix it, and
 *  try again (at most once per problem). Cancel starts nothing. */
export const startGated = (cmd: "start_server" | "restart_server") => async (id: string): Promise<void> => {
  const asked = new Set<string>();
  for (;;) {
    try { await invoke<void>(cmd, { id }); return; }
    catch (e) {
      if (isEulaNeeded(e) && eulaGate && !asked.has("eula")) {
        asked.add("eula");
        if (!(await eulaGate(id))) throw new Silent("EULA not accepted");
      } else if (isJavaMissing(e) && javaGate && !asked.has("java")) {
        asked.add("java");
        if (!(await javaGate(id, errText(e)))) throw new Silent("Java not downloaded");
      } else throw e;
    }
  }
};

export interface ServerDto {
  id: string; name: string; iconId: string; iconData: string | null; status: Exclude<ServerStatus, "installing" | "update">;
  software: string; version: string; build: number | null; playersOnline: number; players: string[]; playersMax: number;
  ramMb: number; javaPort: number; motd: string; startedAt: number | null; javaVersion: string; javaMajor: number;
  folder: string; crash: string | null; stopOverdue: boolean; eulaAccepted: boolean; joinMethod: string; userStarted: boolean;
}
export interface Snapshot { id: string; status: ServerDto["status"]; pid: number | null; startedAt: number | null; players: string[]; crash: string | null; stopOverdue: boolean }
export interface LogLine { t: string; lvl: "INFO" | "WARN" | "ERROR"; msg: string; mine?: boolean }
export interface Settings { theme: "dark" | "light"; motion: "system" | "reduce"; gameReserve: boolean; serversDir: string | null; checkServerUpdates: boolean; noobMode: boolean; dismissedTips: string[]; closeAction: "ask" | "tray" | "quit" }
export interface Draft { step: number; name: string; tpl: string; icon: string }
export interface VersionInfo { id: string; latest: boolean }
export interface MemoryInfo { totalMb: number; availableMb: number; serversMb?: number }
export interface AppInfo { version: string; dev: boolean; dataDir: string; serversDir: string }
export interface CreatePreview { javaMajor: number; javaInstalled: boolean; javaJdk: boolean; port: number; folder: string; downloadBytes: number | null; build: number | null; buildLabel: string | null }
export interface CreateRequest {
  name: string; iconId: string; iconPng: number[]; customIcon: boolean; software: string; version: string;
  ramMb: number; maxPlayers: number; joinMethod: string; template: string; settings: [string, string][];
  eulaAccepted: boolean; firstStart: boolean; customJar: string | null; extras: string[]; iconOriginal: number[] | null;
}
export interface JobProgress { jobId: string; step: number; steps: string[]; done: number | null; total: number | null; note: string | null }
export interface JobDone { jobId: string; ok: boolean; serverId: string | null; error: ApiError | null }
export interface Metrics { ramMb: number | null; cpuPct: number | null; cpuThreads: number; diskBytes: number; diskFreeBytes: number | null }
export interface RuntimeDto { id: string; vendor: string; major: number; release: string; usedBy: string[] }
export interface Leftover { serverId: string; pid: number }

export const api = {
  appInfo: () => invoke<AppInfo>("app_info"),
  /** One-time note when damaged settings were reset at start (null afterwards). */
  settingsRecoveryNote: () => invoke<string | null>("settings_recovery_note"),
  getSettings: () => invoke<Settings>("get_settings"),
  setSettings: (settings: Settings) => invoke<Settings>("set_settings", { settings }),
  getDraft: () => invoke<Draft | null>("get_draft"),
  setDraft: (draft: Draft | null) => invoke<void>("set_draft", { draft }),
  memory: () => invoke<MemoryInfo>("system_memory"),
  listServers: () => invoke<ServerDto[]>("list_servers"),
  listVersions: (software: string) => invoke<VersionInfo[]>("list_versions", { software }),
  previewCreate: (software: string, version: string, name: string, customJar: string | null = null) => invoke<CreatePreview>("preview_create", { software, version, name, customJar }),
  createServer: (req: CreateRequest) => invoke<string>("create_server", { req }),
  cancelJob: (jobId: string) => invoke<boolean>("cancel_job", { jobId }),
  start: (id: string) => startGated("start_server")(id),
  stop: (id: string) => invoke<void>("stop_server", { id }),
  restart: (id: string) => startGated("restart_server")(id),
  forceStop: (id: string) => invoke<void>("force_stop_server", { id }),
  send: (id: string, text: string) => invoke<void>("send_command", { id, text }),
  log: (id: string) => invoke<LogLine[]>("server_log", { id }),
  consoleSessions: (id: string) => invoke<ConsoleSession[]>("console_sessions", { id }),
  consoleSession: (id: string, session: string) => invoke<LogLine[]>("console_session", { id, session }),
  crashReport: (id: string, name: string) => invoke<string>("crash_report", { id, name }),
  metrics: (id: string) => invoke<Metrics>("server_metrics", { id }),
  deleteServer: (id: string, keepBackups: boolean, stopFirst: boolean) => invoke<void>("delete_server", { id, keepBackups, stopFirst }),
  unregisterServer: (id: string, stopFirst: boolean) => invoke<void>("unregister_server", { id, stopFirst }),
  renameServer: (id: string, name: string) => invoke<void>("rename_server", { id, name }),
  clonePreview: (id: string) => invoke<{ size: number; free: number | null; port: number; stopped: boolean; folder: string }>("clone_preview", { id }),
  cloneServer: (id: string, name: string) => invoke<string>("clone_server", { id, name }),
  openFolder: (id: string) => invoke<void>("open_server_folder", { id }),
  openLink: (which: "eula") => invoke<void>("open_link", { which }),
  /** Opens an https link under github.com/makstcraft/CubeDock in the browser; anything else is refused. */
  openProjectLink: (url: string) => invoke<void>("open_project_link", { url }),
  runtimes: () => invoke<RuntimeDto[]>("list_runtimes"),
  removeRuntime: (id: string) => invoke<void>("remove_runtime", { id }),
  leftovers: () => invoke<Leftover[]>("find_leftovers"),
  endLeftover: (serverId: string) => invoke<void>("end_leftover", { serverId }),
  quit: (force: boolean) => invoke<boolean>("quit_app", { force }),
  window: (action: "minimize" | "toggleMaximize" | "toggleFullscreen" | "close" | "hide") => invoke<void>("window_action", { action }),
};

export interface ConsoleSession { id: string; started: number; ended: number; exitCode: number | null; crashed: boolean; crash: string | null; crashReport: string | null; lines: number }
export interface WorldDim { dim: "overworld" | "nether" | "end"; folder: string; exists: boolean; size: number }
export interface WorldsView { supported: boolean; current: string; stopped: boolean; worlds: { name: string; current: boolean; size: number; layout: string; dims: WorldDim[] }[] }
export interface StorageItem { key: string; label: string; detail: string; bytes: number; kind: string; blocked: string | null; recycle: boolean }
export interface StorageReport { servers: { id: string; name: string; world: number; backups: number; logs: number; software: number; other: number; total: number }[]; runtimes: number; cache: number; items: StorageItem[]; free: number | null }
export interface SleepView { settings: { enabled: boolean; minutes: number }; supported: boolean; state: { enabled: boolean; supported: boolean; idleSince: number | null; stopsAt: number | null; paused: string | null } | null }
export interface PregenView { supported: boolean; reason: string | null; installed: boolean; running: boolean; players: number; level: string; free: number | null; awake: boolean;
  job: { world: string; dim: string; shape: string; cx: number; cz: number; radius: number } | null;
  live: { status: string; message: string | null; progress: { world: string; chunks: number; percent: number; etaSecs: number | null; rate: number | null; current?: [number, number] | null } | null };
  history: { world: string; samples: { t: number; pct: number; chunks: number; rate: number | null }[]; marks: { t: number; kind: string }[] }; now: number }
export interface UpdateTarget { version: string; label: string | null; kind: "build" | "minecraft" }
export interface UpdatePlan { software: string; currentVersion: string; currentLabel: string | null; supported: boolean; reason: string | null; sameVersion: UpdateTarget | null; newer: string[]; hasWorld: boolean; eula: boolean; running: boolean;
  rollback: { backupId: string; fromVersion: string; fromLabel: string | null; toVersion: string; toLabel: string | null; at: number; check: string } | null }
export interface UpdateCheck { target: UpdateTarget; javaFrom: number; javaTo: number; changes: { title: string; fileName: string; from: string | null; to: string | null; action: "update" | "same" | "off" | "unknown" }[]; breaks: string[]; backupEstimate: number; free: number | null }
export const api5 = {
  plan: (id: string) => invoke<UpdatePlan>("update_plan", { id }),
  preview: (id: string, version: string) => invoke<UpdateCheck>("update_preview", { id, version }),
  run: (id: string, version: string) => invoke<string>("update_run", { id, version }),
  rollback: (id: string) => invoke<string>("update_rollback", { id }),
  forget: (id: string) => invoke<void>("update_forget_rollback", { id }),
};
export interface OptimiseItem { projectId: string; title: string; licence: string; does: string; optional: boolean; state: "add" | "installed" | "no-version" | "conflict" | "blocked"; note: string | null; versionNumber: string | null; size: number }
export interface OptimiseApplied { appliedAt: string; mods: { projectId: string; title: string; fileName: string }[]; memory: { before: number; after: number } | null; props: { key: string; before: string | null; after: string }[]; check: string }
export interface OptimisePlan { software: string; mcVersion: string; maxPlayers: number; totalMb: number; cpuThreads: number; running: boolean; eula: boolean; noModsReason: string | null;
  items: OptimiseItem[]; memory: { currentMb: number; recommendedMb: number; capMb: number; change: boolean; reason: string };
  gameplay: { key: string; label: string; current: string; suggested: string; effect: string }[]; hasProperties: boolean; applied: OptimiseApplied | null }
export const apiOpt = {
  plan: (id: string) => invoke<OptimisePlan>("optimise_plan", { id }),
  apply: (id: string, choice: { mods: string[]; memory: boolean; gameplay: string[] }) => invoke<string>("optimise_apply", { id, choice }),
  undo: (id: string) => invoke<{ kept: string[] }>("optimise_undo", { id }),
};
export interface Role { key: string; name: string; weight: number; nodes: string[]; preset: boolean }
export interface RolesView { supported: boolean; reason: string | null; installed: boolean; running: boolean; loaded: boolean; roles: Role[]; applied: Role[]; members: [string, string][]; ops: string[];
  catalog: { name: string; node: string; desc: string; dangerous: boolean }[]; presets: Role[] }
export const api6 = {
  rolesGet: (id: string) => invoke<RolesView>("roles_get", { id }),
  rolesSave: (id: string, roles: Role[]) => invoke<void>("roles_save", { id, roles }),
  rolesApply: (id: string) => invoke<number>("roles_apply", { id }),
  roleAssign: (id: string, player: string, role: string | null, removeOp: boolean) => invoke<void>("role_assign", { id, player, role, removeOp }),
  rolesCheck: (id: string, player: string) => invoke<{ node: string; allowed: boolean | null }[]>("roles_check", { id, player }),
};
export interface NotifyEvents { joins: boolean; leaves: boolean; crashes: boolean }
export interface NotifySettings { windows: boolean; windowsEvents: NotifyEvents }
export const api7 = {
  get: (id: string) => invoke<NotifySettings>("notify_get", { id }),
  set: (id: string, settings: NotifySettings) => invoke<void>("notify_set", { id, settings }),
  test: (id: string) => invoke<void>("notify_test", { id }),
};
export interface StatsGame { playSecs: number | null; deaths: number | null; mobKills: number | null; playerKills: number | null; mined: number | null; distanceCm: number | null; updated: number | null }
export interface StatsTracked { name: string; firstSeen: number; lastSeen: number; sessions: { join: number; leave: number | null }[]; playSecs: number }
export interface StatsView { trackingSince: number | null; rows: { name: string; uuid: string | null; online: boolean; tracked: StatsTracked | null; game: StatsGame | null }[]; level: string; worldFiles: boolean;
  companionSupported: boolean; companionReason: string | null; companionInstalled: boolean; companionCurrent: boolean; allowOthers: boolean; running: boolean }
export const api8 = {
  get: (id: string) => invoke<StatsView>("stats_get", { id }),
  del: (id: string, player: string | null) => invoke<void>("stats_delete", { id, player }),
  companionInstall: (id: string) => invoke<void>("companion_install", { id }),
  others: (id: string, allow: boolean) => invoke<void>("companion_set_others", { id, allow }),
};
export const api4 = {
  pregenGet: (id: string) => invoke<PregenView>("pregen_get", { id }),
  pregenStart: (id: string, dim: string, shape: string, cx: number, cz: number, radius: number) => invoke<string>("pregen_start", { id, dim, shape, cx, cz, radius }),
  pregenControl: (id: string, action: "pause" | "continue" | "cancel") => invoke<void>("pregen_control", { id, action }),
  pregenClear: (id: string) => invoke<void>("pregen_clear", { id }),
  sleepGet: (id: string) => invoke<SleepView>("sleep_get", { id }),
  sleepSet: (id: string, settings: { enabled: boolean; minutes: number }) => invoke<void>("sleep_set", { id, settings }),
  storageReport: () => invoke<StorageReport>("storage_report"),
  storageClean: (keys: string[]) => invoke<string>("storage_clean", { keys }),
  worldsList: (id: string) => invoke<WorldsView>("worlds_list", { id }),
  worldSwitch: (id: string, name: string, seed: string | null) => invoke<void>("world_switch", { id, name, seed }),
  worldResetPreview: (id: string, world: string, dim: string) => invoke<[string, number][]>("world_reset_preview", { id, world, dim }),
  worldReset: (id: string, world: string, dim: string) => invoke<string>("world_reset", { id, world, dim }),
  worldImport: (id: string, source: string, name: string) => invoke<string>("world_import", { id, source, name }),
  worldExport: (id: string, world: string, dest: string) => invoke<string>("world_export", { id, world, dest }),
};
export type MapDim = "overworld" | "nether" | "end";
export interface MapRegion { x: number; z: number; bytes: number; cached: boolean }
export interface MapRegions { world: string; dim: MapDim; hasTerrain: boolean; regions: MapRegion[]; cacheBytes: number; netherSliceY: number }
export interface TileStats { chunks: number; missing: number; unreadable: number; tooOld: number; unsupported: number; unknownBlocks: [string, number][] }
export interface MapTile { x: number; z: number; pngBase64: string; fromCache: boolean; meta: { version: number; renderedAt: number; stats: TileStats } }
export interface SeedStructureKind { key: string; label: string; dim: MapDim; status: "checked" | "uncertain" | "off"; note: string | null }
export interface SeedInfo {
  blocked: string | null; seed: string | null; version: string; checked: boolean; cautions: string[]; structures: SeedStructureKind[];
  world: { seed: number | null; structures: boolean; dims: { dim: MapDim; supported: boolean; largeBiomes: boolean; note: string | null }[]; extraDatapacks: string[] };
}
export interface SeedFound { key: string; label: string; x: number; z: number }
/** Seed prediction (Phase 3F). Everything returned is a prediction. */
export const apiSeed = {
  info: (id: string) => invoke<SeedInfo>("seed_info", { id }),
  biomes: (id: string, dim: MapDim, rx: number, rz: number) => invoke<{ pngBase64: string; cells: number; names: [number, string][] }>("seed_biomes", { id, dim, rx, rz }),
  biomeAt: (id: string, dim: MapDim, x: number, z: number) => invoke<string | null>("seed_biome_at", { id, dim, x, z }),
  structures: (id: string, dim: MapDim, kinds: string[], x0: number, z0: number, x1: number, z1: number) => invoke<SeedFound[]>("seed_structures", { id, dim, kinds, x0, z0, x1, z1 }),
  nearest: (id: string, kindKey: string, x: number, z: number) => invoke<SeedFound | null>("seed_nearest", { id, kindKey, x, z, max: null }),
  landmarks: (id: string) => invoke<{ spawn: [number, number] | null; strongholds: [number, number][] }>("seed_landmarks", { id }),
  slime: (id: string, cx0: number, cz0: number, cx1: number, cz1: number) => invoke<[number, number][]>("seed_slime", { id, cx0, cz0, cx1, cz1 }),
};
export interface ConnectInfo {
  port: number; software: string; version: string;
  lan: { ip: string | null; note: string | null };
  boundIp: string | null; bindProblem: string | null; onlineMode: boolean;
  modsRequired: string[]; modsUnknown: string[]; modLoader: boolean;
}
export interface PublicIp { ip: string; service: string; checkedAt: number }
/** How friends join (Phase 4). Reads only; changes nothing on the PC, router or DNS. */
export const apiConnect = {
  info: (id: string) => invoke<ConnectInfo>("connect_info", { id }),
  /** Asks ipify.org. Call only after the user asked for the public address. */
  publicIp: (refresh: boolean) => invoke<PublicIp>("connect_public_ip", { refresh }),
};
export interface LivePos { name: string; pos: [number, number, number] | null; dim: string | null; atMs: number }
export interface OfflinePlayer { uuid: string; name: string | null; pos: [number, number, number] | null; dim: string | null; lastSeen: number | null; lastSeenSource: "app" | "file" }
export interface MapPlayers { running: boolean; online: LivePos[]; notPollable: string[]; offline: OfflinePlayer[]; unreadableFiles: number }
export interface ItemSlot { slot: string; id: string; count: number; hasExtraData: boolean }
export interface PlayerSave { pos: [number, number, number] | null; dimension: string | null; health: number | null; food: number | null; xpLevel: number | null; gameMode: number | null; inventory: ItemSlot[]; enderChest: ItemSlot[]; equipment: ItemSlot[] }
export interface PlayerDetail { uuid: string; save: PlayerSave; savedAt: number | null }
export type PlayerCmd = { kind: "message"; text: string } | { kind: "toPlayer"; target: string } | { kind: "toPoint"; x: number; z: number; dim: MapDim };
/** World map (Phase 3F). Read-only: drawing never changes the world. */
export const apiMap = {
  regions: (id: string, dim: MapDim) => invoke<MapRegions>("map_regions", { id, dim }),
  tile: (id: string, dim: MapDim, x: number, z: number) => invoke<MapTile>("map_tile", { id, dim, x, z }),
  clearCache: (id: string) => invoke<number>("map_clear_cache", { id }),
  /** While the server runs this also asks it where online players are (answers show on the next call). */
  players: (id: string) => invoke<MapPlayers>("map_players", { id }),
  /** Saved file of one player (uuid or name). Read-only. */
  playerDetail: (id: string, who: string) => invoke<PlayerDetail>("map_player_detail", { id, who }),
  /** Teleport or message an online player (server running). */
  playerCommand: (id: string, name: string, cmd: PlayerCmd) => invoke<void>("map_player_command", { id, name, cmd }),
  /** Item pictures read from this PC's own Minecraft Java install (never shipped or downloaded). */
  itemIcons: (id: string, items: string[]) => invoke<{ source: string | null; icons: Record<string, string | null> }>("map_item_icons", { id, items }),
};
export const on = {
  consoleCleared: (f: (id: string) => void) => listen<string>("server://console-cleared", (e) => f(e.payload)),
  status: (f: (s: Snapshot) => void): Promise<UnlistenFn> => listen<Snapshot>("server://status", (e) => f(e.payload)),
  lines: (f: (p: { id: string; lines: LogLine[] }) => void) => listen<{ id: string; lines: LogLine[] }>("server://lines", (e) => f(e.payload)),
  jobProgress: (f: (p: JobProgress) => void) => listen<JobProgress>("job://progress", (e) => f(e.payload)),
  jobDone: (f: (p: JobDone) => void) => listen<JobDone>("job://done", (e) => f(e.payload)),
  closeRequested: (f: (p: { ids: string[]; remembered: boolean }) => void) => listen<{ ids: string[]; remembered: boolean }>("app://close-requested", (e) => f(e.payload)),
  quitRequested: (f: (ids: string[]) => void) => listen<string[]>("app://quit-requested", (e) => f(e.payload)),
  trayStart: (f: (id: string) => void) => listen<string>("app://tray-start", (e) => f(e.payload)),
  safetyBackup: (f: (p: SafetyBackup) => void) => listen<SafetyBackup>("server://safety-backup", (e) => f(e.payload)),
  /** The installer or uninstaller asked CubeDock to close, but a server couldn't be saved and stopped. */
  quitSafelyFailed: (f: (summary: string) => void) => listen<string>("app://quit-safely-failed", (e) => f(e.payload)),
};

/** Result of saving and stopping every server before an app update. */
export interface StopResult { id: string; name: string; saved: boolean; stopped: boolean; problem: string | null }
export interface StopReport { ok: boolean; servers: StopResult[] }
export const appUpdateApi = {
  stopForUpdate: () => invoke<StopReport>("app_stop_for_update"),
  aborted: () => invoke<void>("app_update_aborted"),
};

/** Progress of the automatic backup made before a settings or mod change. */
export type SafetyBackup = { id: string; step: string; done: number; total: number; finished: boolean };

/** Reserve rules from the approved design (6 GB for Windows, 4 GB for playing here),
 *  scaled down on PCs with little memory so a server can still get some. */
export function reserves(totalGb: number) {
  const windowsGb = totalGb >= 16 ? 6 : Math.max(2, Math.round(totalGb * 0.3));
  const gameGb = totalGb >= 16 ? 4 : Math.max(1, Math.round(totalGb * 0.2));
  return { windowsGb, gameGb };
}

export const fmtBytes = (b: number) => b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`;

export function uptime(startedAt: number | null, now = Date.now()) {
  if (!startedAt) return undefined;
  const m = Math.max(0, Math.floor((now / 1000 - startedAt) / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

// ---------- Phase 2 ----------------------------------------------------------------------
export interface PropEntry { key: string; value: string; label: string; help: string; group: string; control: "toggle" | "number" | "select" | "text" | "secret"; options: string[]; min: number | null; max: number | null; default: string | null; restart: boolean; known: boolean }
export interface ConfigFileRef { path: string; format: "properties" | "yaml" | "toml" | "json" | "other" }
export interface Scalar { path: string; line: number; kind: "bool" | "int" | "float"; value: string; comment: string | null }
export interface FileNode { name: string; kind: "dir" | "file"; size: number | null; modified: number | null; protected: boolean; link: boolean }
export interface TextFile { text: string | null; binary: boolean; tooBig: boolean; size: number }
export interface PlayerRow { name: string; uuid: string | null; whitelisted: boolean; op: boolean; banned: boolean; banReason: string | null; online: boolean; platform: "Java" | "Bedrock" }
export type PlayerAction = "whitelistAdd" | "whitelistRemove" | "op" | "deop" | "ban" | "unban" | "kick";
export interface BackupItem { id: string; file: string; created: number; reason: string; note: string | null; size: number }
export interface BackupSettings { scheduled: boolean; everyHours: number; keep: number; beforeUpdate: boolean; beforeMods: boolean; beforeConfig: boolean; lastScheduled: number | null; keepAuto: number; autoCleanupOk: boolean }
export interface TickInfo { supported: boolean; mspt: number | null; tps: number | null; history: number[] }
export interface ImportReport { source: string; software: string; supported: boolean; version: string | null; worlds: [string, number][]; plugins: number; mods: number; eulaAccepted: boolean; port: number | null; newPort: number | null; size: number; name: string; problems: string[] }

export const api2 = {
  propsGet: (id: string) => invoke<{ entries: PropEntry[]; running: boolean }>("props_get", { id }),
  propsSave: (id: string, changes: { key: string; value: string }[]) => invoke<boolean>("props_save", { id, changes }),
  configFiles: (id: string) => invoke<ConfigFileRef[]>("config_files", { id }),
  configRead: (id: string, path: string) => invoke<{ text: string; format: ConfigFileRef["format"]; scalars: Scalar[] }>("config_read", { id, path }),
  configSetValues: (id: string, path: string, values: [number, string][]) => invoke<void>("config_set_values", { id, path, values }),
  configSaveRaw: (id: string, path: string, text: string) => invoke<void>("config_save_raw", { id, path, text }),
  filesList: (id: string, path: string) => invoke<FileNode[]>("files_list", { id, path }),
  fileRead: (id: string, path: string) => invoke<TextFile>("file_read", { id, path }),
  fileWrite: (id: string, path: string, text: string) => invoke<void>("file_write", { id, path, text }),
  fileDelete: (id: string, path: string) => invoke<void>("file_delete", { id, path }),
  players: (id: string) => invoke<{ rows: PlayerRow[]; whitelistOn: boolean; onlineMode: boolean; running: boolean }>("players_list", { id }),
  playerAction: (id: string, name: string, action: PlayerAction) => invoke<string>("player_action", { id, name, action }),
  whitelistSet: (id: string, on: boolean) => invoke<void>("whitelist_set", { id, on }),
  backups: (id: string) => invoke<{ folder: string; backups: BackupItem[]; settings: BackupSettings; usedBytes: number; pendingCleanup: BackupItem[]; estimateBytes: number; freeBytes: number | null }>("backups_list", { id }),
  backupsCleanup: (id: string, ids: string[]) => invoke<number>("backups_cleanup", { id, ids }),
  backupSettings: (id: string, settings: BackupSettings) => invoke<void>("backups_settings", { id, settings }),
  backupNow: (id: string, note?: string) => invoke<string>("backup_now", { id, note: note ?? null }),
  backupRestore: (id: string, backupId: string) => invoke<string>("backup_restore", { id, backupId }),
  backupRolesExportOnly: (id: string, backupId: string) => invoke<boolean>("backup_roles_export_only", { id, backupId }),
  backupDelete: (id: string, backupId: string) => invoke<void>("backup_delete", { id, backupId }),
  tick: (id: string) => invoke<TickInfo>("server_tick", { id }),
  memoryBudget: () => invoke<{ totalMb: number; availableMb: number; serversMb: number }>("memory_budget"),
  importInspect: (path: string) => invoke<ImportReport>("import_inspect", { path }),
  importStart: (req: { source: string; name: string; iconId: string; iconPng: number[]; eulaAccepted: boolean }) => invoke<string>("import_start", { req }),
  setMemory: (id: string, ramMb: number) => invoke<void>("set_memory", { id, ramMb }),
};

/** Start a backend job and resolve when it finishes. `onProgress` gets every update. */
export async function runJob(start: () => Promise<string>, onProgress?: (p: JobProgress) => void, onJobId?: (id: string) => void): Promise<string | null> {
  let jobId: string | null = null;
  const early: (JobProgress | JobDone)[] = [];
  let finish: ((d: JobDone) => void) | null = null;
  const u1 = await on.jobProgress((p) => { if (jobId === null) early.push(p); else if (p.jobId === jobId) onProgress?.(p); });
  const u2 = await on.jobDone((d) => { if (jobId === null) early.push(d); else if (d.jobId === jobId) finish?.(d); });
  try {
    const done = new Promise<JobDone>((res) => { finish = res; });
    jobId = await start();
    onJobId?.(jobId);
    for (const e of early) {
      if (e.jobId !== jobId) continue;
      if ("ok" in e) finish!(e); else onProgress?.(e);
    }
    const d = await done;
    if (!d.ok) throw d.error ?? { kind: "other", message: "The task failed." };
    return d.serverId;
  } finally { u1(); u2(); }
}

export const fmtDate = (unix: number) => {
  const d = new Date(unix * 1000), now = new Date();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Today ${time}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday ${time}`;
  return `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`;
};

// ---------- Phase 3 ----------------------------------------------------------------------
export interface TemplateCheckRow { name: string; slug: string | null; optional: boolean; status: "ok" | "none" | "wrong-software" | "error"; version: string | null; detail: string; friendsNeed: boolean; deps: string[] }
export interface ModHit { projectId: string; slug: string; title: string; author: string; description: string; downloads: number; iconUrl: string | null; clientSide: string; serverSide: string; loaders: string[] }
export interface ModInstalled { fileName: string; title: string; enabled: boolean; projectId: string | null; versionNumber: string | null; clientSide: string; neededBy: string | null; size: number; missing: string[] }
export interface ModPick { projectId: string; versionId: string; versionNumber: string; versionType: string; title: string; fileName: string; size: number; clientSide: string; neededBy: string | null }
export interface ModUpdate { fileName: string; title: string; current: string; latest: string }

export const api3 = {
  templateCheck: (template: string, software: string, version: string) => invoke<TemplateCheckRow[]>("template_check", { template, software, version }),
  modsList: (id: string) => invoke<{ folder: string | null; modLoader: boolean; loaders: string[]; items: ModInstalled[]; running: boolean }>("mods_list", { id }),
  modsSearch: (id: string, query: string, offset = 0) => invoke<ModHit[]>("mods_search", { id, query, offset }),
  motdInfo: (id: string) => invoke<{ legacy: string; plugins: boolean; mini: { fileName: string; enabled: boolean; config: string | null; lines: [string, string] | null; problem: string | null; count: number } | null }>("motd_info", { id }),
  motdSetMini: (id: string, line1: string, line2: string) => invoke<boolean>("motd_set_mini", { id, line1, line2 }),
  modIcon: (id: string, iconUrl: string | null, projectId: string | null, fileName: string | null) => invoke<string | null>("mod_icon", { id, iconUrl, projectId, fileName }),
  modsPlan: (id: string, project: string) => invoke<{ items: ModPick[]; friendsNeed: string[] }>("mods_plan", { id, project }),
  modsInstall: (id: string, project: string) => invoke<string>("mods_install", { id, project }),
  modsSetEnabled: (id: string, file: string, on: boolean) => invoke<void>("mods_set_enabled", { id, file, on }),
  modsRemove: (id: string, file: string) => invoke<void>("mods_remove", { id, file }),
  modsUpdates: (id: string) => invoke<ModUpdate[]>("mods_updates", { id }),
  modsUpdate: (id: string, file: string | null) => invoke<string>("mods_update", { id, file }),
  modsAddLocal: (id: string, path: string) => invoke<string>("mods_add_local", { id, path }),
};
