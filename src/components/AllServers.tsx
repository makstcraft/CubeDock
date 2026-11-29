// All servers at a glance (Phase 3D), built into Home's "Server list" section.
// Real data only: TPS/tick from each running server, memory/CPU/disk from the app's process
// readings. Missing values say "Not available". Totals are plain sums, never averages.
import { useEffect, useState } from "react";
import { ExternalLink, Play, RotateCcw, Square } from "lucide-react";
import { useApp } from "../state";
import { api, api2, errText, fmtBytes, type Metrics, type TickInfo } from "../api";
import { usePc } from "../App";
import { ServerIcon } from "../icons/serverIcons";
import { CopyBtn, Explain, Note, Status } from "./ui";
import type { Server } from "../data/types";
import type { ServerTab } from "../state";

type Live = { m: Metrics | null; t: TickInfo | null };
type Result = { id: string; name: string; ok: boolean; text: string };

/** Result line that follows the server's real state after the request was accepted. Exported for tests. */
export function resultText(r: Result, start: boolean, status: string | undefined): string {
  if (!r.ok) return r.text;
  if (start) return status === "running" ? "running" : status === "crashed" ? "crashed while starting (see its Overview)" : "starting";
  return status === "stopped" ? "stopped" : status === "crashed" ? "crashed while stopping (see its Overview)" : "saving and stopping";
}
const NA = "Not available";
const active = (s: Server) => ["running", "starting", "restarting", "stopping"].includes(s.status);

/** Warnings for one server; each opens the place that explains or fixes it. */
export function warningsFor(s: Server, l: Live | undefined): { text: string; tab: ServerTab }[] {
  const w: { text: string; tab: ServerTab }[] = [];
  if (s.status === "crashed") w.push({ text: "Crashed", tab: "overview" });
  if (s.stopOverdue) w.push({ text: "Not stopping", tab: "overview" });
  if (s.status === "update") w.push({ text: "Update available", tab: "overview" });
  const tps = l?.t?.tps;
  if (s.status === "running" && tps != null && tps < 18) w.push({ text: `Lagging (TPS ${tps.toFixed(1)})`, tab: "overview" });
  // No "memory nearly full" warning: Windows reports the whole Java process, which is always
  // above the heap limit once Java reserves its heap (found in the real app: idle servers at
  // 4.4 of 4 GB). How full the heap is can't be measured from outside, so nothing is claimed.
  if (l?.m?.diskFreeBytes != null && l.m.diskFreeBytes < 2e9) w.push({ text: "Disk almost full", tab: "backups" });
  return w;
}

