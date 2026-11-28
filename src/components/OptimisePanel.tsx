// One-click "Optimise server" (Phase 3E). Shows a plan built from the server's software,
// Minecraft version, player limit, memory and this PC. Only mods from CubeDock's reviewed list,
// all server-side. Settings that change gameplay are listed separately and never ticked.
// One confirmation backs up, applies and test-starts. Undo removes only what this added.
import { useEffect, useState } from "react";
import { Gauge, RotateCcw } from "lucide-react";
import { apiOpt, errText, fmtBytes, runJob, type OptimisePlan } from "../api";
import { useApp } from "../state";
import { Modal, Note } from "./ui";
import type { Server } from "../data/types";

const gb = (mb: number) => `${(mb / 1024).toFixed(mb % 1024 ? 1 : 0)} GB`;
const STATE_TEXT: Record<string, string> = { installed: "Already installed", "no-version": "Not available for this version", conflict: "Conflicts with an installed mod", blocked: "Left out" };

export function OptimisePanel({ s }: { s: Server }) {
  const { toast, confirm, refresh } = useApp();
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<OptimisePlan | null>(null);
  const [err, setErr] = useState("");
  const [mods, setMods] = useState<string[]>([]);
  const [memory, setMemory] = useState(false);
  const [gameplay, setGameplay] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const stopped = s.status === "stopped" || s.status === "crashed";

  const load = () => {
    setErr("");
    return apiOpt.plan(s.id).then((p) => {
      setPlan(p);
      setMods(p.items.filter((i) => i.state === "add" && !i.optional).map((i) => i.projectId));
      setMemory(p.memory.change);
      setGameplay([]);
    }).catch((e) => setErr(errText(e)));
  };
  // The panel only needs the record of what was applied; the full plan is fetched on open.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [s.id]);

  const toggle = (list: string[], set: (v: string[]) => void, k: string, on: boolean) => set(on ? [...list, k] : list.filter((x) => x !== k));
  const applied = plan?.applied ?? null;
  const nothing = mods.length === 0 && !memory && gameplay.length === 0;
  const why = !stopped ? "Stop the server first." : nothing ? "Nothing is ticked." : "";

  const apply = () => {
    if (!plan || why) return;
    const names = plan.items.filter((i) => mods.includes(i.projectId)).map((i) => i.title);
    confirm({ title: `Optimise ${s.name}?`, action: "Back up and optimise",
      body: <div className="stack-12">
        <p>A full backup is made first. Then CubeDock {[names.length ? `adds ${names.join(", ")}` : "", memory ? `sets memory to ${gb(plan.memory.recommendedMb)}` : "", gameplay.length ? `changes ${gameplay.join(", ")}` : ""].filter(Boolean).join(", ")}, and starts the server once to check it works, then stops it.</p>
        <p className="small muted">If the test start fails, everything this added is taken back out.</p>
      </div>,
      onConfirm: async () => {
        setOpen(false); setBusy("Optimising…");
        try {
          await runJob(() => apiOpt.apply(s.id, { mods, memory, gameplay }), (p) => setBusy(`${p.steps[p.step]}…`));
          toast(`${s.name} is optimised. Undo is on Overview.`);
        } catch (e) { toast(errText(e), "bad"); }
        finally { setBusy(""); load(); refresh(); }
      } });
  };
  const undo = () => applied && confirm({ title: "Undo the optimisation?", action: "Undo", danger: false,
    body: <div className="stack-12"><p>This undoes only what Optimise changed: {[
      ...(applied.mods.length ? [`removes ${applied.mods.map((m) => m.title).join(", ")}`] : []),
      ...(applied.memory ? [`puts memory back to ${gb(applied.memory.before)}`] : []),
      ...applied.props.map((p) => `puts ${p.key} back to ${p.before ?? "the default"}`),
    ].join("; ")}.</p>
      <p className="small muted">The world isn’t touched, so nothing built since is lost. Anything you changed yourself since is left as it is.</p></div>,
    onConfirm: async () => {
      setBusy("Undoing…");
      try { const r = await apiOpt.undo(s.id); toast(r.kept.length ? `Undone. Left as you changed them: ${r.kept.join("; ")}.` : "Undone. Everything Optimise added was removed."); }
      catch (e) { toast(errText(e), "bad"); } finally { setBusy(""); load(); refresh(); }
    } });

  return (
    <>
      <div className="box spread wrap" aria-label="Optimise server">
        <div className="stack">
          <b>Optimise server</b>
          {applied
            ? <span className="small">Optimised {new Date(applied.appliedAt).toLocaleString()}: {[applied.mods.length ? `added ${applied.mods.map((m) => m.title).join(", ")}` : "", applied.memory ? `memory ${gb(applied.memory.before)} → ${gb(applied.memory.after)}` : "", ...applied.props.map((p) => `${p.key} ${p.before ?? "default"} → ${p.after}`)].filter(Boolean).join(" · ")}. {applied.check === "ok" ? "Test start: passed." : applied.check.startsWith("skipped") ? "Test start: skipped, the Minecraft EULA isn’t accepted for this server." : ""}</span>
            : <span className="small muted">See a plan for this server and PC. Nothing changes until you confirm.</span>}
          {err && <span className="small" style={{ color: "var(--bad)" }}>Couldn’t check: {err}</span>}
        </div>
        <div className="row wrap">
          {applied && <button className="btn sm" disabled={!stopped || !!busy} onClick={undo}><RotateCcw size={12} />Undo…</button>}
          <button className="btn sm" disabled={!!busy} onClick={() => { setOpen(true); load(); }}><Gauge size={12} />{busy || "Optimise server…"}</button>
          {applied && !stopped && <span className="small faint">Stop the server to undo.</span>}
        </div>
      </div>
      {open && <Modal title={`Optimise ${s.name}`} wide onClose={() => setOpen(false)}
        footer={<>{why && plan && <span className="small muted" style={{ marginRight: "auto" }}>Why “Back up and optimise” is off: {why}</span>}
          <button className="btn" onClick={() => setOpen(false)}>Cancel</button>
          <button className="btn primary" disabled={!plan || !!why} onClick={apply}>Back up and optimise</button></>}>
        {!plan ? (err ? <Note tone="bad" title="Couldn’t build the plan">{err}</Note> : <div className="skeleton" style={{ height: 120 }} aria-label="Checking compatible versions" />) :
        <div className="stack-16">
          <p className="small muted">{plan.software} {plan.mcVersion} · up to {plan.maxPlayers} players · this PC: {gb(plan.totalMb)} memory, {plan.cpuThreads} CPU threads. Results depend on the world and what players do: this doesn’t promise a faster server.</p>
          {!stopped && <Note tone="warn">Stop the server before optimising.</Note>}

          <section className="stack-12" aria-labelledby="opt-mods">
            <h3 id="opt-mods">Server-side mods <span className="small muted">· friends don’t need to install anything</span></h3>
            {plan.noModsReason && <Note tone="info">{plan.noModsReason}</Note>}
            {plan.items.length > 0 && <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {plan.items.map((i) => {
                const can = i.state === "add";
                return <li key={i.projectId}><label className="row" style={{ alignItems: "flex-start", gap: 10 }}>
                  <input type="checkbox" disabled={!can} checked={can && mods.includes(i.projectId)} onChange={(e) => toggle(mods, setMods, i.projectId, e.target.checked)} style={{ marginTop: 3 }} />
                  <span className="stack">
                    <span><b>{i.title}</b>{i.versionNumber && <span className="mono small faint"> {i.versionNumber}</span>}<span className="small faint"> · {i.licence}{i.size ? ` · ${fmtBytes(i.size)}` : ""}{i.optional ? " · optional, measuring tool" : ""}</span></span>
                    <span className="small">{i.does}</span>
                    {!can && <span className="small muted">{STATE_TEXT[i.state]}{i.note ? `: ${i.note}` : ""}</span>}
                  </span></label></li>;
              })}
            </ul>}
            {plan.items.length > 0 && <p className="small faint">Only mods from CubeDock’s reviewed list, each checked for {plan.software} {plan.mcVersion}, downloaded from Modrinth and verified by hash.</p>}
          </section>

          <section className="stack-12" aria-labelledby="opt-mem">
            <h3 id="opt-mem">Memory</h3>
            <label className="row" style={{ alignItems: "flex-start", gap: 10 }}>
              <input type="checkbox" disabled={!plan.memory.change} checked={memory} onChange={(e) => setMemory(e.target.checked)} style={{ marginTop: 3 }} />
              <span className="stack">
                <span>{plan.memory.change ? <>Change memory from <b>{gb(plan.memory.currentMb)}</b> to <b>{gb(plan.memory.recommendedMb)}</b></> : <>Keep <b>{gb(plan.memory.currentMb)}</b></>}</span>
                <span className="small">{plan.memory.reason}</span>
                <span className="small faint">A guideline from the software and player limit, not a measurement. More players change the memory, not the mods.</span>
              </span></label>
          </section>

          {plan.gameplay.length > 0 && <section className="stack-12" aria-labelledby="opt-game">
            <h3 id="opt-game">Settings that change gameplay <span className="small muted">· off unless you tick them</span></h3>
            <Note tone="warn">These make the server lighter, but players will notice. They’re never part of one click.</Note>
            {plan.gameplay.map((g) => <label key={g.key} className="row" style={{ alignItems: "flex-start", gap: 10 }}>
              <input type="checkbox" checked={gameplay.includes(g.key)} onChange={(e) => toggle(gameplay, setGameplay, g.key, e.target.checked)} style={{ marginTop: 3 }} />
              <span className="stack"><span>{g.label}: <span className="num">{g.current}</span> → <span className="num">{g.suggested}</span></span><span className="small">{g.effect}</span></span>
            </label>)}
          </section>}

          <section className="stack" aria-labelledby="opt-measure">
            <h3 id="opt-measure">Before and after</h3>
            <p className="small">Not available. A fair comparison needs the same world, players and activity, and CubeDock can’t make those match. {plan.items.some((i) => i.title === "spark") ? "spark (optional above) lets you measure in game with /spark tps." : "Overview shows TPS and tick time while the server runs."}</p>
          </section>
          {!plan.eula && <Note tone="info">The test start is skipped because the Minecraft EULA hasn’t been accepted for this server.</Note>}
        </div>}
      </Modal>}
    </>
  );
}
