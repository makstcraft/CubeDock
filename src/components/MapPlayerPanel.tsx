// Player details beside the world map (Phase 3F stage 5, rearranged 2026-12). Inventory is view-only.
// Actions reuse the Players tab's commands; teleport and message go through checked backend commands.
import { useEffect, useState } from "react";
import { Ban, MessageSquare, Navigation, UserMinus, X } from "lucide-react";
import { api2, apiMap, errText, fmtDate, type PlayerAction, type PlayerDetail, type PlayerRow } from "../api";
import { agoLong, enderGrid, itemLabel, sortInventory, type PlayerMark } from "../mapView";
import { useApp } from "../state";
import type { Server } from "../data/types";

type Item = { slot: string; id: string; count: number; hasExtraData: boolean } | null;
type Icons = Record<string, string | null>;
const MODES = ["Survival", "Creative", "Adventure", "Spectator"];

function Slot({ item, icons, label }: { item: Item; icons: Icons; label?: string }) {
  if (!item) return <span className="inv-cell empty" title={label ? `${label}: empty` : undefined} />;
  const name = itemLabel(item.id);
  const ini = name.replace(/\(.*\)/, "").split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const pic = icons[item.id];
  return <span className={`inv-cell${pic ? " pic" : ""}`} title={`${label ? `${label}: ` : ""}${name}${item.count > 1 ? ` × ${item.count}` : ""}${item.hasExtraData ? " (enchanted or named)" : ""}`}>
    {pic ? <img className="inv-img" src={`data:image/png;base64,${pic}`} alt="" draggable={false} /> : <span className="inv-ini">{ini}</span>}
    {item.count > 1 && <span className="inv-count mono">{item.count}</span>}
    {item.hasExtraData && <span className="inv-extra">✦</span>}
  </span>;
}

function Grid({ items, icons, className = "" }: { items: Item[]; icons: Icons; className?: string }) {
  return <div className={`inv-grid ${className}`} aria-hidden>{items.map((it, k) => <Slot key={k} item={it} icons={icons} />)}</div>;
}

/** The same slots as text, for screen readers. */
function ItemList({ items, empty }: { items: Item[]; empty: string }) {
  const full = items.filter((x): x is NonNullable<Item> => !!x);
  if (!full.length) return <p>{empty}</p>;
  return <ul>{full.map((it, k) => <li key={k}>{itemLabel(it.id)}{it.count > 1 ? ` × ${it.count}` : ""}{it.hasExtraData ? ", enchanted or named" : ""}</li>)}</ul>;
}

/** Ten-step meter like the game's hearts and hunger bar; the number is always shown beside it. */
function Meter({ label, value, tone }: { label: string; value: number | null | undefined; tone: "bad" | "warn" }) {
  const v = value == null ? null : Math.max(0, Math.min(20, value));
  return <div className="pp-meter">
    <span className="pp-meter-l">{label}</span>
    <span className="pp-meter-bar" aria-hidden>{Array.from({ length: 10 }, (_, i) => {
      const fill = v == null ? 0 : Math.max(0, Math.min(2, v - i * 2));
      return <span key={i} className={`pp-pip tone-${tone}${fill === 2 ? " full" : fill > 0 ? " half" : ""}`} />;
    })}</span>
    <span className="mono pp-meter-v">{v == null ? "—" : `${Math.round(v * 10) / 10}/20`}</span>
  </div>;
}

