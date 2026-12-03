// Auto-sleep control and countdown on a server's Overview. Off by default.
import { useEffect, useState } from "react";
import { Moon } from "lucide-react";
import { api4, errText, type SleepView } from "../api";
import { useApp } from "../state";
import { poll } from "../poll";
import { Toggle, Note } from "./ui";
import type { Server } from "../data/types";

const MINUTES = [5, 10, 15, 30, 60, 120];

export function AutoSleep({ s }: { s: Server }) {
  const { toast } = useApp();
  const [v, setV] = useState<SleepView | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    let alive = true;
    const load = () => api4.sleepGet(s.id).then((x) => alive && setV(x)).catch((e) => setLoadErr(errText(e)));
    load();
    const stop = poll(() => { setNow(Date.now() / 1000); load(); }, 5000);
    return () => { alive = false; stop(); };
  }, [s.id]);
  if (!v && loadErr) return <Note tone="bad" title="Couldn’t load auto-sleep">{loadErr}</Note>;
  if (!v) return <div className="skeleton" style={{ height: 56 }} aria-label="Loading auto-sleep" />;
  const save = (n: SleepView["settings"]) => { setV({ ...v, settings: n }); api4.sleepSet(s.id, n).catch((e) => { toast(errText(e), "bad"); api4.sleepGet(s.id).then(setV); }); };
  const st = v.state;
  const left = st?.stopsAt ? Math.max(0, Math.round(st.stopsAt - now)) : null;
  const status = !v.supported ? "Not available on a proxy: Velocity doesn’t report players the same way."
    : !v.settings.enabled ? "Off. The server keeps running until you stop it."
    : s.status !== "running" ? `Stops the server after ${v.settings.minutes} minutes with nobody online.`
    : st?.paused ? `Paused: ${st.paused}. The wait starts again afterwards.`
    : left != null ? `Nobody online. Stops in ${left >= 60 ? `${Math.floor(left / 60)} min ${left % 60} s` : `${left} s`} unless someone joins.`
    : s.playersOnline > 0 ? `${s.playersOnline} online, so the server stays on.` : "Checking who is online…";
  return (
    <div className="box spread" style={{ flexWrap: "wrap", gap: 12 }} aria-live="polite">
      <div className="row" style={{ gap: 10, minWidth: 0 }}><Moon size={15} className="faint" aria-hidden />
        <div><b>Auto-sleep</b><div className="small muted">{status}</div>
          {v.settings.enabled && <div className="small faint">While it’s stopped, players can’t join until you start it again.</div>}</div></div>
      <div className="row">
        <select className="input" style={{ width: "auto", height: 28 }} aria-label="Minutes with nobody online" disabled={!v.supported} value={v.settings.minutes} onChange={(e) => save({ ...v.settings, minutes: +e.target.value })}>
          {[...new Set([...MINUTES, v.settings.minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>after {m} min</option>)}</select>
        <Toggle on={v.settings.enabled} disabled={!v.supported} onChange={(b) => save({ ...v.settings, enabled: b })} label="Auto-sleep" />
      </div>
    </div>
  );
}
