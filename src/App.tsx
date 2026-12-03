import { useRef, useState } from "react";
import { loadHome, orderServers } from "./layout";
import { useStartStop } from "./screens/Home";
import { ContextMenuHost, openMenu } from "./components/ContextMenu";
import { serverMenu, useServerActions } from "./components/serverActions";
import { FolderInput, Home as HomeIcon, Minus, Plus, Settings as Cog, Square, Wrench, X } from "lucide-react";
import { useApp } from "./state";
import { pc, statusInfo } from "./data/servers";
import { api, DEMO, errText, on, reserves } from "./api";
import { ServerIcon } from "./icons/serverIcons";
import { ConfirmHost, Modal, Toasts } from "./components/ui";
import { EulaGate } from "./components/EulaGate";
import { JavaGate } from "./components/JavaGate";
import { Home } from "./screens/Home";
import { CommandPalette } from "./components/widgets";
import { useStartupUpdateCheck } from "./components/AppUpdate";
import { useEffect } from "react";
import { lazy, Suspense } from "react";
import { ServerScreen } from "./screens/Server";
// Screens opened less often load on first use, so the first screen starts faster.
const Wizard = lazy(() => import("./screens/Wizard").then((m) => ({ default: m.Wizard })));
const ImportServer = lazy(() => import("./screens/Wizard").then((m) => ({ default: m.ImportServer })));
const Troubleshooter = lazy(() => import("./screens/Troubleshooter").then((m) => ({ default: m.Troubleshooter })));
const Settings = lazy(() => import("./screens/Settings").then((m) => ({ default: m.Settings })));
const ImportLive = lazy(() => import("./screens/ImportLive").then((m) => ({ default: m.ImportLive })));

const toneColor: Record<string, string> = { running: "var(--ok)", crashed: "var(--bad)", update: "var(--warn)", stopped: "var(--idle)", installing: "var(--info)", starting: "var(--info)", stopping: "var(--info)", restarting: "var(--info)" };
export const serverColors = ["var(--accent)", "color-mix(in srgb, var(--accent) 55%, var(--bg))", "color-mix(in srgb, var(--text) 60%, var(--bg))", "color-mix(in srgb, var(--accent) 30%, var(--bg))", "color-mix(in srgb, var(--text) 35%, var(--bg))", "color-mix(in srgb, var(--text) 20%, var(--bg))"];

/** Memory figures for the budget: real PC memory, or the sample PC in demo mode. */
export function usePc() {
  const { mem } = useApp();
  if (DEMO) return { totalGb: pc.totalRamGb, windowsGb: pc.windowsReserveGb, gameGb: pc.gameReserveGb };
  const totalGb = Math.round(mem.totalMb / 1024);
  // Real use by Windows and other programs: everything in use that isn't one of our servers.
  const otherGb = mem.totalMb ? Math.round(Math.max(0, mem.totalMb - mem.availableMb - (mem.serversMb ?? 0)) / 1024 * 10) / 10 : reserves(totalGb).windowsGb;
  return { totalGb, windowsGb: otherGb, gameGb: reserves(totalGb).gameGb };
}

export function Budget() {
  const { servers, gameReserve, demo } = useApp();
  const P = usePc();
  const active = demo.firstLaunch ? [] : servers.filter((s) => ["running", "starting", "restarting", "installing"].includes(s.status));
  const used = Math.round((active.reduce((a, s) => a + s.ramGb, 0) + (demo.overload ? 14 : 0)) * 10) / 10;
  const reserve = P.windowsGb + (gameReserve ? P.gameGb : 0);
  const free = Math.round(Math.max(0, P.totalGb - used - reserve) * 10) / 10;
  const pct = (g: number) => `${(g / Math.max(1, P.totalGb)) * 100}%`;
  return (
    <section className="budget" aria-label="Memory budget">
      <div className="spread"><p className="eyebrow">Memory (RAM)</p><span className="small num faint">{P.totalGb ? `${P.totalGb} GB` : "Not available"}</span></div>
      <div className="budget-bar" role="img" aria-label={`${used} GB used by servers, ${reserve} GB reserved, ${free} GB free`}>
        {active.map((s) => <span key={s.id} style={{ width: pct(s.ramGb), background: serverColors[servers.indexOf(s) % 6] }} title={`${s.name}: ${s.ramGb} GB`} />)}
        {demo.overload && <span style={{ width: pct(14), background: "var(--bad)" }} title="Demo overload" />}
        <span style={{ width: pct(P.windowsGb), background: "var(--line-strong)" }} title="Windows" />
        {gameReserve && <span style={{ width: pct(P.gameGb), background: "repeating-linear-gradient(45deg, var(--line-strong) 0 3px, transparent 3px 6px)" }} title="Minecraft on this PC" />}
      </div>
      <div className="budget-legend">
        {active.map((s) => <div key={s.id}><i style={{ background: serverColors[servers.indexOf(s) % 6] }} />{s.name}<b>{s.ramGb} GB</b></div>)}
        {demo.overload && <div><i style={{ background: "var(--bad)" }} />Other programs<b>14 GB</b></div>}
        <div><i style={{ background: "var(--line-strong)" }} />Windows &amp; apps<b>{P.windowsGb} GB</b></div>
        {gameReserve && <div><i style={{ background: "repeating-linear-gradient(45deg, var(--line-strong) 0 2px, transparent 2px 4px)" }} />Playing on this PC<b>{P.gameGb} GB</b></div>}
        <div style={{ color: free < 2 ? "var(--bad)" : undefined }}><i style={{ border: "1px solid var(--line-strong)" }} />{free < 2 ? "▲ Almost full" : "Free"}<b>{free} GB</b></div>
      </div>
    </section>
  );
}