/** No skins are downloaded: an original block face, coloured from the name. */
function Face({ name }: { name: string }) {
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return <span className="pp-face" style={{ ["--pp-hue" as string]: String(h % 360) }} aria-hidden>{name.slice(0, 1).toUpperCase()}</span>;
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
  const who = m.key.startsWith("off:") ? m.key.slice(4) : m.name;

  const loadRow = () => api2.players(s.id).then((d) => setRow(d.rows.find((r) => r.name.toLowerCase() === m.name.toLowerCase()) ?? null)).catch(() => setRow(null));
  useEffect(() => {
    setDetail(null); setDetailErr(""); setMsg(null); setTpTo(null);
    apiMap.playerDetail(s.id, who).then((d) => {
      setDetail(d);
      const ids = [...new Set([...d.save.inventory, ...d.save.enderChest, ...d.save.equipment].map((i) => i.id))];
      if (ids.length) apiMap.itemIcons(s.id, ids).then((r) => setIcons(r.icons)).catch(() => {});
    }).catch((e) => setDetailErr(errText(e)));
    loadRow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id, who]);

  const act = async (a: PlayerAction, ok: string) => {
    setBusy(true);
    try { const real = await api2.playerAction(s.id, m.name, a); toast(ok.replace("{n}", real)); await new Promise((r) => setTimeout(r, s.status === "running" ? 700 : 0)); await loadRow(); }
    catch (e) { toast(errText(e), "bad"); } finally { setBusy(false); }
  };
  const send = async (cmd: Parameters<typeof apiMap.playerCommand>[2], ok: string) => {
    setBusy(true);
    try { await apiMap.playerCommand(s.id, m.name, cmd); toast(ok); return true; } catch (e) { toast(errText(e), "bad"); return false; } finally { setBusy(false); }
  };
  const sendMsg = async () => { if (msg?.trim() && await send({ kind: "message", text: msg }, `Message sent to ${m.name}`)) setMsg(null); };
  const sendTp = async () => { if (tpTo && await send({ kind: "toPlayer", target: tpTo }, `${m.name} teleported to ${tpTo}`)) setTpTo(null); };

  const known = !m.key.startsWith("off:") || !!m.name && !m.name.startsWith("Unknown player");
  const inv = detail ? sortInventory(detail.save.inventory, detail.save.equipment) : null;
  const sv = detail?.save;
  const seen = m.online ? null : m.lastSeen ? agoLong(now - m.lastSeen * 1000) : null;
  const saved = detail?.savedAt ? agoLong(now - detail.savedAt * 1000) : null;
  const tpWhy = others.length ? undefined : "No other player is online";

  return (
    <aside className="map-panel" ref={(el) => { if (el && el.dataset.who !== who) { el.dataset.who = who; if (matchMedia("(max-width: 1023px)").matches) el.scrollIntoView({ block: "nearest" }); } }} aria-label={`${m.name}, player details`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); if (msg !== null) setMsg(null); else if (tpTo !== null) setTpTo(null); else onClose(); } }}>
      <header className="pp-head">
        <Face name={m.name} />
        <div className="pp-who">
          <h3 className="pp-name">{m.name}</h3>
          <p className="pp-status small">
            {m.online ? <span className="tone-ok">● Online</span> : <span className="tone-idle" title={m.lastSeen ? fmtDate(m.lastSeen) : undefined}>○ {seen ? `Last seen ${seen}` : "Offline"}</span>}
            {row?.op && <span> · Operator</span>}{row?.banned && <span className="tone-bad"> · ▲ Banned</span>}
          </p>
        </div>
        <button className="btn ghost sm icon" aria-label="Close player details" onClick={onClose} autoFocus><X size={14} /></button>
      </header>

      {!m.online && <p className="pp-offline small">Last saved position and inventory{saved && !seen ? ` · ${saved}` : ""}</p>}

      {detailErr ? <p className="small tone-bad">▲ {detailErr}</p> : !detail || !inv ? <div className="skeleton" style={{ height: 180 }} /> : <>
        <div className="pp-vitals">
          <Meter label="Health" value={sv?.health} tone="bad" />
          <Meter label="Hunger" value={sv?.food} tone="warn" />
          <p className="small muted pp-level">Level {sv?.xpLevel ?? "—"}{sv?.gameMode != null && MODES[sv.gameMode] ? ` · ${MODES[sv.gameMode]}` : ""}</p>
        </div>

        <section className="pp-inv" aria-label="Inventory">
          <div className="pp-gear" aria-hidden>{inv.gear.map((g) => <Slot key={g.label} item={g.item} icons={icons} label={g.label} />)}</div>
          <Grid items={inv.main} icons={icons} />
          <Grid items={inv.hotbar} icons={icons} className="hotbar" />
          <div className="sr-only">
            <p>Armour and off hand</p><ItemList items={inv.gear.map((g) => g.item)} empty="Nothing worn" />
            <p>Hotbar</p><ItemList items={inv.hotbar} empty="Nothing in the hotbar" />
            <p>Inventory</p><ItemList items={inv.main} empty="Nothing in the inventory" />
          </div>
          {inv.other.length > 0 && <p className="small muted">Also: {inv.other.map((o) => `${itemLabel(o.id)}${o.count > 1 ? ` × ${o.count}` : ""}`).join(", ")}</p>}
          <details className="pp-ender"><summary className="small">Ender chest ({detail.save.enderChest.length || "empty"})</summary>
            {detail.save.enderChest.length > 0 && <><Grid items={enderGrid(detail.save.enderChest)} icons={icons} /><div className="sr-only"><ItemList items={enderGrid(detail.save.enderChest)} empty="Empty" /></div></>}</details>
        </section>
      </>}

      <p className="pp-pos small">
        <span className="mono muted">{m.x === null ? "Position not known" : `${m.x}, ${m.y}, ${m.z}`} · {dimLabel(m.dim)}</span>
        {m.online && m.stale && <span className="tone-warn"> ◆ may be out of date</span>}
        {m.x !== null && <button className="linkbtn" onClick={onCentre}>Show on map</button>}
      </p>

      {m.online && (msg !== null ? (
        <form className="pp-inline" onSubmit={(e) => { e.preventDefault(); sendMsg(); }}>
          <label className="field"><span>Message to {m.name}</span>
            <input className="input" autoFocus maxLength={200} value={msg} onChange={(e) => setMsg(e.target.value)} /></label>
          <div className="row" style={{ gap: 8 }}><button className="btn primary sm" type="submit" disabled={busy || !msg.trim()}>Send message</button><button className="btn sm" type="button" onClick={() => setMsg(null)}>Cancel</button></div>
        </form>
      ) : tpTo !== null ? (
        <form className="pp-inline" onSubmit={(e) => { e.preventDefault(); sendTp(); }}>
          <label className="field"><span>Teleport {m.name} to</span>
            <select className="input" autoFocus value={tpTo} onChange={(e) => setTpTo(e.target.value)}>{others.map((o) => <option key={o} value={o}>{o}</option>)}</select></label>
          <div className="row" style={{ gap: 8 }}><button className="btn primary sm" type="submit" disabled={busy}>Teleport</button><button className="btn sm" type="button" onClick={() => setTpTo(null)}>Cancel</button></div>
        </form>
      ) : (
        <div className="row pp-main" style={{ gap: 8 }}>
          <button className="btn sm" disabled={busy} onClick={() => setMsg("")}><MessageSquare size={14} />Message</button>
          <button className="btn sm" aria-disabled={busy || !others.length || undefined} title={tpWhy} aria-describedby={tpWhy ? "pp-tp-why" : undefined}
            onClick={() => { if (!busy && others.length) setTpTo(others[0]); }}><Navigation size={14} />Teleport</button>
          {tpWhy && <span id="pp-tp-why" className="sr-only">{tpWhy}</span>}
        </div>
      ))}

      {known && <div className="row pp-danger" style={{ gap: 8 }}>
        {m.online && <button className="btn ghost sm" disabled={busy} onClick={() => act("kick", "{n} kicked. They can rejoin.")}><UserMinus size={14} />Kick</button>}
        {row?.banned ? <button className="btn ghost sm" disabled={busy} onClick={() => act("unban", "{n} unbanned")}>Unban</button>
          : <button className="btn ghost sm tone-bad" disabled={busy} onClick={() => confirm({ title: `Ban ${m.name}?`, danger: true, action: "Ban player", body: <p>{m.name} is disconnected and can’t rejoin until you unban them.</p>, onConfirm: () => { act("ban", "{n} banned"); } })}><Ban size={14} />Ban…</button>}
      </div>}
    </aside>
  );
}
