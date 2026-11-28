import { UpdatePanel } from "../components/UpdatePanel";
import { OptimisePanel } from "../components/OptimisePanel";
import { useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArrowRight, Ban, ChevronRight, Crown, Download, File, Folder, Lock, Play, Plus, RefreshCw, RotateCcw, Search, Square, Trash2,UserMinus, Wrench, AlertTriangle } from "lucide-react";
import { useApp, LIVE_TABS, type ServerTab } from "../state";
import { api, api2, DEMO, errText, fmtBytes, type Metrics, type TickInfo } from "../api";
import { backups as sampleBackups, configEntries, fileTree, mods as sampleMods, players as samplePlayers, sampleFile, unknownConfig } from "../data/content";
import { ServerIcon } from "../icons/serverIcons";
import { CustomiseBar, LayoutGrid, useLayoutEditor } from "../components/Customise";
import { copyOverview, loadOverview, saveOverview, type SectionDef, type Slot } from "../layout";
import { Address, Later, Modal, Note, Seg, Spark, Status, Toggle, Tone, Term } from "../components/ui";
import { BedrockTab, ConnectTab } from "./Connect";
import { LiveBackups, LiveConfig, LiveFiles, LivePlayers, LostEdits } from "./ServerLive";
import { LiveMods } from "./ModsLive";
import { WorldsLive } from "./WorldsLive";
import { MapLive } from "./MapLive";
import { DropZone, Stepper } from "../components/widgets";
import { Console, CrashReportModal } from "../components/Console";
import { AutoSleep } from "../components/AutoSleep";
import { useStartStop } from "./Home";
import { useServerActions } from "../components/serverActions";
import type { Backup, ConfigEntry, FileNode, ModItem, Player, Server } from "../data/types";

/** Tabs kept in the strip on narrow windows; the rest go in "More". */
const PRIMARY_TABS: ServerTab[] = ["overview", "players", "config", "worlds", "backups"];
/** True while the window is narrower than the given width. */
export function useNarrow(px: number) {
  const q = `(max-width: ${px - 1}px)`;
  const [n, setN] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q); const f = () => setN(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, [q]);
  return n;
}
const tabs: { id: ServerTab; label: string }[] = [
  { id: "overview", label: "Overview" }, { id: "connect", label: "Connect" }, { id: "bedrock", label: "Bedrock players" },
  { id: "mods", label: "Plugins & mods" }, { id: "players", label: "Players" }, { id: "config", label: "Server settings" },
  { id: "files", label: "Files" }, { id: "worlds", label: "Worlds" }, { id: "map", label: "Map" }, { id: "backups", label: "Backups" }, { id: "performance", label: "Performance" },
];