function Rail() {
  const { servers, view, go, demo } = useApp();
  const acts = useServerActions();
  // Same order as Home (pinned first); updated when the Home layout is saved.
  const [pref, setPref] = useState(() => loadHome([]));
  useEffect(() => { const f = () => setPref(loadHome([])); window.addEventListener("si-order", f); return () => window.removeEventListener("si-order", f); }, []);
  const list = demo.firstLaunch ? [] : orderServers(servers, pref.order, pref.pins);
  const cur = (v: string) => view.name === v;
  return (
    <nav className="rail" aria-label="Servers and app">
      <div className="rail-head"><p className="eyebrow">Servers</p><button className="btn sm" title="New server" onClick={() => go({ name: "wizard" })}><Plus size={13} /><span className="lbl">New</span></button></div>
      <div className="rail-list">
        {list.length === 0 && <p className="small faint" style={{ padding: "6px 8px" }}>No servers yet.</p>}
        {list.map((s) => (
          <button key={s.id} className="slot" title={s.name} aria-label={`${s.name}, ${statusInfo[s.status].label}`} onContextMenu={DEMO ? undefined : (e) => openMenu(e, serverMenu(s, acts))} aria-current={view.name === "server" && view.id === s.id} onClick={() => go({ name: "server", id: s.id, tab: "overview" })}>
            <ServerIcon id={s.iconId} custom={s.iconData ?? undefined} size={28} />
            <span style={{ minWidth: 0 }}>
              <div className="nm">{s.name}</div>
              <div className="sub mono">{s.status === "running" ? <span className="tone-ok">{s.playersOnline} playing</span> : <>{s.software} {s.version}</>} · :{s.javaPort}</div>
            </span>
            <span className="railglyph" style={{ color: toneColor[s.status] }} title={statusInfo[s.status].label} aria-hidden>{statusInfo[s.status].glyph}</span>
            <span className="sr-only">, {statusInfo[s.status].label}</span>
          </button>
        ))}
      </div>
      <div className="rail-nav">
        <button className="navbtn" title="All servers" aria-current={cur("home")} onClick={() => go({ name: "home" })}><HomeIcon size={15} /><span className="lbl">All servers</span></button>
        {DEMO && <button className="navbtn" title="Fix a problem" aria-current={cur("fix")} onClick={() => go({ name: "fix" })}><Wrench size={15} /><span className="lbl">Fix a problem</span></button>}
        <button className="navbtn" title="Import a server" aria-current={cur("import")} onClick={() => go({ name: "import" })}><FolderInput size={15} /><span className="lbl">Import a server</span></button>
        <button className="navbtn" title="Settings" aria-current={cur("settings")} onClick={() => go({ name: "settings" })}><Cog size={15} /><span className="lbl">Settings</span></button>
      </div>
      <Budget />
    </nav>
  );
}

