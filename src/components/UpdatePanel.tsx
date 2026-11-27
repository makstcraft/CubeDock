// Safe version updater: pick a newer version, see what changes and what would break, then
// back up, update and check that it starts. Rollback restores the world from before the update.
import { useEffect, useState } from "react";
import { ArrowUpCircle, RotateCcw } from "lucide-react";
import { api5, errText, fmtBytes, runJob, type UpdateCheck, type UpdatePlan } from "../api";
import { useApp } from "../state";
import { Modal, Note } from "./ui";
import type { Server } from "../data/types";

const ago = (t: number) => new Date(t * 1000).toLocaleString();

export function UpdatePanel({ s }: { s: Server }) {
  const { toast, confirm, refresh } = useApp();
  const [plan, setPlan] = useState<UpdatePlan | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [checking, setChecking] = useState("");
  const [busy, setBusy] = useState("");
  const load = () => api5.plan(s.id).then(setPlan).catch((e) => setLoadErr(errText(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [s.id, s.status]);
  const stopped = s.status === "stopped" || s.status === "crashed";
  if (!plan && loadErr) return <Note tone="bad" title="Couldn’t load updates">{loadErr}</Note>;
  if (!plan) return <div className="skeleton" style={{ height: 56 }} aria-label="Loading updates" />;
  const rb = plan.rollback;
  const any = !!plan.sameVersion || plan.newer.length > 0;

  const pick = async (v: string) => {
    setTarget(v); setCheck(null); setChecking("Checking what changes…");
    try { setCheck(await api5.preview(s.id, v)); } catch (e) { toast(errText(e), "bad"); } finally { setChecking(""); }
  };
  const run = () => {
    if (!check) return;
    const mc = check.target.kind === "minecraft";
    confirm({ title: `Update to ${s.software} ${check.target.version}?`, action: "Back up and update", danger: mc && check.breaks.length > 0,
      body: <div className="stack-12">
        <p>A full backup of {s.name} is made first. Then the new version is installed{mc ? ", plugins and mods are updated" : ""}, and the server is started once to check it works, then stopped.</p>
        {mc && plan.hasWorld && <Note tone="warn" title="The world is upgraded">Once Minecraft {check.target.version} opens the world, older versions can’t open it safely. Roll back restores the world as it was before the update, so anything built after the update is lost.</Note>}
        {check.breaks.length > 0 && <Note tone="bad" title="These will stop working"><ul>{check.breaks.map((b) => <li key={b}>{b}</li>)}</ul></Note>}
      </div>,
      onConfirm: async () => {
        setOpen(false); setBusy("Updating…");
        try { await runJob(() => api5.run(s.id, check.target.version), (p) => setBusy(`${p.steps[p.step]}…`)); toast(`${s.name} updated and started successfully.`); }
        catch (e) { toast(errText(e), "bad"); }
        finally { setBusy(""); load(); refresh(); }
      } });
  };
  const rollback = () => rb && confirm({ title: `Roll back to ${s.software} ${rb.fromVersion}?`, action: "Roll back", danger: true,
    body: <div className="stack-12"><p>This restores the backup made on {ago(rb.at)} — world, settings, plugins and mods — and puts {s.software} {rb.fromVersion}{rb.fromLabel ? ` (${rb.fromLabel})` : ""} back.</p>
      {plan.hasWorld && <p><b>Everything that happened in the world since then is lost.</b> The current state is saved as a backup first, so it isn’t gone for good.</p>}</div>,
    onConfirm: async () => {
      setBusy("Rolling back…");
      try { await runJob(() => api5.rollback(s.id), (p) => setBusy(`${p.steps[p.step]}…`)); toast(`${s.name} is back on ${rb.fromVersion}.`); }
      catch (e) { toast(errText(e), "bad"); } finally { setBusy(""); load(); refresh(); }
    } });

  return (
    <>
      {rb && <Note tone={rb.check.startsWith("failed") ? "bad" : "info"} title={rb.check.startsWith("failed") ? "The update didn’t start" : `Updated from ${rb.fromVersion} to ${rb.toVersion}`}>
        <div className="stack">
          <span className="small">{rb.check === "ok" ? "It started successfully after the update." : rb.check.startsWith("failed") ? rb.check.slice(8) : `Start check: ${rb.check.replace(/^skipped: /, "skipped (")}${rb.check.startsWith("skipped") ? ")" : ""}.`}</span>
          <div className="row wrap">
            <button className="btn sm" disabled={!stopped || !!busy} title={!stopped ? "Stop the server first" : undefined} onClick={rollback}><RotateCcw size={12} />{busy || "Roll back…"}</button>
            <button className="btn sm" disabled={!!busy} onClick={() => api5.forget(s.id).then(load)}>Keep this version</button>
            <span className="small faint">Keep this version removes the rollback copy of the old software.</span>
          </div>
        </div></Note>}
      {!plan.supported ? null : any && !rb && <Note tone="info" title={plan.sameVersion ? `Update available: ${s.software} ${plan.sameVersion.version} ${plan.sameVersion.label ?? ""}` : `Newer ${s.software} versions available`}>
        <div className="row wrap"><span>{plan.sameVersion ? "A newer build of the same Minecraft version: players don’t need to change anything." : `Up to ${plan.newer[0]}.`}</span>
          <button className="btn sm primary" disabled={!!busy} onClick={() => { setOpen(true); const v = plan.sameVersion?.version ?? plan.newer[0]; if (v) pick(v); }}><ArrowUpCircle size={12} />{busy || "Update…"}</button></div></Note>}
      {open && <Modal title={`Update ${s.name}`} onClose={() => setOpen(false)} wide
        footer={<><button className="btn" onClick={() => setOpen(false)}>Cancel</button>
          <button className="btn primary" disabled={!check || !stopped || !!checking} title={!stopped ? "Stop the server first" : undefined} onClick={run}>Back up and update</button></>}>
        <div className="stack-12">
          <p className="small muted">Now: {s.software} {plan.currentVersion}{plan.currentLabel ? ` · ${plan.currentLabel}` : ""}. Only newer versions are offered.</p>
          <label className="field"><span>Update to</span>
            <select className="input" value={target} onChange={(e) => pick(e.target.value)}>
              {plan.sameVersion && <option value={plan.sameVersion.version}>{plan.sameVersion.version} · {plan.sameVersion.label} (same Minecraft version)</option>}
              {plan.newer.map((v) => <option key={v} value={v}>{v}{plan.hasWorld ? " (upgrades the world)" : ""}</option>)}
            </select></label>
          {!stopped && <Note tone="warn">Stop the server before updating.</Note>}
          {!plan.eula && <Note tone="info">The start check is skipped because the Minecraft EULA hasn’t been accepted for this server.</Note>}
          {checking && <span className="small muted">{checking}</span>}
          {check && <>
            <p className="small">Java {check.javaFrom === check.javaTo ? `${check.javaTo} (no change)` : `${check.javaFrom} → ${check.javaTo} (installed automatically)`} · backup up to {fmtBytes(check.backupEstimate)}{check.free != null ? ` · ${fmtBytes(check.free)} free` : ""}</p>
            {check.free != null && check.free < check.backupEstimate + 2e9 && <Note tone="bad">Not enough free disk space for the backup and the update.</Note>}
            {check.changes.length > 0 && <table className="table"><thead><tr><th>Plugin or mod</th><th>Now</th><th>After</th></tr></thead><tbody>
              {check.changes.map((c) => <tr key={c.fileName}><td>{c.title}</td><td className="num">{c.from ?? "—"}</td>
                <td>{c.action === "update" ? <span className="num">{c.to}</span> : c.action === "same" ? <span className="muted">no change</span> : c.action === "off" ? <span style={{ color: "var(--bad)" }}>turned off: no version for {check.target.version}</span> : <span style={{ color: "var(--warn)" }}>can’t be checked</span>}</td></tr>)}
            </tbody></table>}
            {check.target.kind === "minecraft" && check.changes.length === 0 && <p className="small muted">No plugins or mods to check.</p>}
          </>}
        </div>
      </Modal>}
    </>
  );
}
