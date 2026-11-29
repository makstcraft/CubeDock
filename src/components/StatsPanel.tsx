// Player stats: the app's own join/leave tracking plus Minecraft's own statistics files.
// Only real values are shown; anything missing says "Not available".
import { useEffect, useMemo, useState } from "react";
import { BarChart3 } from "lucide-react";
import { api8, errText, type StatsView } from "../api";
import { useApp } from "../state";
import { Explain, Line, Note, Toggle, useNoob } from "./ui";
import type { Server } from "../data/types";

const NA = "Not available";
const dur = (s: number | null | undefined) => s == null ? NA : s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)} min`;
const num = (v: number | null | undefined) => v == null ? NA : v.toLocaleString();
const dist = (cm: number | null | undefined) => cm == null ? NA : cm >= 100000 ? `${(cm / 100000).toFixed(1)} km` : `${Math.round(cm / 100)} m`;
const when = (t: number | null | undefined) => t == null ? NA : new Date(t * 1000).toLocaleString();
type SortKey = "name" | "seen" | "time" | "deaths" | "mined";

export function StatsPanel({ s }: { s: Server }) {
  const { toast, confirm } = useApp();
  const noob = useNoob();
  const [v, setV] = useState<StatsView | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [sort, setSort] = useState<SortKey>("seen");
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api8.get(s.id).then(setV).catch((e) => setLoadErr(errText(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [s.id, s.players?.join(",")]);
  const rows = useMemo(() => {
    const r = [...(v?.rows ?? [])];
    const k = (x: StatsView["rows"][number]) => sort === "name" ? x.name.toLowerCase() : sort === "seen" ? -(x.online ? Infinity : x.tracked?.lastSeen ?? x.game?.updated ?? 0)
      : sort === "time" ? -(x.game?.playSecs ?? x.tracked?.playSecs ?? -1) : sort === "deaths" ? -(x.game?.deaths ?? -1) : -(x.game?.mined ?? -1);
    return r.sort((a, b) => { const x = k(a), y = k(b); return x < y ? -1 : x > y ? 1 : 0; });
  }, [v, sort]);
  if (!v && loadErr) return <Note tone="bad" title="Couldn’t load player stats">{loadErr}</Note>;
  if (!v) return <div className="skeleton" style={{ height: 56 }} aria-label="Loading player stats" />;
  const sel = rows.find((r) => r.name === open);

  const install = () => confirm({ title: "Add the /stats command?", action: "Back up and add",
    body: <div className="stack-12"><p>Adds a small plugin made by CubeDock (its source is in the app’s project). Players type <span className="mono">/stats</span> to see their own stats, or <span className="mono">/stats name</span> for someone else’s. If another plugin already uses /stats, <span className="mono">/sistats</span> always works.</p><p className="muted">It reads only Minecraft’s own statistics: no addresses or other private data. A backup is made first; it loads at the next start.</p></div>,
    onConfirm: async () => { setBusy(true); try { await api8.companionInstall(s.id); toast("Added. Restart the server to load it."); } catch (e) { toast(errText(e), "bad"); } finally { setBusy(false); load(); } } });

  return (
    <section className="panel"><div className="panel-h"><h3>Player stats</h3><BarChart3 size={14} /></div>
      <div className="panel-b stack-12">
        <Explain><p className="small muted">“Seen by the app” counts joins and leaves since {v.trackingSince ? when(v.trackingSince) : "the first join the app sees"}. “From Minecraft” is the game’s own record, updated when the server saves{v.worldFiles ? "" : " (none yet for this world)"}.</p></Explain>
        {rows.length === 0 ? <p className="small muted" style={{ margin: 0 }}>No player has joined yet.</p> : <>
          <div className="stats-wrap"><table className="t stats-t">
            <caption className="sr-only">Players. Choose a column heading to sort.</caption>
            <colgroup><col style={{ width: "26%" }} /><col style={{ width: "12%" }} /><col style={{ width: "18%" }} /><col style={{ width: "13%" }} /><col style={{ width: "10%" }} /><col style={{ width: "13%" }} /><col style={{ width: "8%" }} /></colgroup>
            <thead><tr>{([["name", "Player", ""], [null, "Status", ""], ["seen", "Last seen", ""], ["time", "Play time", "num"], ["deaths", "Deaths", "num"], ["mined", "Blocks mined", "num"]] as [SortKey | null, string, string][]).map(([k, l, c]) =>
              <th key={l} scope="col" className={c} aria-sort={k && sort === k ? (k === "name" ? "ascending" : "descending") : undefined}>
                {k ? <button className="th-sort" onClick={() => setSort(k)}>{l}<span aria-hidden>{sort === k ? (k === "name" ? " ▲" : " ▼") : ""}</span></button> : l}</th>)}
              <th scope="col"><span className="sr-only">Details</span></th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.name}>
              <td data-h="Player"><b>{r.name}</b></td><td data-h="Status">{r.online ? <span className="tone-ok">● Online</span> : <span className="muted">○ Offline</span>}</td>
              <td data-h="Last seen">{r.online ? "Now" : r.tracked?.lastSeen ? when(r.tracked.lastSeen) : <span className="muted" title="The app records this only for joins it sees">Not tracked</span>}</td>
              <td data-h="Play time" className="num">{dur(r.game?.playSecs ?? r.tracked?.playSecs)}</td><td data-h="Deaths" className="num">{num(r.game?.deaths)}</td><td data-h="Blocks mined" className="num">{num(r.game?.mined)}</td>
              <td style={{ textAlign: "right" }}><button className="btn ghost sm" aria-expanded={open === r.name} onClick={() => setOpen(open === r.name ? null : r.name)}>{open === r.name ? "Close" : "Details"}<span className="sr-only"> for {r.name}</span></button></td></tr>)}
            </tbody></table></div>
          {rows.some((r) => !r.online && !r.tracked?.lastSeen) && noob && <p className="small muted">“Not tracked”: the app records last seen only for joins it sees itself{v.trackingSince ? ` (since ${when(v.trackingSince)})` : ""}. Minecraft’s own files keep play time but no last-seen date, so none is shown.</p>}
        </>}
        {sel && <div className="box stack small">
          <b>{sel.name}</b>
          <div className="row wrap" style={{ gap: 24 }}>
            <div><div className="faint">From Minecraft{sel.game?.updated ? ` (saved ${when(sel.game.updated)})` : ""}</div>
              Play time {dur(sel.game?.playSecs)} · Deaths {num(sel.game?.deaths)} · Mobs killed {num(sel.game?.mobKills)} · Players killed {num(sel.game?.playerKills)} · Blocks mined {num(sel.game?.mined)} · Distance {dist(sel.game?.distanceCm)}</div>
            <div><div className="faint">Seen by the app</div>
              {sel.tracked ? <>First seen {when(sel.tracked.firstSeen)} · Time online {dur(sel.tracked.playSecs)} · {sel.tracked.sessions.length} visit{sel.tracked.sessions.length === 1 ? "" : "s"}</> : NA}</div>
          </div>
          {sel.tracked && sel.tracked.sessions.length > 0 && <details><summary>Join history</summary><ul>{[...sel.tracked.sessions].reverse().slice(0, 20).map((x, i) => <li key={i}>{when(x.join)} → {x.leave ? when(x.leave) : "still online"}</li>)}</ul></details>}
          {sel.tracked && <div><button className="btn ghost sm" onClick={() => confirm({ title: `Delete what the app tracked for ${sel.name}?`, danger: true, action: "Delete", body: <p>Removes the app’s join history and time online for {sel.name}. Minecraft’s own statistics in the world aren’t changed.</p>, onConfirm: () => api8.del(s.id, sel.name).then(() => { setOpen(null); load(); }) })}>Delete tracked data</button></div>}
        </div>}
        {v.rows.some((r) => r.tracked) && <div><button className="btn ghost sm" onClick={() => confirm({ title: "Delete all tracked player data?", danger: true, action: "Delete all", body: <p>Removes every join history and time online the app recorded for this server, and restarts tracking. Minecraft’s own statistics aren’t changed.</p>, onConfirm: () => api8.del(s.id, null).then(load) })}>Delete all tracked data</button></div>}
        <hr />
        <div className="spread" style={{ maxWidth: 640 }}><div><b>In-game /stats</b><div className="small muted">Players see their stats in chat.</div></div>
          {v.companionSupported && (v.companionInstalled
            ? <span className="small">{v.companionCurrent ? "Added" : "Added (an update is available)"}{!v.companionCurrent && <button className="btn sm" disabled={busy || s.status !== "stopped"} onClick={install}>Update</button>}</span>
            : <button className="btn sm primary" disabled={busy} onClick={install}>Add /stats…</button>)}</div>
        {!v.companionSupported && <Line tone="info">Not available for this server: {v.companionReason}</Line>}
        {v.companionInstalled && <div className="spread" style={{ maxWidth: 640 }}><span className="small">Let players see other players’ stats (<span className="mono">/stats name</span>)</span>
          <Toggle on={v.allowOthers} onChange={(b) => api8.others(s.id, b).then(load).catch((e) => toast(errText(e), "bad"))} label="Allow viewing others" /></div>}
      </div>
    </section>
  );
}