export function ServerScreen({ id, tab }: { id: string; tab: ServerTab }) {
  // Narrow windows: keep the current tab in view, and show fades where more tabs are hidden.
  const tabsRef = useRef<HTMLElement>(null);
  const moreRef = useRef<HTMLDetailsElement>(null);
  const narrow = useNarrow(900);
  useEffect(() => {
    const el = tabsRef.current; if (!el) return;
    el.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const mark = () => { el.dataset.more = `${el.scrollLeft > 2 ? "l" : ""}${el.scrollLeft + el.clientWidth < el.scrollWidth - 2 ? "r" : ""}`; };
    mark(); el.addEventListener("scroll", mark); window.addEventListener("resize", mark);
    return () => { el.removeEventListener("scroll", mark); window.removeEventListener("resize", mark); };
  }, [tab]);
  const { servers, go, setStatus, confirm, setServers, toast, refresh } = useApp();
  const s = servers.find((x) => x.id === id);
  const { start, stop } = useStartStop();
  const acts = useServerActions();
  if (!s) return <div className="empty"><h2>Server not found</h2><button className="btn" onClick={() => go({ name: "home" })}>Back to all servers</button></div>;
  const busy = ["starting", "stopping", "restarting", "installing"].includes(s.status);
  const forceStop = (sv: Server) => confirm({
    title: `Force stop ${sv.name}?`, danger: true, action: "Force stop",
    body: <div className="stack-12"><p>{sv.stopOverdue ? "The server hasn’t finished saving after 60 seconds." : "The server is still saving."} Force stop ends it immediately.</p><p className="muted">Anything changed since its last automatic save (usually up to 5 minutes) may be lost. Only do this if it seems stuck.</p></div>,
    onConfirm: () => api.forceStop(sv.id).catch((e) => toast(errText(e), "bad")),
  });

  return (
    <>
      <div className="server-head">
        <span className={`plate ${plateTone[s.status]}`} title={s.status}><ServerIcon id={s.iconId} custom={s.iconData ?? undefined} size={40} /></span>
        <div className="grow">
          <div className="row"><h1>{s.name}</h1><Status s={s.status} /></div>
          <div className="small faint">{s.software} {s.version} · {s.javaVersion} · {s.ramGb} GB · {s.status === "running" ? `${s.playersOnline}/${s.playersMax} players · up ${s.uptime}` : `max ${s.playersMax} players`}</div>
        </div>
        <Address value={`localhost:${s.javaPort}`} />
        {!DEMO && <button className="btn ghost icon" aria-label="Show folder in File Explorer" title="Show folder in File Explorer" onClick={() => api.openFolder(s.id).catch((e) => toast(errText(e), "bad"))}><Folder size={15} /></button>}
        {s.status === "running" ? <>
          <button className="btn" onClick={() => { if (DEMO) { setStatus(s.id, "restarting"); setTimeout(() => setStatus(s.id, "running"), 1800); } else api.restart(s.id).catch((e) => toast(errText(e), "bad")); }}><RefreshCw size={14} />Restart</button>
          <button className="btn" onClick={() => stop(s)}><Square size={14} />Stop</button>
        </> : s.status === "crashed" ? <>
          {DEMO && <button className="btn primary" onClick={() => go({ name: "fix", id: s.id })}><Wrench size={14} />Fix a problem</button>}
          <button className={DEMO ? "btn" : "btn primary"} onClick={() => start(s)}><Play size={14} />Start again</button>
        </> : s.stopOverdue || (!DEMO && s.status === "stopping") ? <>
          <button className="btn primary" disabled><Play size={14} />Stopping…</button>
          <button className={s.stopOverdue ? "btn danger" : "btn"} onClick={() => forceStop(s)}><Square size={14} />Force stop</button>
        </> : <button className="btn primary" disabled={busy} onClick={() => start(s)}><Play size={14} />{busy ? `${statusLabel[s.status]}…` : "Start"}</button>}
        <button className="btn ghost icon" aria-label="Delete server" title="Delete server" onClick={() => !DEMO ? acts.del(s) : confirm({
          title: `Delete ${s.name}?`, danger: true, action: "Delete server",
          body: DEMO ? <div className="stack-12"><p>This removes the server and its world from this PC. <b>It can’t be undone</b>, but we’ll keep the newest backup in the Recycle Bin.</p>
            <label className="check"><input type="checkbox" defaultChecked /><span>Also remove the Windows Firewall rule and router port mapping this app created (TCP {s.javaPort}{s.bedrockPort ? `, UDP ${s.bedrockPort}` : ""})</span></label></div>
            : <div className="stack-12"><p>The server’s whole folder, including its world, moves to the Windows Recycle Bin. You can restore it from there until the Recycle Bin is emptied.</p><p className="mono small faint">{s.folder}</p>{s.status !== "stopped" && s.status !== "crashed" && <p className="tone-bad small">▲ Stop the server first.</p>}</div>,
          onConfirm: () => {
            if (DEMO) { setServers((all) => all.filter((x) => x.id !== s.id)); toast(`${s.name} deleted`); go({ name: "home" }); return; }
            api.deleteServer(s.id, true, false).then(async () => { toast(`${s.name} moved to the Recycle Bin`); await refresh(); go({ name: "home" }); }).catch((e) => toast(errText(e), "bad"));
          },
        })}><Trash2 size={15} /></button>
      </div>
      <nav className="tabs" ref={tabsRef} aria-label={`${s.name} sections`}>
        {narrow ? <>
          {tabs.filter((t) => PRIMARY_TABS.includes(t.id) || t.id === tab).map((t) => <button key={t.id} className="tab" aria-current={tab === t.id ? "page" : undefined} onClick={() => go({ name: "server", id: s.id, tab: t.id })}>{t.label}</button>)}
          <details className="tabmore" ref={moreRef}><summary className="tab">More<span aria-hidden> ▾</span></summary>
            <div className="tabmore-menu" role="group" aria-label="More sections">{tabs.filter((t) => !PRIMARY_TABS.includes(t.id) && t.id !== tab).map((t) => <button key={t.id} className="ctxitem" onClick={() => { moreRef.current?.removeAttribute("open"); go({ name: "server", id: s.id, tab: t.id }); }}>{t.label}{!DEMO && !LIVE_TABS.includes(t.id) ? <span className="ctxhint">Later</span> : null}</button>)}</div>
          </details>
        </> : tabs.map((t, i) => [i === 3 || i === 5 ? <span key={"sep" + i} className="tabsep" aria-hidden /> : null, <button key={t.id} className="tab" aria-current={tab === t.id ? "page" : undefined} onClick={() => go({ name: "server", id: s.id, tab: t.id })} style={!DEMO && !LIVE_TABS.includes(t.id) ? { color: "var(--text-3)" } : undefined} title={!DEMO && !LIVE_TABS.includes(t.id) ? "Coming in a later version" : undefined}>{t.label}{DEMO && t.id === "mods" && s.id === "survival" && <span className="tag warn" style={{ height: 16 }}>1<span className="sr-only"> update available</span></span>}</button>])}
      </nav>
      <div className="scroll"><div className="page">
        {!DEMO && !LIVE_TABS.includes(tab) ? <Later what={tabs.find((t) => t.id === tab)!.label} phase={laterPhase[tab]} /> : <>
        {tab === "overview" && (DEMO ? <Overview s={s} /> : <LiveOverview s={s} />)}
        {tab === "connect" && (DEMO ? <ConnectTab s={s} /> : <LiveConnect s={s} />)}
        {tab === "bedrock" && (DEMO ? <BedrockTab s={s} /> : <Later what="Bedrock players" phase="Phase 4 (connections)"><p className="muted" style={{ maxWidth: 520 }}>Phones, consoles and Windows 10/11 Edition can’t join this server yet. Nothing is installed.</p></Later>)}
        {tab === "mods" && (DEMO ? <Mods s={s} /> : <LiveMods s={s} />)}
        {tab === "players" && (DEMO ? <Players /> : <LivePlayers s={s} />)}
        {tab === "config" && (DEMO ? <Config /> : <LiveConfig s={s} />)}
        {tab === "files" && (DEMO ? <Files /> : <LiveFiles s={s} />)}
        {tab === "worlds" && !DEMO && <WorldsLive s={s} />}
        {tab === "map" && (DEMO ? <Note tone="info" title="Map needs the desktop app">The map is drawn from real world files, so the browser preview has nothing to show.</Note> : s.software === "Velocity" ? <Note tone="info" title="No map on a proxy">Velocity passes players on to other servers and has no world of its own.</Note> : <MapLive s={s} />)}
        {tab === "backups" && (DEMO ? <Backups /> : <LiveBackups s={s} />)}
        {tab === "performance" && (DEMO ? <Performance s={s} /> : <Later what="Performance tuning" phase="Phase 3E (one-click optimisation)"><p className="muted" style={{ maxWidth: 520 }}>Live TPS, tick time, memory and CPU are on Overview. Nothing on this server has been changed for performance.</p></Later>)}
        </>}
      </div></div>
    </>
  );
}

const statusLabel: Record<string, string> = { starting: "Starting", stopping: "Stopping", restarting: "Restarting", installing: "Installing" };
const plateTone: Record<string, string> = { running: "ok", crashed: "bad", update: "warn", stopped: "", installing: "info", starting: "info", stopping: "info", restarting: "info" };
const tps = [20, 20, 19.9, 20, 19.4, 18.2, 19.8, 20, 20, 19.9, 20, 20, 19.7, 20, 20, 20, 19.9, 20];
const mspt = [22, 24, 21, 30, 48, 62, 34, 25, 22, 21, 23, 24, 28, 22, 21, 23, 22, 24];
const ram = [3.1, 3.3, 3.4, 3.6, 3.9, 4.2, 3.8, 3.9, 4.0, 4.1, 4.0, 4.2, 4.3, 4.1, 4.2, 4.3, 4.4, 4.2];
const cpu = [18, 20, 22, 30, 52, 61, 40, 28, 24, 22, 21, 25, 30, 24, 22, 23, 24, 22];

