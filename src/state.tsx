import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { sampleServers } from "./data/servers";
import type { Server, ServerStatus } from "./data/types";
import { api, api2, DEMO, errText, on, uptime, type Leftover, type MemoryInfo, type ServerDto, type Settings } from "./api";
import { poll } from "./poll";

export type View =
  | { name: "home" }
  | { name: "wizard" }
  | { name: "import" }
  | { name: "server"; id: string; tab: ServerTab }
  | { name: "fix"; id?: string }
  | { name: "settings" };

export type ServerTab = "overview" | "connect" | "bedrock" | "mods" | "players" | "config" | "files" | "worlds" | "map" | "backups" | "performance";

/** Tabs that work for real in this version. The rest are hidden outside the browser demo. */
export const LIVE_TABS: ServerTab[] = ["overview", "connect", "mods", "players", "config", "files", "worlds", "map", "backups"];

export interface DemoFlags {
  firstLaunch: boolean;
  cgnat: boolean;
  loading: boolean;
  modsError: boolean;
  installFail: boolean;
  bedrockCase: "auto" | "unsupported" | "needs-extra" | "failed";
  domainState: "not set up" | "waiting for DNS" | "working" | "wrong target" | "wrong port";
  overload: boolean;
}
const noDemo: DemoFlags = { firstLaunch: false, cgnat: false, loading: false, modsError: false, installFail: false, bedrockCase: "auto", domainState: "not set up", overload: false };

interface Ctx {
  view: View; go: (v: View) => void;
  servers: Server[]; setServers: (f: (s: Server[]) => Server[]) => void;
  setStatus: (id: string, s: ServerStatus) => void;
  refresh: () => Promise<void>;
  loaded: boolean;
  theme: "dark" | "light"; setTheme: (t: "dark" | "light") => void;
  motion: "system" | "reduce"; setMotion: (m: "system" | "reduce") => void;
  gameReserve: boolean; setGameReserve: (b: boolean) => void;
  settings: Settings | null; saveSettings: (p: Partial<Settings>) => Promise<void>;
  mem: MemoryInfo;
  leftovers: Leftover[]; setLeftovers: (l: Leftover[]) => void;
  demo: DemoFlags; setDemo: (p: Partial<DemoFlags>) => void;
  toast: (msg: string, tone?: "ok" | "bad" | "info", undo?: () => void) => void;
  toasts: { id: number; msg: string; tone: string; undo?: () => void }[];
  dismissToast: (id: number) => void;
  draft: WizardDraft | null; setDraft: (d: WizardDraft | null) => void;
  lastCheck: { when: string; server: string; problems: number } | null; setLastCheck: (c: { when: string; server: string; problems: number }) => void;
  confirm: (o: ConfirmOpts) => void; confirmState: ConfirmOpts | null; closeConfirm: () => void;
}

export interface WizardDraft { step: number; name: string; tpl: string; icon: string }

export interface ConfirmOpts { title: string; body: ReactNode; action: string; danger?: boolean; onConfirm: () => void }

const C = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(C);

/** Real server DTO → the shape the approved screens already render. */
export function fromDto(d: ServerDto): Server {
  return {
    id: d.id, name: d.name, iconId: d.iconId, iconData: d.iconData, status: d.status, software: d.software as Server["software"],
    version: d.version, playersOnline: d.playersOnline, players: d.players, playersMax: d.playersMax,
    ramGb: Math.round((d.ramMb / 1024) * 10) / 10, ramMb: d.ramMb, javaPort: d.javaPort, bedrock: "off", motd: d.motd,
    uptime: uptime(d.startedAt), startedAt: d.startedAt, javaVersion: d.javaVersion, folder: d.folder,
    crash: d.crash, stopOverdue: d.stopOverdue, build: d.build, userStarted: d.userStarted,
  };
}

