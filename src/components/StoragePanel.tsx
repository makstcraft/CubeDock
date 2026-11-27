// Storage cleaner: real disk use, and removal of exactly what the owner ticks.
import { useState } from "react";
import { HardDrive, Trash2 } from "lucide-react";
import { api4, errText, fmtBytes, runJob, type StorageReport } from "../api";
import { useApp } from "../state";
import { Note } from "./ui";

export function StoragePanel() {
  const { toast, confirm, refresh } = useApp();
  const [r, setR] = useState<StorageReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const load = async () => { setLoading(true); try { setR(await api4.storageReport()); setSel(new Set()); } catch (e) { toast(errText(e), "bad"); } finally { setLoading(false); } };
  const chosen = r?.items.filter((i) => sel.has(i.key)) ?? [];
  const bytes = chosen.reduce((a, i) => a + i.bytes, 0);
  const clean = () => confirm({ title: `Remove ${chosen.length} item${chosen.length === 1 ? "" : "s"}?`, danger: chosen.some((i) => i.kind === "world"), action: `Remove ${fmtBytes(bytes)}`,
    body: <div className="stack-12"><ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{chosen.map((i) => <li key={i.key}>{i.label} · {fmtBytes(i.bytes)} — {i.recycle ? "to the Recycle Bin" : "deleted for good"}</li>)}</ul>
      {chosen.some((i) => i.recycle) && <p className="small muted">Worlds go to the Recycle Bin: the space is only freed when you empty it.</p>}</div>,
    onConfirm: async () => { setBusy(true); try { const freed = await runJob(() => api4.storageClean([...sel])); toast(`Freed ${fmtBytes(Number(freed ?? 0))}`); await load(); await refresh(); } catch (e) { toast(errText(e), "bad"); } finally { setBusy(false); } } });
  return (
    <section className="panel"><div className="panel-h"><h3>Storage</h3><button className="btn sm" disabled={loading || busy} onClick={load}><HardDrive size={13} />{loading ? "Checking…" : r ? "Check again" : "Check disk use"}</button></div>
      <div className="panel-b stack-12">
        {!r ? <p className="small muted">See how much space each server, its backups and the app’s downloads use, and remove what you don’t need.</p> : <>
          <p className="small">{r.free != null ? `${fmtBytes(r.free)} free on the servers drive.` : "Free space: Not available."} Java runtimes {fmtBytes(r.runtimes)} · downloads {fmtBytes(r.cache)}.</p>
          <div style={{ overflowX: "auto" }}><table className="t"><thead><tr><th>Server</th><th className="num">World</th><th className="num">Backups</th><th className="num">Logs</th><th className="num">Software</th><th className="num">Other</th><th className="num">Folder total</th></tr></thead><tbody>
            {r.servers.map((s) => <tr key={s.id}><td>{s.name}</td><td className="num">{fmtBytes(s.world)}</td><td className="num">{fmtBytes(s.backups)}</td><td className="num">{fmtBytes(s.logs)}</td><td className="num">{fmtBytes(s.software)}</td><td className="num">{fmtBytes(s.other)}</td><td className="num"><b>{fmtBytes(s.total)}</b></td></tr>)}
          </tbody></table></div>
          <p className="small muted">Backups are managed per server in its Backups tab.</p>
          {r.items.length === 0 ? <Note tone="ok">Nothing to clean up.</Note> : <>
            <p className="eyebrow">Can be removed</p>
            <div className="stack">{r.items.map((i) => <label key={i.key} className="check" title={i.blocked ?? undefined}>
              <input type="checkbox" disabled={!!i.blocked || busy} checked={sel.has(i.key)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(i.key); else n.delete(i.key); setSel(n); }} />
              <span><strong>{i.label}</strong> <span className="num">· {fmtBytes(i.bytes)}</span><br /><span className="small muted">{i.blocked ? `${i.blocked}. ` : ""}{i.detail}</span></span></label>)}</div>
            <div className="row"><button className="btn danger" disabled={!chosen.length || busy} onClick={clean}><Trash2 size={13} />{busy ? "Removing…" : chosen.length ? `Remove ${fmtBytes(bytes)}…` : "Tick what to remove"}</button><span className="small faint">Nothing is ticked for you. Unused worlds go to the Recycle Bin.</span></div>
          </>}
        </>}
      </div>
    </section>
  );
}