function Overview({ s }: { s: Server }) {
  const { go, toast } = useApp();
  const running = s.status === "running";
  const hasTps = s.software !== "Vanilla";

  return (
    <div className="stack-16">
      {s.id.startsWith("new-") && <div className="box spread"><div><b>{s.status === "running" ? "Your server is running. Next: invite friends." : "Your server is installed. Next: start it."}</b><div className="small muted">{s.status === "running" ? "The Connect tab gives you an address and a ready-made invite message." : "Starting takes about a minute the first time while the world is created."}</div></div>{s.status === "running" ? <button className="btn primary" onClick={() => go({ name: "server", id: s.id, tab: "connect" })}>Open Connect</button> : null}</div>}
      {s.status === "update" && <Note tone="warn" title="Update available: Paper 1.21.3 → 1.21.4"><div className="row wrap">We’ll back up first. 2 plugins have 1.21.4 builds; 0 are incompatible (sample check).<button className="btn sm primary" onClick={() => toast("Backup saved. Paper 1.21.4 installs on next restart (mockup)")}>Back up and update</button><button className="btn sm">Skip this version</button></div></Note>}
      {s.status === "crashed" && <Note tone="bad" title="Crashed at 13:52 while loading mods"><div className="row wrap"><span className="mono small">UnsupportedClassVersionError … class file version 65.0</span><button className="btn sm primary" onClick={() => go({ name: "fix", id: s.id })}>Explain this crash</button></div></Note>}
      <div className="health" aria-label="Health">
        <div className="hero">
          <p className="eyebrow"><Term tip="Ticks per second. 20 is perfect; below 18 players feel lag.">TPS</Term> · how smoothly the game runs</p>
          <div className="row" style={{ alignItems: "flex-end", gap: 14, marginTop: 10 }}>
            <span className="big">{running ? (hasTps ? "19.9" : "n/a") : "—"}</span>
            {running && hasTps && <Spark data={tps} max={20} color="var(--ok)" w={140} h={36} />}
          </div>
          <div className="small muted" style={{ marginTop: 8 }}>{!running ? `Server is ${s.status}.` : !hasTps ? "Vanilla can’t report this." : <><Tone tone="ok">Smooth</Tone> <span className="faint">· 20 is perfect · lowest today 18.2 at 14:11</span></>}</div>
        </div>
        <div className="rest">
        <Metric label={<Term tip="Milliseconds per tick. Under 50 ms keeps 20 TPS.">Tick time</Term>} v={running && hasTps ? "24 ms" : "—"} spark={running && hasTps ? <Spark data={mspt} color="var(--text-3)" h={20} w={100} /> : null} sub={running && hasTps ? "Limit 50 ms" : ""} />
        <Metric label="Memory" v={running ? "4.2 / 6 GB" : "—"} spark={running ? <Spark data={ram} max={6} color="var(--text-3)" h={20} w={100} /> : null} sub={running ? "70% used" : ""} />
        <Metric label="CPU" v={running ? "22%" : "—"} spark={running ? <Spark data={cpu} max={100} color="var(--text-3)" h={20} w={100} /> : null} sub={running ? "of 16 threads" : ""} />
        <Metric label="Players" v={running ? `${s.playersOnline} / ${s.playersMax}` : "—"} sub={running ? "SamBuilds, priya_k, .TomOnSwitch" : ""} />
        <Metric label="Disk" v="1.2 GB" sub="212 GB free" />
        </div>
      </div>
      {running && <Note tone="warn" title="Short lag spike at 14:11"><span>Tick time hit 62 ms for a few seconds, likely world generation while someone explored. <button className="btn ghost sm" onClick={() => go({ name: "server", id: s.id, tab: "performance" })}>Pre-generate the world <ArrowRight size={12} /></button></span></Note>}
      {!hasTps && <Note tone="info">Vanilla can’t report TPS. <button className="btn ghost sm">Add the spark helper</button> to see it.</Note>}

      <Console s={s} />
    </div>
  );
}
function Metric({ label, v, sub, spark }: { label: React.ReactNode; v: string; sub?: string; spark?: React.ReactNode }) {
  return <div><p className="eyebrow">{label}</p><div className="v">{v}</div><div style={{ height: 22, overflow: "hidden" }}>{spark}</div><div className="small faint" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</div></div>;
}

function Mods({ s }: { s: Server }) {
  const { demo, toast } = useApp();
  const [view, setView] = useState<"installed" | "browse">("installed");
  const [items, setItems] = useState<ModItem[]>(sampleMods);
  const [q, setQ] = useState("");
  const [loader, setLoader] = useState<string>(s.software);
  const [ver, setVer] = useState(s.version);
  const installed = items.filter((m) => m.installed);
  const results = items.filter((m) => !m.installed && m.name.toLowerCase().includes(q.toLowerCase()) && (loader === "any" || m.loaders.includes(loader)) && (ver === "any" || m.versions.includes(ver)));
  const upd = (id: string, p: Partial<ModItem>) => setItems((all) => all.map((m) => (m.id === id ? { ...m, ...p } : m)));

  return (
    <div className="stack-16">
      <div className="spread"><Seg label="Mods view" value={view} onChange={setView} options={[{ v: "installed", l: `Installed (${installed.length})` }, { v: "browse", l: "Browse Modrinth" }]} />
        <span className="small faint">A backup is made automatically before any change.</span></div>
      {view === "installed" ? (
        <>
          <div className="panel"><table className="t">
            <thead><tr><th>Name</th><th>Type</th><th>Players need it?</th><th>Status</th><th style={{ textAlign: "right" }}>Actions</th></tr></thead>
            <tbody>
              {installed.map((m) => <tr key={m.id}>
                <td><b>{m.name}</b> <span className="faint small">by {m.author}</span><div className="small muted">{m.summary}</div></td>
                <td><span className="tag">{m.kind}</span></td>
                <td>{m.clientSide === "required" ? <Tone tone="warn">Yes — friends install it</Tone> : m.clientSide === "optional" ? <span className="muted">Optional</span> : <span className="muted">No</span>}</td>
                <td>{m.updateAvailable ? <Tone tone="warn">Update {m.updateAvailable}</Tone> : m.enabled ? <Tone tone="ok">Enabled</Tone> : <Tone tone="idle">Disabled</Tone>}</td>
                <td><div className="row" style={{ justifyContent: "flex-end" }}>
                  {m.updateAvailable && <button className="btn sm" onClick={() => { upd(m.id, { updateAvailable: undefined }); toast(`${m.name} updated (backup made)`); }}>Update</button>}
                  <Toggle on={!!m.enabled} onChange={(b) => { upd(m.id, { enabled: b }); toast(`${m.name} ${b ? "enabled" : "disabled"} — restart to apply`, "info"); }} label={`Enable ${m.name}`} />
                  <button className="btn ghost sm icon" aria-label={`Remove ${m.name}`} onClick={() => { upd(m.id, { installed: false }); toast(`${m.name} removed. Settings kept; backup made.`, "ok", () => upd(m.id, { installed: true })); }}><Trash2 size={13} /></button>
                </div></td>
              </tr>)}
              {installed.length === 0 && <tr><td colSpan={5}><div className="empty"><h2>No plugins installed</h2><p>Plugins add features like homes, protection or minigames. Your friends don’t need to install them.</p><button className="btn" onClick={() => setView("browse")}>Browse Modrinth</button></div></td></tr>}
            </tbody>
          </table></div>
          <DropZone accept=".jar" label="Drag a .jar file here to add it" hint={`We’ll warn you if it doesn’t look compatible with ${s.software} ${s.version}.`} onFiles={(names) => names.forEach((n) => n.endsWith(".jar") ? toast(`${n} added. Compatibility not confirmed for ${s.version} — test before players join (mockup).`, "info") : toast(`${n} isn’t a .jar file, so it wasn’t added. Plugins and mods end in .jar.`, "bad"))} />
        </>
      ) : (
        <>
          <div className="row wrap">
            <div className="addr" style={{ background: "var(--raised)", flex: 1, minWidth: 220 }}><Search size={13} /><input aria-label="Search Modrinth" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search plugins and mods…" style={{ border: 0, background: "none", outline: "none", height: 24, flex: 1 }} /></div>
            <select className="input" style={{ width: 150 }} value={loader} onChange={(e) => setLoader(e.target.value)} aria-label="Loader">{["any", "Paper", "Fabric", "NeoForge", "Forge", "Velocity"].map((l) => <option key={l}>{l}</option>)}</select>
            <select className="input" style={{ width: 120 }} value={ver} onChange={(e) => setVer(e.target.value)} aria-label="Game version">{["any", "1.21.4", "1.21.1"].map((l) => <option key={l}>{l}</option>)}</select>
          </div>
          {demo.modsError ? <Note tone="bad" title="Couldn’t reach Modrinth"><div className="stack"><span>The search service didn’t answer (timed out after 10 s). Your installed plugins are fine. Check your internet connection, then try again.</span><button className="btn sm" style={{ justifySelf: "start" }}>Try again</button></div></Note>
          : demo.loading ? <div className="stack">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 44 }} />)}</div>
          : <div className="panel"><table className="t"><tbody>
            {results.map((m) => <tr key={m.id}>
              <td><b>{m.name}</b> <span className="faint small">by {m.author} · {m.downloads} downloads</span><div className="small muted">{m.summary}</div>
                <div className="row" style={{ marginTop: 4 }}>{m.loaders.map((l) => <span key={l} className="tag">{l}</span>)}{m.clientSide === "required" && <span className="tag warn">Friends must install too</span>}{m.deps && <span className="tag">needs {m.deps.join(", ")}</span>}</div></td>
              <td style={{ textAlign: "right", width: 140 }}><button className="btn sm primary" onClick={() => { upd(m.id, { installed: true, enabled: true }); toast(`${m.name}${m.deps ? ` + ${m.deps.join(", ")}` : ""} installed — restart to load`); }}><Download size={12} />Install</button></td>
            </tr>)}
            {results.length === 0 && <tr><td><div className="empty"><h2>No plugins match</h2><p>Nothing for “{q}” with loader {loader} and version {ver}.</p><button className="btn sm" onClick={() => { setQ(""); setLoader("any"); setVer("any"); }}>Clear filters</button></div></td></tr>}
          </tbody></table></div>}
          <p className="small faint">Sample results. The real app searches Modrinth live and checks versions before install.</p>
        </>
      )}
    </div>
  );
}