let tid = 0;
export function AppProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<View>({ name: "home" });
  const [servers, setServersState] = useState<Server[]>(DEMO ? sampleServers : []);
  const [loaded, setLoaded] = useState(DEMO);
  const [theme, setThemeState] = useState<"dark" | "light">("dark");
  const [motion, setMotionState] = useState<"system" | "reduce">("system");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [gameReserve, setGameReserveState] = useState(true);
  const [mem, setMem] = useState<MemoryInfo>(DEMO ? { totalMb: 32 * 1024, availableMb: 20 * 1024 } : { totalMb: 0, availableMb: 0 });
  const [leftovers, setLeftovers] = useState<Leftover[]>([]);
  const [demo, setDemoState] = useState<DemoFlags>(DEMO ? { ...noDemo, domainState: "waiting for DNS" } : noDemo);
  const [toasts, setToasts] = useState<{ id: number; msg: string; tone: string; undo?: () => void }[]>([]);
  const [confirmState, setConfirm] = useState<ConfirmOpts | null>(null);
  const [draft, setDraftState] = useState<WizardDraft | null>(null);
  const [lastCheck, setLastCheck] = useState<{ when: string; server: string; problems: number } | null>(DEMO ? { when: "Today 13:58", server: "Create Mod Pack", problems: 3 } : null);
  const settingsRef = useRef<Settings | null>(null);
  settingsRef.current = settings;

  const toast = useCallback((msg: string, tone: "ok" | "bad" | "info" = "ok", undo?: () => void) => {
    if (!msg) return; // a cancelled action (Silent error) has nothing to say
    const id = ++tid; setToasts((x) => [...x, { id, msg, tone, undo }]);
    setTimeout(() => setToasts((x) => x.filter((t) => t.id !== id)), undo ? 8000 : tone === "bad" ? 9000 : 5000);
  }, []);
  const dismissToast = (id: number) => setToasts((x) => x.filter((t) => t.id !== id));

  const applyTheme = (t: "dark" | "light") => { document.documentElement.dataset.theme = t; setThemeState(t); };
  const applyMotion = (m: "system" | "reduce") => { document.documentElement.dataset.motion = m; setMotionState(m); };

  const saveSettings = useCallback(async (p: Partial<Settings>) => {
    const cur = settingsRef.current;
    if (DEMO || !cur) return;
    try { setSettings(await api.setSettings({ ...cur, ...p })); } catch (e) { toast(errText(e), "bad"); throw e; }
  }, [toast]);
  const setTheme = (t: "dark" | "light") => { applyTheme(t); void saveSettings({ theme: t }).catch((e) => toast(`Theme not saved: ${errText(e)}`, "bad")); };
  const setMotion = (m: "system" | "reduce") => { applyMotion(m); void saveSettings({ motion: m }).catch((e) => toast(`Motion setting not saved: ${errText(e)}`, "bad")); };
  const setGameReserve = (b: boolean) => { setGameReserveState(b); void saveSettings({ gameReserve: b }).catch((e) => toast(`Setting not saved: ${errText(e)}`, "bad")); };
  const setDraft = (d: WizardDraft | null) => { setDraftState(d); if (!DEMO) api.setDraft(d).catch((e) => toast(errText(e), "bad")); };

  const refresh = useCallback(async () => {
    if (DEMO) return;
    try { setServersState((await api.listServers()).map(fromDto)); setLoaded(true); } catch (e) { toast(errText(e), "bad"); }
  }, [toast]);

  // Initial load and live updates from the backend.
  useEffect(() => {
    if (DEMO) return;
    let alive = true;
    const un: Promise<() => void>[] = [];
    (async () => {
      try {
        const s = await api.getSettings();
        if (!alive) return;
        setSettings(s); applyTheme(s.theme); applyMotion(s.motion); setGameReserveState(s.gameReserve);
        setDraftState(await api.getDraft());
        setMem(await api.memory());
        setLeftovers(await api.leftovers());
      } catch (e) { toast(errText(e), "bad"); }
      await refresh();
    })();
    un.push(on.status((snap) => {
      setServersState((all) => all.map((x) => x.id !== snap.id ? x : {
        ...x, status: snap.status, players: snap.players, playersOnline: snap.players.length, startedAt: snap.startedAt,
        uptime: uptime(snap.startedAt), crash: snap.crash, stopOverdue: snap.stopOverdue,
      }));
    }));
    const memTick = () => api2.memoryBudget().then((n) => setMem((p) => (p && JSON.stringify(p) === JSON.stringify(n) ? p : n))).catch(() => {});
    memTick();
    // Uptime text changes about once a minute: keep the same array (no re-render) when nothing changed.
    const stopMem = poll(() => { memTick(); setServersState((all) => {
      let changed = false;
      const next = all.map((x) => { const u = uptime(x.startedAt ?? null); if (u === x.uptime) return x; changed = true; return { ...x, uptime: u }; });
      return changed ? next : all;
    }); }, 5000);
    return () => { alive = false; stopMem(); un.forEach((p) => p.then((f) => f())); };
  }, [refresh, toast]);

  const setServers = (f: (s: Server[]) => Server[]) => setServersState(f);
  const setStatus = (id: string, s: ServerStatus) => setServersState((all) => all.map((x) => (x.id === id ? { ...x, status: s, playersOnline: s === "running" ? x.playersOnline : 0 } : x)));
  const go = (v: View) => {
    setView(v);
    document.querySelector(".scroll")?.scrollTo(0, 0);
    // After render: focus the page’s h1 so keyboard and screen-reader users land on the new content.
    setTimeout(() => {
      const h = document.querySelector<HTMLElement>("#main h1");
      if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); document.title = `${h.textContent} · CubeDock${DEMO ? " (mockup)" : ""}`; }
    }, 0);
  };

  return (
    <C.Provider value={{ view, go, servers, setServers, setStatus, refresh, loaded, theme, setTheme, motion, setMotion, gameReserve, setGameReserve, settings, saveSettings, mem, leftovers, setLeftovers, demo, setDemo: (p) => setDemoState((d) => ({ ...d, ...p })), toast, toasts, dismissToast, draft, setDraft, lastCheck, setLastCheck, confirm: setConfirm, confirmState, closeConfirm: () => setConfirm(null) }}>
      {children}
    </C.Provider>
  );
}