export function AllServers({ servers }: { servers: Server[] }) {
  const { go, confirm, toast, gameReserve } = useApp();
  const P = usePc();
  const [live, setLive] = useState<Record<string, Live>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<{ title: string; items: Result[] } | null>(null);
  const ids = servers.map((s) => `${s.id}:${s.status}`).join(",");
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      const next: Record<string, Live> = {};
      await Promise.all(servers.map(async (s) => {
        const m = await api.metrics(s.id).catch(() => null);
        const t = s.status === "running" ? await api2.tick(s.id).catch(() => null) : null;
        next[s.id] = { m, t };
      }));
      if (alive) setLive(next);
    };
    tick(); const h = setInterval(tick, 5000);
    return () => { alive = false; clearInterval(h); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  const many = servers.length >= 2;
  const running = servers.filter((s) => s.status === "running");
  const players = running.reduce((a, s) => a + s.playersOnline, 0);
  const ramKnown = running.filter((s) => live[s.id]?.m?.ramMb != null);
  const ramUsed = ramKnown.reduce((a, s) => a + (live[s.id]!.m!.ramMb as number), 0) / 1024;
  const diskKnown = servers.filter((s) => live[s.id]?.m);
  const disk = diskKnown.reduce((a, s) => a + (live[s.id]!.m!.diskBytes ?? 0), 0);
  const allWarnings = servers.flatMap((s) => warningsFor(s, live[s.id]).map((w) => ({ ...w, s })));

  const runAll = async (title: string, list: Server[], act: (s: Server) => Promise<void>) => {
    setBusy(title); setResults(null);
    const items: Result[] = [];
    for (const s of list) {
      try { await act(s); items.push({ id: s.id, name: s.name, ok: true, text: title === "Start all" ? "starting" : "saving and stopping" }); }
      catch (e) { items.push({ id: s.id, name: s.name, ok: false, text: errText(e) }); }
    }
    setResults({ title, items }); setBusy(null);
    const bad = items.filter((i) => !i.ok).length;
    toast(bad ? `${title}: ${bad} of ${items.length} failed. See the list.` : `${title}: request sent to ${items.length} ${items.length === 1 ? "server" : "servers"}.`, bad ? "bad" : "ok");
  };
  const startAll = () => {
    const list = servers.filter((s) => s.status === "stopped" || s.status === "crashed");
    if (!list.length) { toast("Every server is already running or busy.", "info"); return; }
    const used = servers.filter(active).reduce((a, s) => a + s.ramGb, 0);
    const need = list.reduce((a, s) => a + s.ramGb, 0);
    const left = Math.round((P.totalGb - P.windowsGb - (gameReserve ? P.gameGb : 0) - used) * 10) / 10;
    const over = need > left;
    confirm({ title: `Start ${list.length} ${list.length === 1 ? "server" : "servers"}?`, action: over ? "Start anyway" : "Start all", danger: over,
      body: <div className="stack-12"><p>{list.map((s) => s.name).join(", ")}.</p>
        <p>They need <b>{need} GB</b> of memory together; <b>{Math.max(0, left)} GB</b> is free after Windows{gameReserve ? " and your Minecraft game" : ""}.</p>
        {over && <Note tone="bad">That is more than is free. Windows may freeze or a server may crash. Start fewer servers instead.</Note>}</div>,
      onConfirm: () => { void runAll("Start all", list, (s) => api.start(s.id)); } });
  };
  const stopAll = () => {
    const list = servers.filter((s) => s.status === "running" || s.status === "starting");
    if (!list.length) { toast("No server is running.", "info"); return; }
    const online = list.reduce((a, s) => a + s.playersOnline, 0);
    confirm({ title: `Stop ${list.length} ${list.length === 1 ? "server" : "servers"}?`, action: "Save and stop all", danger: online > 0,
      body: <div className="stack-12"><p>{list.map((s) => s.name).join(", ")}. Each saves its world, then stops.</p>{online > 0 && <p><b>{online} {online === 1 ? "player is" : "players are"} online</b> and will be disconnected.</p>}</div>,
      onConfirm: () => { void runAll("Stop all", list, (s) => api.stop(s.id)); } });
  };
  const one = (s: Server, what: "start" | "stop" | "restart") => {
    const f = what === "start" ? api.start : what === "stop" ? api.stop : api.restart;
    f(s.id).then(() => toast(`${s.name}: ${what === "start" ? "starting" : what === "stop" ? "saving and stopping" : "restarting"}…`, "info")).catch((e) => toast(`${s.name}: ${errText(e)}`, "bad"));
  };
  const val = (v: string | null) => v ?? <span className="muted">{NA}</span>;

  return (
    <div className="stack-12 allsrv">
      {many && <div className="panel"><div className="panel-h"><h2 className="allsrv-h">All servers at a glance</h2>
        <div className="row wrap"><button className="btn" disabled={!!busy} onClick={startAll}><Play size={14} aria-hidden />{busy === "Start all" ? "Starting…" : "Start all…"}</button>
          <button className="btn" disabled={!!busy} onClick={stopAll}><Square size={14} aria-hidden />{busy === "Stop all" ? "Stopping…" : "Stop all…"}</button></div></div>
        <dl className="allsrv-totals">
          <div><dt>Running</dt><dd className="num">{running.length} of {servers.length}</dd></div>
          <div><dt>Players online</dt><dd className="num">{players}</dd></div>
          <div><dt>Memory used by servers</dt><dd className="num">{running.length === 0 ? "0 GB" : ramKnown.length ? `${ramUsed.toFixed(1)} GB${ramKnown.length < running.length ? ` (${ramKnown.length} of ${running.length} reporting)` : ""}` : NA}</dd></div>
          <div><dt>PC memory</dt><dd className="num">{P.totalGb ? `${P.totalGb} GB total` : NA}</dd></div>
          <div><dt>Disk used by servers</dt><dd className="num">{diskKnown.length ? `${fmtBytes(disk)}${diskKnown.length < servers.length ? ` (${diskKnown.length} of ${servers.length})` : ""}` : NA}</dd></div>
          <div><dt>Warnings</dt><dd className="num">{allWarnings.length ? `▲ ${allWarnings.length}` : "None"}</dd></div>
        </dl>
        {allWarnings.length > 0 && <ul className="allsrv-warn" aria-label="Warnings">{allWarnings.map((w, i) => <li key={i}><button className="linkbtn tone-bad" onClick={() => go({ name: "server", id: w.s.id, tab: w.tab })}>▲ {w.s.name}: {w.text}</button></li>)}</ul>}
        <div role="status" aria-live="polite">{results && <div className="panel-b"><Note tone={results.items.every((r) => r.ok) ? "ok" : "bad"} title={`${results.title}: result per server`}>
          <ul style={{ margin: 0, paddingLeft: 18 }}>{results.items.map((r) => { const st = servers.find((x) => x.id === r.id)?.status; const bad = !r.ok || st === "crashed"; return <li key={r.id}>{bad ? "▲" : "✓"} {r.name}: {resultText(r, results.title === "Start all", st)}</li>; })}</ul></Note></div>}</div>
      </div>}
      <div className="panel allsrv-tablewrap">
        <table className="t allsrv-t">
          <caption className="sr-only">Servers with live readings. Not available means the server or Windows didn’t report that value.</caption>
          <thead><tr><th scope="col">Server</th><th scope="col">Status</th><th scope="col" className="num">Players</th><th scope="col">Address (this PC)</th>
            <th scope="col" className="num" title="Ticks per second, from the server. 20 is smooth.">TPS</th><th scope="col" className="num" title="Time per tick, from the server. Under 50 ms is smooth.">Tick time</th><th scope="col" className="num" title="Whole Java process, from Windows. Normally a little above the limit.">Memory</th><th scope="col" className="num" title="Share of the whole PC, from Windows.">CPU</th><th scope="col" className="num">Disk</th><th scope="col">Warnings</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{servers.map((s) => { const l = live[s.id]; const on = s.status === "running"; const w = warningsFor(s, l); return (
            <tr key={s.id}>
              <td data-h="Server"><div className="row"><ServerIcon id={s.iconId} custom={s.iconData ?? undefined} size={28} /><div style={{ minWidth: 0 }}><button className="linkbtn" style={{ fontWeight: 500 }} onClick={() => go({ name: "server", id: s.id, tab: "overview" })}>{s.name}</button><div className="small muted">{s.software} <span className="mono">{s.version}</span></div></div></div></td>
              <td data-h="Status"><Status s={s.status} /></td>
              <td data-h="Players" className="num">{on ? `${s.playersOnline} / ${s.playersMax}` : `— / ${s.playersMax}`}</td>
              <td data-h="Address"><span className="row" style={{ gap: 6, flexWrap: "nowrap" }}><span className="mono">localhost:{s.javaPort}</span><CopyBtn text={`localhost:${s.javaPort}`} label="" /></span></td>
              <td data-h="TPS" className="num">{on ? val(l?.t?.tps != null ? l.t.tps.toFixed(1) : null) : "—"}</td>
              <td data-h="Tick time" className="num">{on ? val(l?.t?.mspt != null ? `${l.t.mspt.toFixed(1)} ms` : null) : "—"}</td>
              <td data-h="Memory" className="num">{on ? val(l?.m?.ramMb != null ? `${(l.m.ramMb / 1024).toFixed(1)} GB (limit ${s.ramGb} GB)` : null) : `Limit ${s.ramGb} GB`}</td>
              <td data-h="CPU" className="num">{on ? val(l?.m?.cpuPct != null ? `${Math.round(l.m.cpuPct)}%` : null) : "—"}</td>
              <td data-h="Disk" className="num">{val(l?.m ? fmtBytes(l.m.diskBytes) : null)}</td>
              <td data-h="Warnings">{w.length ? w.map((x, i) => <button key={i} className="linkbtn tone-bad small" onClick={() => go({ name: "server", id: s.id, tab: x.tab })}>▲ {x.text}</button>) : <span className="muted">None</span>}</td>
              <td data-h="Actions"><div className="row" style={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
                {on || s.status === "starting" ? <button className="btn sm" onClick={() => one(s, "stop")}><Square size={12} aria-hidden />Stop</button>
                  : s.status === "stopped" || s.status === "crashed" ? <button className="btn sm" onClick={() => one(s, "start")}><Play size={12} aria-hidden />Start</button>
                  : <button className="btn sm" disabled>{s.status === "stopping" ? "Stopping…" : s.status === "restarting" ? "Restarting…" : s.status === "installing" ? "Installing…" : "Busy…"}</button>}
                <button className="btn sm icon" aria-label={`Restart ${s.name}`} disabled={!on} onClick={() => one(s, "restart")}><RotateCcw size={12} aria-hidden /></button>
                <button className="btn sm icon" aria-label={`Open ${s.name}`} onClick={() => go({ name: "server", id: s.id, tab: "overview" })}><ExternalLink size={12} aria-hidden /></button>
              </div></td>
            </tr>); })}</tbody>
        </table>
      </div>
      <Explain><p className="small muted">Memory is the whole Java process, normally a little above the limit you set. CPU is the share of the whole PC.</p></Explain>
    </div>
  );
}