function Players() {
  const { toast, confirm } = useApp();
  const [list, setList] = useState<Player[]>(samplePlayers);
  const [raw, setRaw] = useState("");
  const [justAdded, setJustAdded] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [wl, setWl] = useState(true);
  const upd = (n: string, p: Partial<Player>) => setList((l) => l.map((x) => (x.name === n ? { ...x, ...p } : x)));
  return (
    <div className="split">
      <div className="stack-16">
        <div className="spread"><div className="row"><Toggle on={wl} onChange={setWl} label="Whitelist" /><div><b>Whitelist {wl ? "on" : "off"}</b><div className="small faint">{wl ? "Only people on this list can join." : "Anyone with the address can join."}</div></div></div></div>
        {!wl && <Note tone="warn">With the whitelist off, anyone who finds your address can join and break things.</Note>}
        <form className="row" onSubmit={(e) => { e.preventDefault(); const name = raw.trim().replace(/^@/, ""); if (list.some((p) => p.name.toLowerCase() === name.toLowerCase())) { setErr(`${name} is already on the list.`); return; } if (!/^\.?[A-Za-z0-9_]{3,16}$/.test(name)) { setErr("Minecraft names are 3–16 letters, numbers or _. Bedrock names start with a dot."); return; } setErr(""); setList([...list, { name, online: false, op: false, whitelisted: true, lastSeen: "Never", platform: name.startsWith(".") ? "Bedrock" : "Java" }]); toast(`${name} added to whitelist`); setRaw(""); setJustAdded(name); }}>
          <label htmlFor="add-player" className="sr-only">Minecraft username</label>
          <input id="add-player" className="input" style={{ maxWidth: 260 }} placeholder="e.g. SamBuilds or .TomOnSwitch" value={raw} onChange={(e) => { setRaw(e.target.value); setErr(""); }} aria-invalid={!!err} aria-describedby={err ? "add-player-err" : "add-player-hint"} />
          <button className="btn primary" type="submit"><Plus size={13} />Add player</button>
        </form>
        {err ? <p id="add-player-err" className="small tone-bad" role="alert">▲ {err}</p> : <p id="add-player-hint" className="hint">Java names: 3–16 letters, numbers or _. Bedrock names start with a dot.</p>}
        <div className="panel"><table className="t">
          <thead><tr><th>Player</th><th>Status</th><th>Role</th><th>Last seen</th><th style={{ textAlign: "right" }}>Actions</th></tr></thead>
          <tbody>{list.map((p) => <tr key={p.name} className={p.name === justAdded ? "just-added" : undefined}>
            <td><b>{p.name}</b> <span className="tag">{p.platform}</span></td>
            <td>{p.banned ? <Tone tone="bad" glyph="⛔">Banned</Tone> : p.online ? <Tone tone="ok">Online</Tone> : <Tone tone="idle">Offline</Tone>}</td>
            <td>{p.op ? <span className="row" style={{ gap: 4 }}><Crown size={13} className="tone-warn" /><Term tip="Operators can use admin commands like /gamemode and /ban.">Operator</Term></span> : <span className="muted">Player</span>}</td>
            <td className="muted">{p.lastSeen}</td>
            <td><div className="row" style={{ justifyContent: "flex-end" }}>
              {!p.banned && <button className="btn sm" onClick={() => { upd(p.name, { op: !p.op }); toast(p.op ? `${p.name} is no longer an operator` : `${p.name} is now an operator`); }}>{p.op ? "Remove op" : "Make op"}</button>}
              {p.online && <button className="btn sm" onClick={() => { upd(p.name, { online: false }); toast(`${p.name} kicked. They can rejoin.`, "ok", () => upd(p.name, { online: true })); }}><UserMinus size={12} />Kick</button>}
              {p.banned ? <button className="btn sm" onClick={() => { upd(p.name, { banned: false }); toast(`${p.name} unbanned`); }}>Unban</button>
                : <button className="btn danger sm" onClick={() => confirm({ title: `Ban ${p.name}?`, danger: true, action: "Ban player", body: <p>{p.name} will be disconnected and can’t rejoin until you unban them.</p>, onConfirm: () => { upd(p.name, { banned: true, online: false, op: false }); toast(`${p.name} banned`); } })}><Ban size={12} />Ban</button>}
            </div></td>
          </tr>)}</tbody>
        </table></div>
      </div>
      <aside className="box stack small"><h3>Who can do what</h3><p className="muted"><b>Whitelist</b>: the guest list. Only these names can join.</p><p className="muted"><b>Operator</b>: a player with admin commands. Give this only to people you trust.</p><p className="muted"><b>Kick</b> removes someone now; they can rejoin. <b>Ban</b> keeps them out.</p></aside>
    </div>
  );
}