function DemoSwitcher() {
  const { demo, setDemo, theme, setTheme, go, servers, setStatus } = useApp();
  const [open, setOpen] = useState(false);
  const B = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: string }) => <button aria-pressed={on} onClick={onClick}>{children}</button>;
  return (
    <div className="demo">
      {open && (
        <div className="demo-panel" id="demo-panel" role="region" aria-label="Demo states (mockup only)" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
          <strong>Demo states</strong>
          <span className="faint">Mockup only — not part of the app.</span>
          <h5>Theme</h5>
          <div className="opts"><B on={theme === "dark"} onClick={() => setTheme("dark")}>dark</B><B on={theme === "light"} onClick={() => setTheme("light")}>light</B></div>
          <h5>App</h5>
          <div className="opts">
            <B on={demo.firstLaunch} onClick={() => { setDemo({ firstLaunch: !demo.firstLaunch }); go({ name: "home" }); }}>first launch</B>
            <B on={demo.loading} onClick={() => setDemo({ loading: !demo.loading })}>loading</B>
            <B on={demo.overload} onClick={() => setDemo({ overload: !demo.overload })}>RAM overload</B>
          </div>
          <h5>Network</h5>
          <div className="opts"><B on={demo.cgnat} onClick={() => setDemo({ cgnat: !demo.cgnat })}>CGNAT</B></div>
          <h5>Domain state</h5>
          <div className="opts">{(["not set up", "waiting for DNS", "working", "wrong target", "wrong port"] as const).map((d) => <B key={d} on={demo.domainState === d} onClick={() => setDemo({ domainState: d })}>{d}</B>)}</div>
          <h5>Bedrock case</h5>
          <div className="opts">{(["auto", "unsupported", "needs-extra", "failed"] as const).map((d) => <B key={d} on={demo.bedrockCase === d} onClick={() => setDemo({ bedrockCase: d })}>{d}</B>)}</div>
          <h5>Errors</h5>
          <div className="opts">
            <B on={demo.modsError} onClick={() => setDemo({ modsError: !demo.modsError })}>Modrinth offline</B>
            <B on={demo.installFail} onClick={() => setDemo({ installFail: !demo.installFail })}>install fails</B>
          </div>
          <h5>Server status ({servers[1]?.name})</h5>
          <div className="opts">{(["stopped", "starting", "running", "stopping", "restarting", "crashed", "update", "installing"] as const).map((s) => <B key={s} on={servers[1]?.status === s} onClick={() => setStatus(servers[1].id, s)}>{s}</B>)}</div>
        </div>
      )}
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="demo-panel">⚙ Demo states</button>
    </div>
  );
}

export default function App() {
  const { view } = useApp();
  useEffect(() => {
    const stop = (e: DragEvent) => { if (!(e.target as HTMLElement)?.closest?.(".dropzone")) e.preventDefault(); };
    const fs = (e: KeyboardEvent) => { if (e.key === "F11" && !DEMO) { e.preventDefault(); api.window("toggleFullscreen"); } };
    window.addEventListener("dragover", stop); window.addEventListener("drop", stop); window.addEventListener("keydown", fs);
    return () => { window.removeEventListener("dragover", stop); window.removeEventListener("drop", stop); window.removeEventListener("keydown", fs); };
  }, []);
  return (
    <>
    <div className="app">
      <a className="skip" href="#main">Skip to main content</a>
      <header className="titlebar" data-tauri-drag-region>
        <span className="brand" data-tauri-drag-region><ServerIcon id="cube" size={16} />CubeDock<span className="brand-sub" data-tauri-drag-region>Host and manage Minecraft servers on your PC</span></span>
        <button className="palette-trigger" onClick={() => window.dispatchEvent(new Event("open-palette"))} aria-label="Open command palette (Ctrl+K)">Search or jump to… <kbd>Ctrl K</kbd></button>
        {DEMO && <span className="mock-tag" title="This is a clickable mockup. Nothing here runs real servers.">MOCKUP · sample data</span>}
        {DEMO ? <div className="winctl" aria-hidden><span><Minus size={13} /></span><span><Square size={11} /></span><span><X size={13} /></span></div>
          : <div className="winctl"><button aria-label="Minimize" onClick={() => api.window("minimize")}><Minus size={13} /></button><button aria-label="Maximize or restore" onClick={() => api.window("toggleMaximize")}><Square size={11} /></button><button aria-label="Close" onClick={() => api.window("close")}><X size={13} /></button></div>}
      </header>
      <div className="body">
        <Rail />
        <main className="main" id="main" tabIndex={-1} aria-label="Workspace">
          <div className="view" key={view.name + ("id" in view ? view.id ?? "" : "")}>
          <Suspense fallback={null}>
          {view.name === "home" && <Home />}
          {view.name === "wizard" && <Wizard />}
          {view.name === "import" && (DEMO ? <ImportServer /> : <ImportLive />)}
          {view.name === "server" && <ServerScreen id={view.id} tab={view.tab} />}
          {view.name === "fix" && (DEMO ? <Troubleshooter initialId={view.id} /> : <Home />)}
          {view.name === "settings" && <Settings />}
          </Suspense>
          </div>
        </main>
      </div>
      {import.meta.env.DEV && DEMO && <DemoSwitcher />}
    </div>
    {!DEMO && <CloseGuard />}
    {!DEMO && <AppUpdateWatch />}
    <ConfirmHost />
    {!DEMO && <EulaGate />}
    {!DEMO && <JavaGate />}
    <ContextMenuHost />
    <CommandPalette />
    <Toasts />
    </>
  );
}

