import { FolderInput, Play, Plus, Square, Wrench, Moon } from "lucide-react";
import { useApp } from "../state";
import { api, DEMO, errText } from "../api";
import { usePc } from "../App";
import { ServerIcon } from "../icons/serverIcons";
import { Address, LaterTag, Note, Seg, Status, Tip } from "../components/ui";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { CustomiseBar, LayoutGrid, useLayoutEditor } from "../components/Customise";
import { AllServers } from "../components/AllServers";
import { loadHome, move, orderServers, saveHome, type Density, type SectionDef } from "../layout";
import type { Server } from "../data/types";
import { serverMenu, useServerActions } from "../components/serverActions";
import { openMenu } from "../components/ContextMenu";

export function useStartStop() {
  const { setStatus, servers, gameReserve, demo, confirm, toast } = useApp();
  const P = usePc();
  const start = (s: Server) => {
    const used = servers.filter((x) => ["running", "starting", "restarting", "stopping"].includes(x.status) && x.id !== s.id).reduce((a, x) => a + x.ramGb, 0) + (demo.overload ? 14 : 0);
    const left = Math.round((P.totalGb - P.windowsGb - (gameReserve ? P.gameGb : 0) - used) * 10) / 10;
    const run = DEMO ? () => { setStatus(s.id, "starting"); setTimeout(() => setStatus(s.id, "running"), 1800); }
      : () => { setStatus(s.id, "starting"); api.start(s.id).catch((e) => { setStatus(s.id, "stopped"); toast(errText(e), "bad"); }); };
    if (s.ramGb > left) {
      confirm({
        title: "Starting this could slow your PC down",
        danger: true,
        action: "Start anyway",
        body: <div className="stack-12">
          <p>{s.name} needs <b>{s.ramGb} GB</b> of memory, but only <b>{Math.max(0, left)} GB</b> is free after Windows{gameReserve ? " and your Minecraft game" : ""}.</p>
          <p className="muted">If you start it anyway, Windows may freeze or a server may crash. Stop another server{DEMO ? " first, or lower this server’s memory in Performance" : " or close other programs first"}.</p>
        </div>,
        onConfirm: run,
      });
    } else run();
  };
  const stop = (s: Server) => {
    if (DEMO) { setStatus(s.id, "stopping"); toast(`Saving ${s.name} and stopping…`, "info"); setTimeout(() => setStatus(s.id, "stopped"), 1500); return; }
    api.stop(s.id).then(() => toast(`Saving ${s.name} and stopping…`, "info")).catch((e) => toast(errText(e), "bad"));
  };
  return { start, stop };
}

/** Home sections. The server list can't be hidden; crash and leftover warnings sit above and always show. */
const HOME_DEFS: SectionDef[] = [
  { id: "setup", label: "Unfinished setup" },
  { id: "tip", label: "Tip" },
  { id: "servers", label: "Server list and all-servers overview", locked: true },
  { id: "notes", label: "Notes about ports and sleep" },
];
type HomeExtra = { density: Density; order: string[]; pins: string[] };