function Config() {
  const { toast } = useApp();
  const [file, setFile] = useState<"props" | "unknown">("props");
  const [vals, setVals] = useState<Record<string, ConfigEntry["value"]>>(Object.fromEntries(configEntries.map((c) => [c.key, c.value])));
  const [q, setQ] = useState("");
  const [preview, setPreview] = useState(false);
  const [raw, setRaw] = useState(unknownConfig);
  const [stress, setStress] = useState(4096);
  const [disable, setDisable] = useState(false);
  const changed = configEntries.filter((c) => vals[c.key] !== c.value);
  const groups = [...new Set(configEntries.map((c) => c.group))];
  const filtered = configEntries.filter((c) => (c.label + c.key + c.help).toLowerCase().includes(q.toLowerCase()));

  return (
    <div style={{ display: "grid", gridTemplateColumns: "200px minmax(0,1fr)", gap: 20 }}>
      <nav className="stack" aria-label="Config files">
        <p className="eyebrow">Files</p>
        <button className="navbtn" aria-current={file === "props"} onClick={() => setFile("props")}><File size={14} />server.properties</button>
        <button className="navbtn" aria-current={file === "unknown"} onClick={() => setFile("unknown")}><File size={14} />create-common.toml</button>
        <button className="navbtn"><File size={14} />paper-global.yml</button>
        <button className="navbtn"><File size={14} />bukkit.yml</button>
      </nav>
      {file === "props" ? <div className="stack-16">
        <div className="spread">
          <div className="addr" style={{ background: "var(--raised)", width: 320 }}><Search size={13} /><input aria-label="Search settings" placeholder="Search settings…" value={q} onChange={(e) => setQ(e.target.value)} style={{ border: 0, background: "none", outline: "none", height: 24, flex: 1 }} /></div>
          <div className="row"><span className="small faint">{changed.length} change{changed.length === 1 ? "" : "s"}</span>
            <button className="btn" disabled={!changed.length} onClick={() => setVals(Object.fromEntries(configEntries.map((c) => [c.key, c.value])))}>Discard changes</button>
            {changed.length > 0 && <button className="linkbtn" onClick={() => setPreview(true)}>View changes</button>}
            <button className="btn primary" disabled={!changed.length} onClick={() => { configEntries.forEach((c) => { c.value = vals[c.key]; }); toast(`server.properties saved (backup made). Restart to apply ${changed.length} ${changed.length === 1 ? "change" : "changes"}.`); }}>Save changes</button></div>
        </div>
        {groups.map((g) => { const items = filtered.filter((c) => c.group === g); if (!items.length) return null; return (
          <section key={g} className="panel"><div className="panel-h"><h3>{g}</h3></div>
            {items.map((c) => <div key={c.key} className="spread" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)", alignItems: "flex-start" }}>
              <div className="grow"><div className="row"><b>{c.label}</b>{c.restart && <span className="tag">Restart needed</span>}{vals[c.key] !== c.value && <span className="tag accent">Changed</span>}</div>
                <div className="small muted">{c.help}</div><div className="small faint mono">{c.key} · default {String(c.def)}</div>
                {c.key === "online-mode" && vals[c.key] === false && <div style={{ marginTop: 6 }}><Note tone="bad">Anyone could join as any name, including yours. Only turn this off for a proxy setup.</Note></div>}</div>
              <div style={{ width: 240, flex: "none" }}><Control c={c} v={vals[c.key]} set={(v) => setVals({ ...vals, [c.key]: v })} /></div>
            </div>)}
          </section>); })}
        {filtered.length === 0 && <div className="empty"><h2>No settings match "{q}"</h2></div>}
        {preview && <PreviewModal changed={changed} vals={vals} onClose={() => setPreview(false)} onApply={() => { setPreview(false); configEntries.forEach((c) => { c.value = vals[c.key]; }); toast(`server.properties saved (backup made). Restart to apply ${changed.length} ${changed.length === 1 ? "change" : "changes"}.`); }} />}
      </div> : <div className="stack-16">
        <Note tone="info" title="We don’t know this file’s layout">We generated controls for values whose type is clear. Everything else stays in the raw editor. Comments and unknown keys are never removed.</Note>
        <section className="panel"><div className="panel-h"><h3>Generated controls</h3></div><div className="panel-b stack-12">
          <label className="field"><span>kinetics.maxStress: <b className="num">{stress}</b></span><input type="range" min={256} max={16384} step={256} value={stress} onChange={(e) => setStress(+e.target.value)} /></label>
          <div className="row"><Toggle on={disable} onChange={setDisable} label="kinetics.disableStress" /><span className="mono small">kinetics.disableStress</span></div>
          <label className="field"><span className="mono small">logistics.defaultExtractionLimit</span><input className="input" type="number" defaultValue={64} style={{ width: 120 }} /></label>
        </div></section>
        <section className="panel"><div className="panel-h"><h3>Raw editor</h3><span className="small faint">create-common.toml</span></div><div className="panel-b">
          <textarea className="input mono" rows={14} value={raw} onChange={(e) => setRaw(e.target.value)} spellCheck={false} aria-label="Raw config" />
          <div className="row" style={{ marginTop: 8 }}><button className="btn primary" onClick={() => toast("create-common.toml saved (backup made, mockup)")}>Save file</button><span className="small faint">Syntax is checked before saving.</span></div>
        </div></section>
      </div>}
    </div>
  );
}
function Control({ c, v, set }: { c: ConfigEntry; v: ConfigEntry["value"]; set: (v: ConfigEntry["value"]) => void }) {
  if (c.control === "toggle") return <Toggle on={!!v} onChange={set} label={c.label} />;
  if (c.control === "select") return <select className="input" value={String(v)} onChange={(e) => set(e.target.value)} aria-label={c.label}>{c.options!.map((o) => <option key={o}>{o}</option>)}</select>;
  if (c.control === "slider") return <div className="row"><input type="range" min={c.min} max={c.max} value={Number(v)} onChange={(e) => set(+e.target.value)} aria-label={c.label} /><span className="num mono" style={{ width: 24 }}>{String(v)}</span></div>;
  if (c.control === "number") return <Stepper value={Number(v)} onChange={set} min={c.min ?? 0} max={c.max ?? 999} label={c.label} />;
  return <input className="input" value={String(v)} onChange={(e) => set(e.target.value)} aria-label={c.label} />;
}
function PreviewModal({ changed, vals, onClose, onApply }: { changed: ConfigEntry[]; vals: Record<string, ConfigEntry["value"]>; onClose: () => void; onApply: () => void }) {
  return (
    <Modal title="Unsaved changes to server.properties" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Keep editing</button><button className="btn primary" onClick={onApply}>Save changes</button></>}>
      <div className="diff">{changed.map((c) => <div key={c.key}><div className="del">- {c.key}={String(c.value)}</div><div className="add">+ {c.key}={String(vals[c.key])}</div></div>)}</div>
        <p className="small muted">A backup of the file is saved first. Other lines and comments stay exactly as they are.</p>
    </Modal>
  );
}

