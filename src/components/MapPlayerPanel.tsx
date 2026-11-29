// Player details on the world map (Phase 3F stage 5). Inventory is view-only.
// Actions reuse the Players tab's commands; teleport and message go through checked backend commands.
import { useEffect, useState } from "react";
import { Ban, Crosshair, MessageSquare, Navigation, UserMinus, X } from "lucide-react";
import { api2, apiMap, errText, fmtDate, type PlayerAction, type PlayerDetail, type PlayerRow } from "../api";
import { ago, enderGrid, itemLabel, sortInventory, type PlayerMark } from "../mapView";
import { useApp } from "../state";
import { Modal } from "./ui";
import type { Server } from "../data/types";

const NA = "Not available";

type Item = { slot: string; id: string; count: number; hasExtraData: boolean } | null;
const MODES = ["Survival", "Creative", "Adventure", "Spectator"];

/** Picture-like grid: initials + count per slot (full names are in the list under it). */
type Icons = Record<string, string | null>;

function Grid({ items, label, icons }: { items: Item[]; label: string; icons: Icons }) {
  return (
    <div className="inv-grid" aria-hidden title={label}>
      {items.map((item, k) => {
        if (!item) return <span key={k} className="inv-cell empty" />;
        const name = itemLabel(item.id);
        const ini = name.replace(/\(.*\)/, "").split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
        const pic = icons[item.id];
        return <span key={k} className={`inv-cell${pic ? " pic" : ""}`} title={`${name}${item.count > 1 ? ` × ${item.count}` : ""}${item.hasExtraData ? " ✦" : ""}`}>
          {pic ? <img className="inv-img" src={`data:image/png;base64,${pic}`} alt="" draggable={false} /> : <span className="inv-ini">{ini}</span>}
          {item.count > 1 && <span className="inv-count mono">{item.count}</span>}
          {item.hasExtraData && <span className="inv-extra">✦</span>}
        </span>;
      })}
    </div>
  );
}

/** The same slots as text: what screen readers get, and readable names for everyone. */
function ItemList({ items, offset = 0, empty = "Empty" }: { items: Item[]; offset?: number; empty?: string }) {
  const full = items.map((it, k) => [k + offset, it] as const).filter((x): x is readonly [number, NonNullable<Item>] => !!x[1]);
  if (!full.length) return <p className="small muted">{empty}</p>;
  return <ul className="inv-list small">{full.map(([k, it]) => <li key={k}><span className="muted mono">{k + 1}</span> {itemLabel(it.id)}{it.count > 1 ? ` × ${it.count}` : ""}{it.hasExtraData ? " ✦" : ""}</li>)}</ul>;
}