export function Home() {
  const { servers, go, demo, draft, setDraft, loaded } = useApp();
  const saved = useMemo(() => loadHome(HOME_DEFS), []);
  const ed = useLayoutEditor<HomeExtra>(saved.slots, HOME_DEFS, (slots, e) => { saveHome({ slots, ...e }); window.dispatchEvent(new Event("si-order")); }, { density: saved.density, order: saved.order, pins: saved.pins }, { density: "comfortable", order: [], pins: [] });
  const { start, stop } = useStartStop();
  const acts = useServerActions();

  if (demo.firstLaunch || (!DEMO && loaded && servers.length === 0 && !draft)) {
    return (
      <div className="scroll"><div className="page" style={{ maxWidth: 880, margin: "0 auto" }}>
        <div className="empty" style={{ paddingTop: 72 }}>
          <div className="row" style={{ gap: 6 }}>{["oak", "brick", "pick", "cube", "wave"].map((i) => <ServerIcon key={i} id={i} size={36} />)}</div>
          <h2 style={{ fontSize: 26 }}>Host a Minecraft world on this PC</h2>
          <p style={{ maxWidth: 520 }}>Create a server, invite friends with one copied message, and get help if something goes wrong. You don’t need to know about ports or Java — we’ll set those up and explain them as we go.</p>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn primary" onClick={() => go({ name: "wizard" })}><Plus size={14} />Create your first server</button>
            <button className="btn" onClick={() => go({ name: "import" })}><FolderInput size={14} />I already have a server folder</button>
          </div>
        </div>
        <div className="grid3" style={{ marginTop: 24 }}>
          <div className="box stack"><h3>1 · Pick what you want</h3><p className="muted">Survival with friends, a creative build world, mods or minigames.</p></div>
          <div className="box stack"><h3>2 · We install it</h3><p className="muted">The right server software and Java are downloaded for you.</p></div>
          <div className="box stack"><h3>3 · Share one address</h3><p className="muted">Copy an invite. Your PC must stay on and awake while friends play.</p></div>
        </div>
      </div></div>
    );
  }

  const running = servers.filter((s) => s.status === "running");
  const ordered = orderServers(servers, ed.extra.order, ed.extra.pins);
  const x = ed.extra;
  const moveServer = (id: string, dir: -1 | 1) => { const ids = ordered.map((o) => o.id); const i = ids.indexOf(id); const next = move(ids, i, i + dir); ed.changeExtra({ ...x, order: next, pins: x.pins.filter((p) => next.includes(p)).sort((a, b) => next.indexOf(a) - next.indexOf(b)) }); ed.setSay(`${servers.find((o) => o.id === id)?.name} moved to position ${next.indexOf(id) + 1}.`); };
  const togglePin = (id: string) => { const on = x.pins.includes(id); const ids = ordered.map((o) => o.id); ed.changeExtra({ ...x, order: ids, pins: on ? x.pins.filter((p) => p !== id) : [...x.pins, id] }); ed.setSay(`${servers.find((o) => o.id === id)?.name} ${on ? "unpinned" : "pinned to the top"}.`); };
  return (
    <div className="scroll"><div className={`page stack-16 home ${x.density}`}>
      <div className="spread wrap">
        <div><h1>All servers</h1><p className="muted">{running.length} running · {servers.length} total</p></div>
        <div className="row wrap">
          <CustomiseBar ed={ed} extra={<Seg label="Layout density" value={x.density} onChange={(d: Density) => { ed.changeExtra({ ...x, density: d }); ed.setSay(`Density: ${d}.`); }} options={[{ v: "comfortable", l: "Comfortable" }, { v: "compact", l: "Compact" }]} />} />
          {!ed.editing && <>
          <button className="btn" onClick={() => go({ name: "fix" })}><Wrench size={14} />Fix a problem</button>
          <button className="btn primary" onClick={() => go({ name: "wizard" })}><Plus size={14} />Create server</button>
          </>}
        </div>
      </div>
      {!DEMO && <Leftovers />}
      {servers.some((s) => s.status === "crashed") && (() => { const c = servers.find((s) => s.status === "crashed")!; return DEMO ? (
        <Note tone="bad" title={`${c.name} crashed at 13:52`}>
          <span className="row wrap">It stopped while loading mods. <button className="btn sm" onClick={() => go({ name: "fix", id: c.id })}>Diagnose crash</button></span>
        </Note>) : (
        <Note tone="bad" title={`${c.name} crashed`}>
          <span className="row wrap"><span className="mono small">{c.crash ?? "The server stopped unexpectedly."}</span> <button className="btn sm" onClick={() => go({ name: "server", id: c.id, tab: "overview" })}>See console</button></span>
        </Note>); })()}
      {ed.editing && servers.length > 0 && <section className="panel"><div className="panel-h"><h3 id="order-h">Server order</h3><span className="small muted">Pinned servers come first, here and in the side list.</span></div>
        <ol className="lg-order" aria-labelledby="order-h">{ordered.map((o, i) => <li key={o.id} className="row wrap">
          <span className="num muted" style={{ width: 24 }}>{i + 1}</span><ServerIcon id={o.iconId} custom={o.iconData ?? undefined} size={24} /><b className="grow">{o.name}</b>
          <label className="check"><input type="checkbox" checked={x.pins.includes(o.id)} onChange={() => togglePin(o.id)} aria-label={`Pin ${o.name}`} /><span>Pinned</span></label>
          <button className="btn sm icon" aria-label={`Move ${o.name} up`} disabled={i === 0} onClick={() => moveServer(o.id, -1)}><ArrowUp size={14} aria-hidden /></button>
          <button className="btn sm icon" aria-label={`Move ${o.name} down`} disabled={i === ordered.length - 1} onClick={() => moveServer(o.id, 1)}><ArrowDown size={14} aria-hidden /></button>
        </li>)}</ol></section>}
      <LayoutGrid ed={ed} defs={HOME_DEFS} render={(id) => id === "setup" ? (draft ? <>
      {draft && <div className="box spread"><div className="row"><ServerIcon id={draft.icon} size={32} /><div><b>Finish setting up {draft.name}</b><div className="small muted">You stopped at step {draft.step + 1} of 8. Your choices are saved.</div></div></div><div className="row"><button className="btn primary" onClick={() => go({ name: "wizard" })}>Resume setup</button><button className="btn ghost" onClick={() => setDraft(null)}>Discard draft</button></div></div>}
      </> : null) : id === "tip" ? <>
      <Tip id="home-menu">Right-click a server (or press Shift+F10) for actions like Back up, Rename and Remove from list. Press Ctrl+K to search everything.</Tip>
      </> : id === "notes" ? <div className="stack">
      <p className="small muted row" style={{ gap: 6 }}><Moon size={13} aria-hidden />Servers only run while this PC is on and awake. {DEMO ? <button className="btn ghost sm" onClick={() => go({ name: "server", id: servers[0].id, tab: "performance" })}>Keep PC awake while hosting</button> : <button className="btn ghost sm" disabled title="Coming in a later version">Keep PC awake while hosting <LaterTag /></button>}</p>
      <p className="small faint">Each server gets its own port automatically (Java from 25565 up{DEMO ? ", Bedrock from 19132 up" : ""}). {DEMO ? <>Friends use the address in each server’s <b>Connect</b> tab.</> : <>Players on this PC join with the address shown. Sharing with friends arrives in a later version.</>}</p>
      </div> : id === "servers" ? !DEMO ? <AllServers servers={ordered} /> : <>
      <div className="panel" style={{ overflowX: "auto" }}>
        <table className="t">
          <thead><tr><th>Server</th><th>Status</th><th>Software</th><th className="num">Players</th><th className="num">RAM</th><th>Address (this PC)</th><th style={{ textAlign: "right" }}>Actions</th></tr></thead>
          <tbody>
            {demo.loading ? [0, 1, 2].map((i) => <tr key={i}>{[0, 1, 2, 3, 4, 5, 6].map((c) => <td key={c}><div className="skeleton" style={{ width: c === 0 ? 140 : 60 }} /></td>)}</tr>) :
            ordered.map((s) => (
              <tr key={s.id} className="clickable" onClick={() => go({ name: "server", id: s.id, tab: "overview" })} onContextMenu={DEMO ? undefined : (e) => openMenu(e, serverMenu(s, acts))}>
                <td><div className="row"><ServerIcon id={s.iconId} custom={s.iconData ?? undefined} size={32} /><div><button className="linkbtn" style={{ fontWeight: 500 }} onClick={(e) => { e.stopPropagation(); go({ name: "server", id: s.id, tab: "overview" }); }}>{s.name}</button><div className="small faint">{s.motd}</div></div></div></td>
                <td><Status s={s.status} />{s.status === "running" && <div className="small faint">up {s.uptime}</div>}</td>
                <td><div>{s.software}</div><div className="small faint mono">{s.version}</div></td>
                <td className="num">{s.status === "running" ? `${s.playersOnline} / ${s.playersMax}` : <span className="faint">— / {s.playersMax}</span>}</td>
                <td className="num">{s.ramGb} GB</td>
                <td onClick={(e) => e.stopPropagation()}><Address value={`localhost:${s.javaPort}`} /></td>
                <td style={{ textAlign: "right" }} onClick={(e) => e.stopPropagation()}>
                  {s.status === "running" ? <button className="btn sm" onClick={() => stop(s)}><Square size={12} />Stop</button>
                    : s.status === "crashed" ? (DEMO ? <button className="btn sm" onClick={() => go({ name: "fix", id: s.id })}><Wrench size={12} />Diagnose</button> : <button className="btn sm" onClick={() => start(s)}><Play size={12} />Start again</button>)
                    : s.status === "update" ? <button className="btn sm" onClick={() => go({ name: "server", id: s.id, tab: "overview" })}>Review update</button>
                    : s.status === "stopped" ? <button className="btn sm" onClick={() => start(s)}><Play size={12} />Start</button>
                    : <button className="btn sm" disabled>{s.status === "stopping" ? "Stopping…" : s.status === "installing" ? "Installing…" : s.status === "restarting" ? "Restarting…" : "Starting…"}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </> : null} />
    </div></div>
  );
}

/** Server processes left running by an earlier app session (for example after a crash). */
function Leftovers() {
  const { leftovers, setLeftovers, servers, confirm, toast } = useApp();
  const [hidden, setHidden] = useState(false);
  if (!leftovers.length || hidden) return null;
  const names = leftovers.map((l) => servers.find((s) => s.id === l.serverId)?.name ?? "a server").join(", ");
  const one = leftovers.length === 1;
  return (
    <Note tone="warn" title={`${one ? "A server is" : "Servers are"} still running from last time`}>
      <div className="stack">
        <span>CubeDock closed unexpectedly while {names} {one ? "was" : "were"} running. The app can’t send commands to {one ? "it" : "them"} or save the world first.</span>
        <div className="row">
          <button className="btn sm danger" onClick={() => confirm({
            title: "End the leftover server process?", danger: true, action: "End process",
            body: <p>It is ended immediately. Anything changed since its last automatic save (usually up to 5 minutes) may be lost. Ask players to log off first if they are still playing.</p>,
            onConfirm: async () => {
              for (const l of leftovers) { try { await api.endLeftover(l.serverId); } catch (e) { toast(errText(e), "bad"); } }
              setLeftovers(await api.leftovers().catch(() => []));
              toast("Leftover server process ended");
            },
          })}>End process…</button>
          <button className="btn sm ghost" onClick={() => setHidden(true)}>Leave it running</button>
        </div>
      </div>
    </Note>
  );
}