function Files() {
  const { toast, confirm } = useApp();
  const [path, setPath] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [text, setText] = useState(sampleFile);
  const dir = useMemo(() => { let n: FileNode[] = fileTree; for (const p of path) n = n.find((x) => x.name === p)?.children ?? []; return n; }, [path]);
  return (
    <div style={{ display: "grid", gridTemplateColumns: open ? "minmax(0,1fr) minmax(0,1.2fr)" : "1fr", gap: 16 }}>
      <div className="panel">
        <div className="panel-h"><div className="row small mono"><button className="btn ghost sm" onClick={() => setPath([])}>weekend-survival</button>{path.map((p, i) => <span key={p} className="row"><ChevronRight size={12} /><button className="btn ghost sm" onClick={() => setPath(path.slice(0, i + 1))}>{p}</button></span>)}</div>
          <button className="btn sm" onClick={() => toast("Folder opened in File Explorer (mockup)", "info")}>Show in Explorer</button></div>
        <table className="t"><thead><tr><th>Name</th><th className="num">Size</th><th>Modified</th><th /></tr></thead><tbody>
          {dir.map((f) => <tr key={f.name} className="clickable" onClick={() => f.kind === "dir" ? setPath([...path, f.name]) : setOpen(f.name)}>
            <td><span className="row">{f.kind === "dir" ? <Folder size={14} className="tone-warn" aria-hidden /> : <File size={14} className="faint" aria-hidden />}<button className="linkbtn" onClick={(e) => { e.stopPropagation(); if (f.kind === "dir") setPath([...path, f.name]); else setOpen(f.name); }}>{f.name}{f.kind === "dir" && <span className="sr-only"> (folder)</span>}</button>{f.protected && <span title="Protected: editing could break the server"><Lock size={12} className="faint" /></span>}</span></td>
            <td className="muted num">{f.size ?? "—"}</td><td className="muted">{f.modified}</td>
            <td onClick={(e) => e.stopPropagation()}>{!f.protected && <button className="btn ghost sm icon" aria-label={`Delete ${f.name}`} onClick={() => confirm({ title: `Delete ${f.name}?`, danger: true, action: "Move to Recycle Bin", body: <p>It goes to the Windows Recycle Bin, so you can get it back.</p>, onConfirm: () => toast(`${f.name} moved to Recycle Bin`) })}><Trash2 size={13} /></button>}</td>
          </tr>)}
          {dir.length === 0 && <tr><td colSpan={4}><div className="empty"><p>This folder is empty. Files the server creates will appear here.</p><button className="btn sm" onClick={() => setPath(path.slice(0, -1))}>Go up a folder</button></div></td></tr>}
        </tbody></table>
      </div>
      {open && <div className="panel"><div className="panel-h"><span className="mono">{open}</span><div className="row"><button className="btn sm" onClick={() => setOpen(null)}>Close</button></div></div>
        <div className="panel-b stack">
          {open.endsWith(".jar") || open.endsWith(".dat") ? <Note tone="info">This is a binary file and can’t be edited here.</Note> : open === "server.properties" ? <>
            <Note tone="info">Tip: the <b>Settings</b> tab edits this file with labelled controls.</Note>
            <textarea className="input mono" rows={18} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="File contents" />
            <div className="row"><button className="btn primary" onClick={() => toast(`${open} saved (backup made first)`)}>Save file</button><span className="small faint">Backup made before saving. Server must restart.</span></div></> : <pre className="code">(sample content of {open})</pre>}
        </div></div>}
    </div>
  );
}

function Backups() {
  const { toast, confirm } = useApp();
  const [list, setList] = useState<Backup[]>(sampleBackups);
  const [sched, setSched] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <div className="split">
      <div className="stack-16">
        <div className="spread"><div><h2>Backups</h2><p className="small muted">Saved to C:\Users\you\ServerInstance\backups\weekend-survival · 2.0 GB used</p></div>
          <button className="btn primary" disabled={busy} onClick={() => { setBusy(true); setTimeout(() => { setBusy(false); setList([{ id: "n" + list.length, when: "Just now", iso: new Date().toISOString(), reason: "Manual", size: "413 MB" }, ...list]); toast("Backup saved: 413 MB, just now"); }, 1200); }}>{busy ? <><RefreshCw size={13} className="spin" />Backing up…</> : <><Archive size={13} />Back up now</>}</button></div>
        <div className="panel"><table className="t"><thead><tr><th>When</th><th>Why</th><th className="num">Size</th><th style={{ textAlign: "right" }}>Actions</th></tr></thead><tbody>
          {list.map((b) => <tr key={b.id}><td><time dateTime={b.iso} title={new Date(b.iso).toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })} tabIndex={0}><b>{b.when}</b></time>{b.note && <div className="small faint">{b.note}</div>}</td><td><span className="tag">{b.reason}</span></td><td className="num muted">{b.size}</td>
            <td><div className="row" style={{ justifyContent: "flex-end" }}>
              <button className="btn sm" onClick={() => confirm({ title: `Restore backup from ${b.when}?`, action: "Save current & restore", body: <div className="stack"><p>The server stops, and the world goes back to how it was at <b>{b.when}</b>.</p><p className="muted">First we save the current world as a new backup, so you can undo this.</p></div>, onConfirm: () => { setList([{ id: "r" + list.length, when: "Just now", iso: new Date().toISOString(), reason: "Before restore", size: "413 MB" }, ...list]); toast(`Restored ${b.when}. Current state saved first.`); } })}><RotateCcw size={12} />Restore</button>
              <button className="btn ghost sm icon" aria-label="Delete backup" onClick={() => confirm({ title: "Delete this backup permanently?", danger: true, action: "Delete permanently", body: <p>Backup from <b>{b.when}</b> ({b.size}) is deleted for good. This can’t be undone.</p>, onConfirm: () => setList(list.filter((x) => x.id !== b.id)) })}><Trash2 size={13} /></button>
            </div></td></tr>)}
        </tbody></table></div>
      </div>
      <aside className="panel"><div className="panel-h"><h3>Automatic backups</h3></div><div className="panel-b stack-12">
        <div className="row"><Toggle on={sched} onChange={setSched} label="Scheduled backups" /><b>Every 6 hours</b></div>
        <label className="field"><span>Keep</span><select className="input" defaultValue="10"><option>5</option><option>10</option><option>20</option></select><span className="hint">Older scheduled backups are removed. Manual ones stay.</span></label>
        <p className="eyebrow">Always back up before</p>
        {["Updates", "Mod or plugin changes", "Config edits"].map((x) => <label key={x} className="check"><input type="checkbox" defaultChecked />{x}</label>)}
      </div></aside>
    </div>
  );
}