export function MapPlayerPanel({ s, m, now, others, onClose, onCentre, dimLabel }: {
  s: Server; m: PlayerMark; now: number; others: string[]; onClose: () => void; onCentre: () => void; dimLabel: (d: string | null) => string;
}) {
  const { toast, confirm } = useApp();
  const [detail, setDetail] = useState<PlayerDetail | null>(null);
  const [detailErr, setDetailErr] = useState("");
  const [row, setRow] = useState<PlayerRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [tpTo, setTpTo] = useState<string | null>(null);
  const [icons, setIcons] = useState<Icons>({});
  const [iconSource, setIconSource] = useState<string | null | undefined>(undefined);
  const who = m.key.startsWith("off:") ? m.key.slice(4) : m.name;
  const running = s.status === "running";

  const loadRow = () => api2.players(s.id).then((d) => setRow(d.rows.find((r) => r.name.toLowerCase() === m.name.toLowerCase()) ?? null)).catch(() => setRow(null));
  useEffect(() => {
    setDetail(null); setDetailErr("");
    apiMap.playerDetail(s.id, who).then((d) => {
      setDetail(d);
      const ids = [...new Set([...d.save.inventory, ...d.save.enderChest, ...d.save.equipment].map((i) => i.id))];
      if (ids.length) apiMap.itemIcons(s.id, ids).then((r) => { setIcons(r.icons); setIconSource(r.source); }).catch(() => setIconSource(null));
    }).catch((e) => setDetailErr(errText(e)));
    loadRow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id, who]);

  const act = async (a: PlayerAction, ok: string) => {
    setBusy(true);
    try { const real = await api2.playerAction(s.id, m.name, a); toast(ok.replace("{n}", real)); await new Promise((r) => setTimeout(r, running ? 700 : 0)); await loadRow(); }
    catch (e) { toast(errText(e), "bad"); } finally { setBusy(false); }
  };
  const send = async (cmd: Parameters<typeof apiMap.playerCommand>[2], ok: string) => {
    setBusy(true);
    try { await apiMap.playerCommand(s.id, m.name, cmd); toast(ok); return true; } catch (e) { toast(errText(e), "bad"); return false; } finally { setBusy(false); }
  };

  const known = !m.key.startsWith("off:") || !!m.name && !m.name.startsWith("Unknown player");
  const inv = detail ? sortInventory(detail.save.inventory, detail.save.equipment) : null;
  const sv = detail?.save;

  return (
    <aside className="map-panel" aria-label={`${m.name} details`} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === "Escape" && !msg && !tpTo) { e.stopPropagation(); onClose(); } }}>
      <div className="spread"><h3 className="map-panel-h">{m.name}</h3><button className="btn ghost sm icon" aria-label="Close details" onClick={onClose} autoFocus><X size={13} /></button></div>
      <dl className="map-card-dl small">
        <dt>Status</dt><dd>{m.online ? <span className="tone-ok">● Online</span> : <span className="tone-idle">○ Offline</span>}{row?.op && " · Operator"}{row?.banned && <span className="tone-bad"> · ▲ Banned</span>}</dd>
        <dt>Position</dt><dd className="mono">{m.x === null ? "Not known yet" : `X ${m.x}, Y ${m.y}, Z ${m.z}`}</dd>
        <dt>Dimension</dt><dd>{dimLabel(m.dim)}</dd>
        {m.online ? <><dt>Reported</dt><dd>{m.atMs ? ago(now - m.atMs) : "Waiting for the server"}{m.stale && m.atMs ? <span className="tone-warn"> ◆ may be out of date</span> : null}</dd></>
          : <><dt>Last seen</dt><dd title={m.lastSeen ? (m.lastSeenSource === "app" ? "CubeDock saw them leave" : "When the server last saved their file") : undefined}>{m.lastSeen ? fmtDate(m.lastSeen) : "Not known"}</dd></>}
      </dl>

      <div className="row wrap" style={{ gap: 6 }}>
        {m.x !== null && <button className="btn sm" onClick={onCentre}><Crosshair size={13} />Centre</button>}
        {m.online && <>
          <button className="btn sm" disabled={busy} onClick={() => setMsg("")}><MessageSquare size={13} />Message…</button>
          <button className="btn sm" disabled={busy || !others.length} title={others.length ? "To a place: right-click the map there" : "No other player is online"} onClick={() => setTpTo(others[0])}><Navigation size={13} />Teleport…</button>
        </>}
        {known && m.online && <button className="btn sm" disabled={busy} onClick={() => act("kick", "{n} kicked. They can rejoin.")}><UserMinus size={13} />Kick</button>}
        {known && (row?.whitelisted ? <button className="btn sm" disabled={busy} onClick={() => act("whitelistRemove", "{n} removed from the whitelist")}>Remove from whitelist</button>
          : <button className="btn sm" disabled={busy} onClick={() => act("whitelistAdd", "{n} added to the whitelist")}>Add to whitelist</button>)}
        {known && (row?.banned ? <button className="btn sm" disabled={busy} onClick={() => act("unban", "{n} unbanned")}>Unban</button>
          : <button className="btn danger sm" disabled={busy} onClick={() => confirm({ title: `Ban ${m.name}?`, danger: true, action: "Ban player", body: <p>{m.name} will be disconnected and can’t rejoin until you unban them.</p>, onConfirm: () => { act("ban", "{n} banned"); } })}><Ban size={13} />Ban…</button>)}
      </div>

      <section className="stack" aria-label="Saved inventory">
        <div className="spread"><h4 className="map-panel-sub" title={iconSource ? `Item pictures from the Minecraft ${iconSource} files on this PC` : iconSource === null ? "Item pictures appear when Minecraft Java is installed on this PC" : undefined}>Inventory</h4>
          {detail && <span className="small muted" title={m.online ? "The server saves players every few minutes, so this can be behind." : undefined}>Saved {detail.savedAt ? fmtDate(detail.savedAt) : "—"} · view only</span>}</div>
        {detailErr ? <p className="small muted">{detailErr}</p> : !detail ? <div className="skeleton" style={{ height: 80 }} /> : <>
          <p className="small row wrap" style={{ gap: "4px 12px", margin: 0 }}>
            <span>Health {sv?.health != null ? `${Math.round(sv.health * 10) / 10}/20` : NA}</span><span>Food {sv?.food != null ? `${sv.food}/20` : NA}</span>
            <span>XP {sv?.xpLevel ?? NA}</span><span>{sv?.gameMode != null ? MODES[sv.gameMode] ?? NA : NA}</span></p>
          <ul className="inv-gear">{inv!.gear.map((g) => <li key={g.label}><span className="muted small">{g.label}</span> {g.item ? <span className="small row" style={{ gap: 6 }}>{icons[g.item.id] && <img className="inv-img sm" src={`data:image/png;base64,${icons[g.item.id]}`} alt="" />}{itemLabel(g.item.id)}{g.item.hasExtraData ? " ✦" : ""}</span> : <span className="small muted">Empty</span>}</li>)}</ul>
          <Grid items={inv!.main} label="Inventory" icons={icons} />
          <Grid items={inv!.hotbar} label="Hotbar" icons={icons} />
          <div className="sr-only"><p>Hotbar</p><ItemList items={inv!.hotbar} empty="Nothing in the hotbar" /><p>Inventory</p><ItemList items={inv!.main} offset={9} empty="Nothing in the inventory" /></div>
          {inv!.other.length > 0 && <p className="small">Also carried: {inv!.other.map((o) => `${itemLabel(o.id)}${o.count > 1 ? ` × ${o.count}` : ""}`).join(", ")}</p>}
          <details><summary className="small">Ender chest{detail.save.enderChest.length ? ` (${detail.save.enderChest.length})` : " (empty)"}</summary>
            {detail.save.enderChest.length > 0 && <><Grid items={enderGrid(detail.save.enderChest)} label="Ender chest" icons={icons} /><div className="sr-only"><ItemList items={enderGrid(detail.save.enderChest)} /></div></>}</details>
          <p className="small faint" style={{ margin: 0 }}>✦ enchanted or named</p>
        </>}
      </section>

      {msg !== null && <Modal title={`Message ${m.name}`} onClose={() => setMsg(null)}
        footer={<><button className="btn" onClick={() => setMsg(null)}>Cancel</button><button className="btn primary" disabled={busy || !msg.trim()} onClick={async () => { if (await send({ kind: "message", text: msg }, `Message sent to ${m.name}`)) setMsg(null); }}>Send message</button></>}>
        <label className="field"><span>Message (only {m.name} sees it)</span><input className="input" data-autofocus maxLength={200} value={msg} onChange={(e) => setMsg(e.target.value)} onKeyDown={async (e) => { if (e.key === "Enter" && msg.trim()) { e.preventDefault(); if (await send({ kind: "message", text: msg }, `Message sent to ${m.name}`)) setMsg(null); } }} /></label>
      </Modal>}
      {tpTo !== null && <Modal title={`Teleport ${m.name}`} onClose={() => setTpTo(null)}
        footer={<><button className="btn" onClick={() => setTpTo(null)}>Cancel</button><button className="btn primary" disabled={busy} onClick={async () => { if (await send({ kind: "toPlayer", target: tpTo }, `${m.name} teleported to ${tpTo}`)) setTpTo(null); }}>Teleport</button></>}>
        <label className="field"><span>Move {m.name} to</span>
          <select className="input" data-autofocus value={tpTo} onChange={(e) => setTpTo(e.target.value)}>{others.map((o) => <option key={o} value={o}>{o}</option>)}</select></label>
      </Modal>}
    </aside>
  );
}