/** Shown when the window is closed while servers run. Servers are stopped safely first. */
/** App updates on startup, and the message when the installer couldn't close CubeDock safely. */
function AppUpdateWatch() {
  const { toast } = useApp();
  const [dev, setDev] = useState<boolean | undefined>(undefined);
  useEffect(() => { if (!DEMO) api.appInfo().then((i) => setDev(i.dev)).catch(() => {}); }, []);
  // Damaged settings were reset at start: say so once, and where the old file is.
  useEffect(() => { if (!DEMO) api.settingsRecoveryNote().then((n) => { if (n) toast(n, "bad"); }).catch(() => {}); }, [toast]);
  useStartupUpdateCheck(dev);
  useEffect(() => {
    if (DEMO) return;
    const u = on.quitSafelyFailed((s) => toast(`CubeDock was asked to close for an install or uninstall, but stayed open. ${s}`, "bad"));
    return () => { u.then((f) => f()); };
  }, [toast]);
  return null;
}

function CloseGuard() {
  const { servers, saveSettings, toast } = useApp();
  const { start } = useStartStop();
  const [ids, setIds] = useState<string[] | null>(null);
  const [fromTray, setFromTray] = useState(false);
  const [phase, setPhase] = useState<"ask" | "stopping" | "slow">("ask");
  const [err, setErr] = useState("");
  const [remember, setRemember] = useState(false);
  const quit = async (force: boolean) => {
    setPhase("stopping"); setErr("");
    try { const ok = await api.quit(force); if (!ok) setPhase("slow"); } catch (e) { setErr(errText(e)); setPhase("slow"); }
  };
  const quitRef = useRef(quit); quitRef.current = quit;
  const serversRef = useRef(servers); serversRef.current = servers;
  useEffect(() => {
    const u1 = on.closeRequested((x) => { setIds(x.ids); setFromTray(false); setRemember(false); setErr(""); if (x.remembered) void quitRef.current(false); else setPhase("ask"); });
    const u2 = on.quitRequested((x) => { setIds(x); setFromTray(true); setRemember(false); setErr(""); setPhase("ask"); });
    const u3 = on.trayStart((id) => { const s = serversRef.current.find((x) => x.id === id); if (s) startRef.current(s); });
    return () => { [u1, u2, u3].forEach((u) => u.then((f) => f())); };
  }, []);
  const startRef = useRef(start); startRef.current = start;
  if (!ids) return null;
  const names = servers.filter((s) => ids.includes(s.id)).map((s) => s.name);
  const toTray = async () => { if (remember) await saveSettings({ closeAction: "tray" }).catch((e) => toast(`Your choice wasn’t remembered: ${errText(e)}`, "bad")); setIds(null); void api.window("hide"); };
  const stopQuit = async () => { if (remember) await saveSettings({ closeAction: "quit" }).catch((e) => toast(`Your choice wasn’t remembered: ${errText(e)}`, "bad")); void quit(false); };
  const title = phase === "ask" ? "Stop servers and quit?" : phase === "stopping" ? "Saving and stopping…" : "A server is taking a long time to stop";
  return (
    <Modal title={title} onClose={() => phase !== "stopping" && setIds(null)} footer={<>
        {phase !== "stopping" && <button className="btn" onClick={() => setIds(null)}>{phase === "ask" ? "Cancel" : "Keep waiting"}</button>}
        {phase === "ask" && !fromTray && <button className="btn" onClick={toTray}>Keep running in tray</button>}
        {phase === "ask" && <button className="btn primary" data-autofocus onClick={stopQuit}>Stop safely and quit</button>}
        {phase === "slow" && <button className="btn danger" onClick={() => quit(true)}>Force quit</button>}
      </>}>
      <div className="stack-12">
        {phase === "ask" && <><p>{names.join(", ") || "A server"} {names.length === 1 ? "is" : "are"} still running. Quitting stops {names.length === 1 ? "it" : "them"} first so the world is saved. Players will be disconnected.</p>
          {!fromTray && <p className="muted small">Or keep {names.length === 1 ? "it" : "them"} running with the window closed: CubeDock stays in the system tray (bottom-right, near the clock), where you can open it again or quit.</p>}
          {!fromTray && <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /><span>Remember my choice <span className="muted small">(change it in Settings)</span></span></label>}</>}
        {phase === "stopping" && <p className="muted">Each server is saving its world. This usually takes a few seconds.</p>}
        {phase === "slow" && <><p>The server hasn’t finished saving after 90 seconds.</p><p className="muted">Force quit ends it immediately. Anything changed since its last automatic save (usually up to 5 minutes) may be lost.</p></>}
        {err && <p className="small tone-bad" role="alert">▲ {err}</p>}
      </div>
    </Modal>
  );
}