function Performance({ s }: { s: Server }) {
  const { toast } = useApp();
  const [applied, setApplied] = useState(false);
  const [preset, setPreset] = useState("balanced");
  const [awake, setAwake] = useState(false);
  const rows = [
    { k: "Memory (-Xms / -Xmx)", from: "2 GB / 6 GB", to: "6 GB / 6 GB", why: "Fewer pauses when memory grows. Uses the full 6 GB from the start." },
    { k: "JVM flags", from: "none", to: "Aikar’s G1 preset (Java 21)", why: "Shorter garbage-collection pauses. Well-known safe preset." },
    { k: "simulation-distance", from: "10", to: "8", why: "Crops and mobs further than 8 chunks pause. Lowers CPU use noticeably." },
    { k: "view-distance", from: "10", to: "10", why: "Unchanged — players still see as far." },
    { k: "Pre-generate world", from: "no", to: "radius 3000 blocks", why: "Takes ~25 min once. Exploring new land no longer causes lag spikes." },
    { k: "Process priority", from: "Normal", to: "Above normal", why: "Windows gives the server a bit more CPU time than background apps." },
  ];
  return (
    <div className="split">
      <div className="stack-16">
        <div className="row"><Seg label="Preset" value={preset} onChange={setPreset} options={[{ v: "light", l: "Light PC" }, { v: "balanced", l: "Balanced" }, { v: "quality", l: "Max view distance" }]} /><span className="small faint">Suggestions for {s.software} {s.version}, {s.javaVersion}</span></div>
        <section className="panel"><div className="panel-h"><h2>Proposed changes</h2>{applied ? <Tone tone="ok">Applied</Tone> : <span className="tag">Preview</span>}</div>
          <table className="t"><thead><tr><th>Setting</th><th>Now</th><th /><th>After</th><th>Effect on gameplay</th></tr></thead><tbody>
            {rows.map((r) => <tr key={r.k}><td><b>{r.k}</b></td><td className="mono small" style={{ color: r.from !== r.to ? "var(--bad)" : undefined }}>{r.from}</td><td><ArrowRight size={12} className="faint" /></td><td className="mono small" style={{ color: r.from !== r.to ? "var(--ok)" : undefined }}>{r.to}</td><td className="small muted">{r.why}</td></tr>)}
          </tbody></table>
          <div className="panel-b row">
            {!applied ? <button className="btn primary" onClick={() => { setApplied(true); toast("5 performance changes applied (backup made). Restart to use them."); }}>Back up and apply</button>
              : <button className="btn" onClick={() => { setApplied(false); toast("Performance changes undone. Previous settings restored.", "info"); }}><RotateCcw size={13} />Undo changes</button>}
            <span className="small faint">We can’t promise a TPS or FPS gain. Results depend on your PC and world.</span>
          </div>
        </section>
        <section className="panel"><div className="panel-h"><h2>This PC while hosting</h2></div><div className="panel-b stack-12">
          <div className="row"><Toggle on={awake} onChange={(b) => { setAwake(b); toast(b ? "PC won’t sleep while a server runs" : "Normal sleep restored", "info"); }} label="Prevent sleep" /><div><b>Stop this PC sleeping while a server is running</b><div className="small faint">Turns off automatically when all servers stop. Screen can still turn off.</div></div></div>
          <p className="small muted">We never disable antivirus, change the registry or touch other Windows settings.</p>
        </div></section>
      </div>
      <aside className="box stack small"><h3><AlertTriangle size={13} /> Why not just add RAM?</h3><p className="muted">Giving a server more memory than it needs can cause longer freezes. 6 GB suits 10 players on Paper.</p></aside>
    </div>
  );
}

const laterPhase: Record<ServerTab, string> = {
  overview: "", connect: "the connecting-players update", bedrock: "the connecting-players update",
  mods: "the plugins and mods update", players: "the server management update", config: "the server management update",
  files: "the server management update", worlds: "the server tools update", map: "the world map update", backups: "the server management update", performance: "the performance update",
};

/** Overview with real numbers only. Values the software can't report show "Not available". */
/** Overview sections. Locked ones can show errors or safety warnings, so they can't be hidden. */
const OVERVIEW_DEFS: SectionDef[] = [
  { id: "update", label: "Updates", locked: true },
  { id: "health", label: "Health: TPS, memory, CPU, players, disk" },
  { id: "optimise", label: "Optimise server" },
  { id: "autosleep", label: "Auto-sleep", locked: true },
  { id: "console", label: "Console" },
  { id: "software", label: "Software details" },
];

function CopyLayout({ from, others, slots, onDone }: { from: Server; others: Server[]; slots: Slot[]; onDone: () => void }) {
  const { toast } = useApp();
  const [pick, setPick] = useState<string[]>([]);
  return (
    <Modal title="Copy this layout to other servers" onClose={onDone}
      footer={<><button className="btn" onClick={onDone}>Cancel</button><button className="btn primary" disabled={!pick.length} onClick={() => { copyOverview(slots, pick); toast(`Layout from ${from.name} copied to ${pick.length} ${pick.length === 1 ? "server" : "servers"}.`); onDone(); }}>Copy layout</button></>}>
      <p className="muted">Copies the layout you are editing (order, widths, shown and hidden sections). Their current layouts are replaced. “Always shown” sections stay visible everywhere.</p>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="sr-only">Servers</legend>
        <div className="stack">{others.map((o) => <label key={o.id} className="check"><input type="checkbox" checked={pick.includes(o.id)} onChange={(e) => setPick(e.target.checked ? [...pick, o.id] : pick.filter((x) => x !== o.id))} /><span>{o.name}</span></label>)}</div></fieldset>
    </Modal>
  );
}

