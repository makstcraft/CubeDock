// Per-server notifications: Windows alerts and an optional Discord webhook (off by default).
import { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { api7, errText, type NotifySettings } from "../api";
import { useApp } from "../state";
import { Note, Toggle } from "./ui";
import type { Server } from "../data/types";

type Ev = "joins" | "leaves" | "crashes";
const EVENTS: { k: Ev; l: string }[] = [{ k: "joins", l: "Player joins" }, { k: "leaves", l: "Player leaves" }, { k: "crashes", l: "Server crashes" }];

export function NotifyPanel({ s }: { s: Server }) {
  const { toast, confirm } = useApp();
  const [v, setV] = useState<{ settings: NotifySettings; webhookSaved: boolean } | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState("");
  const load = () => api7.get(s.id).then(setV).catch((e) => setLoadErr(errText(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [s.id]);
  if (!v && loadErr) return <Note tone="bad" title="Couldn’t load notifications">{loadErr}</Note>;
  if (!v) return <div className="skeleton" style={{ height: 56 }} aria-label="Loading notifications" />;
  const set = (n: NotifySettings) => api7.set(s.id, n).then(load).catch((e) => toast(errText(e), "bad"));
  const st = v.settings;
  const test = async (t: "windows" | "discord") => { setBusy(t); try { await api7.test(s.id, t); toast(t === "discord" ? "Test message sent to Discord." : "Test alert sent. Check the bottom-right of the screen."); } catch (e) { toast(errText(e), "bad"); } finally { setBusy(""); } };
  const events = (which: "windowsEvents" | "discordEvents", off: boolean) => <div className="row wrap">{EVENTS.map((e) =>
    <label key={e.k} className="row small"><input type="checkbox" disabled={off} checked={st[which][e.k]} onChange={(x) => set({ ...st, [which]: { ...st[which], [e.k]: x.target.checked } })} />{e.l}</label>)}</div>;

  return (
    <section className="panel"><div className="panel-h"><h3>Notifications</h3></div>
      <div className="panel-b stack-12">
        <div className="spread"><div><b>Windows alerts</b><div className="small muted">Pop-ups in the corner of the screen while CubeDock runs (also from the tray).</div></div>
          <div className="row"><button className="btn ghost sm" disabled={!!busy} onClick={() => test("windows")}><Bell size={12} />Test</button><Toggle on={st.windows} onChange={(b) => set({ ...st, windows: b })} label="Windows alerts" /></div></div>
        {events("windowsEvents", !st.windows)}
        <hr />
        <div className="spread"><div><b>Discord</b><div className="small muted">Posts a short message in a Discord channel. Off unless you add a webhook. Only names and events are sent, never addresses, and messages can’t ping anyone.</div></div>
          <Toggle on={st.discord} onChange={(b) => v.webhookSaved ? set({ ...st, discord: b }) : toast("Save a webhook first.", "bad")} label="Discord messages" /></div>
        {v.webhookSaved
          ? <div className="row wrap"><span className="small mono">Webhook saved ••••••••</span><span className="small faint">Stored in Windows Credential Manager, not in app files.</span>
              <button className="btn ghost sm" disabled={!!busy} onClick={() => test("discord")}>Send a test</button>
              <button className="btn ghost sm" onClick={() => confirm({ title: "Remove the Discord webhook?", action: "Remove", body: <p>Discord messages stop. The webhook itself stays in Discord; delete it there if you don’t need it.</p>, onConfirm: () => api7.clear(s.id).then(load) })}>Remove</button></div>
          : <form className="row wrap" onSubmit={async (e) => { e.preventDefault(); try { await api7.save(s.id, url); setUrl(""); toast("Webhook saved."); load(); } catch (x) { toast(errText(x), "bad"); } }}>
              <input className="input mono" type="password" autoComplete="off" style={{ maxWidth: 360 }} placeholder="https://discord.com/api/webhooks/…" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Discord webhook URL" />
              <button className="btn sm" type="submit" disabled={!url.trim()}>Save webhook</button>
              <span className="small faint">In Discord: channel settings → Integrations → Webhooks → Copy Webhook URL. Treat it like a password.</span></form>}
        {events("discordEvents", !st.discord)}
        {st.discord && <Note tone="info">Anyone who can read that Discord channel sees when players join and leave.</Note>}
      </div>
    </section>
  );
}