function LiveOverview({ s }: { s: Server }) {
  const { go } = useApp();
  const running = s.status === "running";
  const [m, setM] = useState<Metrics | null>(null);
  const hist = useRef<{ ram: number[]; cpu: number[] }>({ ram: [], cpu: [] });
  useEffect(() => {
    let alive = true;
    hist.current = { ram: [], cpu: [] };
    const tick = () => api.metrics(s.id).then((x) => {
      if (!alive) return;
      setM(x);
      if (x.ramMb != null) { hist.current.ram = [...hist.current.ram, x.ramMb / 1024].slice(-30); }
      if (x.cpuPct != null) { hist.current.cpu = [...hist.current.cpu, x.cpuPct].slice(-30); }
    }).catch(() => {});
    tick();
    const t = setInterval(tick, running ? 2000 : 15000);
    return () => { alive = false; clearInterval(t); };
  }, [s.id, running]);
  const [tk, setTk] = useState<TickInfo | null>(null);
  useEffect(() => {
    if (!running) { setTk(null); return; }
    let alive = true;
    const t = () => api2.tick(s.id).then((x) => alive && setTk(x)).catch(() => {});
    t(); const h = setInterval(t, 5000);
    return () => { alive = false; clearInterval(h); };
  }, [s.id, running]);
  const tps = tk?.tps ?? null;
  const ramGb = m?.ramMb != null ? m.ramMb / 1024 : null;
  const allocGb = (s.ramMb ?? s.ramGb * 1024) / 1024;
  const isNew = !s.userStarted && s.status === "stopped";
  const { servers } = useApp();
  const others = servers.filter((x) => x.id !== s.id);
  const [copying, setCopying] = useState(false);
  const ed = useLayoutEditor(useMemo(() => loadOverview(s.id, OVERVIEW_DEFS), [s.id]), OVERVIEW_DEFS, (v) => saveOverview(s.id, v));

  const render = (id: string) => id === "update" ? <UpdatePanel s={s} /> : id === "health" ? health : id === "optimise" ? <OptimisePanel s={s} /> : id === "autosleep" ? <AutoSleep s={s} /> : id === "console" ? <Console s={s} />
    : id === "software" ? <p className="small faint">Server software: {s.software} {s.version}{s.build ? ` build ${s.build}` : ""} · {s.javaVersion} · <button className="linkbtn" onClick={() => go({ name: "settings" })}>Java runtimes</button></p> : null;
  const health = (
      <div className="health" aria-label="Health">
        <div className="hero">
          <p className="eyebrow"><Term tip="Ticks per second. 20 is perfect; below 18 players feel lag.">TPS</Term> · how smoothly the game runs</p>
          <div className="row" style={{ alignItems: "flex-end", gap: 14, marginTop: 10 }}>
            <span className="big">{running && tps != null ? tps.toFixed(1) : running && tk && !tk.supported ? "n/a" : "—"}</span>
            {running && tk && tk.history.length > 1 && <Spark data={tk.history.map((x) => Math.min(20, 1000 / Math.max(0.01, x)))} max={20} color="var(--ok)" w={140} h={36} />}
          </div>
          <div className="small muted" style={{ marginTop: 8 }}>{!running ? `Server is ${s.status}.` : !tk ? "Measuring…" : !tk.supported ? `Not available: Minecraft ${s.version} can’t report tick time.` : tps == null ? "Measuring…" : <>{tps >= 19.5 ? <Tone tone="ok">Smooth</Tone> : tps >= 18 ? <Tone tone="warn">Slight lag</Tone> : <Tone tone="bad">Laggy</Tone>} <span className="faint">· 20 is perfect · measured every 10 s</span></>}</div>
        </div>
        <div className="rest">
          <Metric label={<Term tip="Milliseconds per tick. Under 50 ms keeps 20 TPS.">Tick time</Term>} v={running && tk?.mspt != null ? `${tk.mspt < 10 ? tk.mspt.toFixed(1) : Math.round(tk.mspt)} ms` : running && tk && !tk.supported ? "Not available" : "—"} spark={running && tk && tk.history.length > 1 ? <Spark data={tk.history} color="var(--text-3)" h={20} w={100} /> : null} sub={running && tk?.mspt != null ? "Limit 50 ms" : ""} />
          <Metric label="Memory" v={running && ramGb != null ? `${ramGb.toFixed(1)} GB` : "—"} spark={running && hist.current.ram.length > 1 ? <Spark data={hist.current.ram} max={Math.max(allocGb, ...hist.current.ram)} color="var(--text-3)" h={20} w={100} /> : null} sub={running && ramGb != null ? `${allocGb.toFixed(allocGb % 1 ? 1 : 0)} GB for the world + Java itself` : ""} />
          <Metric label="CPU" v={running && m?.cpuPct != null ? `${Math.round(m.cpuPct)}%` : "—"} spark={running && hist.current.cpu.length > 1 ? <Spark data={hist.current.cpu} max={100} color="var(--text-3)" h={20} w={100} /> : null} sub={running && m ? `of ${m.cpuThreads} threads` : ""} />
          <Metric label="Players" v={running ? `${s.playersOnline} / ${s.playersMax}` : "—"} sub={running ? (s.players?.join(", ") || "Nobody online") : ""} />
          <Metric label="Disk" v={m ? fmtBytes(m.diskBytes) : "—"} sub={m?.diskFreeBytes != null ? `${fmtBytes(m.diskFreeBytes)} free` : "Free space not available"} />
        </div>
      </div>
  );
  return (
    <div className="stack-16">
      <div className="spread wrap"><h2 className="sr-only">Overview</h2><span /><div className="row wrap">{ed.editing && others.length > 0 && <button className="btn" onClick={() => setCopying(true)}>Copy layout to other servers…</button>}<CustomiseBar ed={ed} /></div></div>
      {isNew && <div className="box spread"><div><b>Your server is installed. Next: start it.</b><div className="small muted">Players on this PC join from Minecraft: Multiplayer → Add Server → <span className="mono">localhost:{s.javaPort}</span></div></div></div>}
      <LostEdits s={s} />
      {s.status === "crashed" && <Note tone="bad" title="The server crashed"><div className="row wrap"><span className="mono small">{s.crash ?? "It stopped unexpectedly."}</span><span className="small muted">The console below shows the last lines it printed.</span><CrashReportButton id={s.id} /></div></Note>}
      <LayoutGrid ed={ed} defs={OVERVIEW_DEFS} render={render} />
      {copying && <CopyLayout from={s} others={others} slots={ed.slots} onDone={() => setCopying(false)} />}
    </div>
  );
}

/** Opens the crash report written during the latest session, when Minecraft wrote one. */
function CrashReportButton({ id }: { id: string }) {
  const { toast } = useApp();
  const [name, setName] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => { api.consoleSessions(id).then((l) => setName(l[0]?.crashed ? l[0].crashReport : null)).catch(() => setName(null)); }, [id]);
  if (!name) return <span className="small faint">No crash report was written; the console has the details.</span>;
  return <>
    <button className="btn sm primary" onClick={() => api.crashReport(id, name).then(setText).catch((e) => toast(errText(e), "bad"))}>Open crash report</button>
    {text !== null && <CrashReportModal text={text} name={name} onClose={() => setText(null)} />}
  </>;
}

/** Connect tab in the real app: only what works today (this PC). Everything else arrives in Phase 4. */
function LiveConnect({ s }: { s: Server }) {
  return (
    <div className="stack-16" style={{ maxWidth: 760 }}>
      <div><h2>How friends join</h2><p className="muted">Today CubeDock sets up play on this PC. Joining from other computers arrives with Phase 4.</p></div>
      <section className="panel"><div className="panel-h"><h3>This PC</h3><span className="status tone-ok"><span aria-hidden className="g">●</span> Works now</span></div>
        <div className="panel-b stack-12"><p>In Minecraft: Multiplayer → Add Server, then use this address:</p>
          <Address value={`localhost:${s.javaPort}`} />
          {s.status !== "running" && <p className="small muted">Start the server first; the address works while it runs.</p>}</div></section>
      <section className="panel"><div className="panel-h"><h3>Same Wi-Fi, internet, custom domain, tunnel</h3><span className="tag">Coming in Phase 4</span></div>
        <div className="panel-b"><p className="muted">Not set up yet. CubeDock hasn’t changed your firewall, router or DNS, and won’t without asking you first.</p></div></section>
    </div>
  );
}
