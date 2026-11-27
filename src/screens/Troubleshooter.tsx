import { useEffect, useState } from "react";
import { Check, Download, Loader2, RotateCcw, Stethoscope, X, Minus } from "lucide-react";
import { useApp } from "../state";
import { checks, findings, symptoms } from "../data/content";
import { ServerIcon } from "../icons/serverIcons";
import { Modal, Note, Tone } from "../components/ui";
import type { Finding } from "../data/types";

const resultFor: Record<string, "bad" | "warn" | "ok" | "skip"> = {
  "Logs and crash reports": "bad", "Java version": "bad", "Port clashes": "bad", "Missing or conflicting mods": "bad",
  "Port forwarding": "warn", "TPS and tick time": "skip", "DNS records": "skip", "Tunnel status": "skip", "Geyser and Floodgate": "skip",
};

export function Troubleshooter({ initialId }: { initialId?: string }) {
  const { servers, toast, go, lastCheck, setLastCheck } = useApp();
  const [sid, setSid] = useState(initialId ?? servers.find((s) => s.status === "crashed")?.id ?? servers[0]?.id);
  const [symptom, setSymptom] = useState<string | null>(null);
  const [phase, setPhase] = useState<"pick" | "running" | "results">("pick");
  const [n, setN] = useState(0);
  const [fixing, setFixing] = useState<Finding | null>(null);
  const [fixed, setFixed] = useState<string[]>([]);
  const [unknown, setUnknown] = useState(false);
  const s = servers.find((x) => x.id === sid);

  useEffect(() => {
    if (phase !== "running") return;
    if (n >= checks.length) { setPhase("results"); if (s) setLastCheck({ when: "Just now", server: s.name, problems: 4 }); return; }
    const t = setTimeout(() => setN(n + 1), 180);
    return () => clearTimeout(t);
  }, [phase, n]);

  const run = (sym: string | null) => { setSymptom(sym); setN(0); setPhase("running"); setUnknown(sym === "other"); };
  const ordered = [...findings].sort((a, b) => ({ bad: 0, warn: 1, ok: 2 }[a.severity] - { bad: 0, warn: 1, ok: 2 }[b.severity]));

  return (
    <div className="scroll"><div className="page stack-16" style={{ maxWidth: 1100 }}>
      <div className="spread"><div><h1>Fix a problem</h1><p className="muted">We look at the server’s logs, settings and network to find the actual cause.</p></div>
        <label className="row"><span className="small faint">Server</span><select className="input" style={{ width: 220 }} value={sid} onChange={(e) => { setSid(e.target.value); setPhase("pick"); }}>{servers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label></div>

      {phase === "pick" && <>
        {lastCheck && <p className="small muted">Last check: {lastCheck.when} on {lastCheck.server} found {lastCheck.problems} {lastCheck.problems === 1 ? "problem" : "problems"}.</p>}
        <h3>What’s going wrong{s ? ` with ${s.name}` : ""}?</h3>
        <div className="grid3">
          {symptoms.map((x) => <button key={x.id} className="choice" onClick={() => run(x.id)}><strong>{x.label}</strong></button>)}
          <button className="choice" style={{ borderColor: "var(--accent)" }} onClick={() => run(null)}><strong className="row"><Stethoscope size={14} />Run a full check</strong><span className="small muted">All {checks.length} checks, about 30 seconds.</span></button>
        </div>
      </>}

      {phase !== "pick" && <div style={{ display: "grid", gridTemplateColumns: "260px minmax(0,1fr)", gap: 20, alignItems: "start" }}>
        <section className="panel"><div className="panel-h"><h3>Checks</h3><span className="small faint num">{Math.min(n, checks.length)}/{checks.length}</span></div>
          <ul className="stack" style={{ listStyle: "none", margin: 0, padding: 10, gap: 4 }} aria-live="polite">
            {checks.map((c, i) => { const r = resultFor[c] ?? "ok"; return <li key={c} className="row small">
              {i < n ? (r === "bad" ? <X size={13} className="tone-bad pop" /> : r === "warn" ? <span className="tone-warn pop">◆</span> : r === "skip" ? <Minus size={13} className="faint" /> : <Check size={13} className="tone-ok pop" />) : i === n ? <Loader2 size={13} className="spin tone-info" /> : <span style={{ width: 13 }} />}
              <span style={{ color: i > n ? "var(--text-3)" : undefined }}>{c}</span>{i < n && r === "skip" && <span className="faint">not used</span>}</li>; })}
          </ul></section>

        <div className="stack-12">
          {phase === "running" && <div className="row"><Loader2 size={15} className="spin tone-info" />Checking {checks[Math.min(n, checks.length - 1)].toLowerCase()}…</div>}
          {phase === "results" && !unknown && <>
            <div className="spread"><h2>{ordered.filter((f) => f.severity !== "ok" && !fixed.includes(f.id)).length} problems found, most likely cause first</h2>
              <button className="btn sm" onClick={() => run(symptom)}><RotateCcw size={12} />Run checks again</button></div>
            {ordered.map((f, i) => <div key={f.id} className="finding-in" style={{ ["--i" as string]: i }}><FindingCard f={f} rank={i + 1} fixed={fixed.includes(f.id)} onFix={() => setFixing(f)} /></div>)}
          </>}
          {phase === "results" && unknown && <>
            <Note tone="warn" title="We couldn’t find the cause">All {checks.length} checks passed or couldn’t run. The problem may be inside a plugin or in your friend’s game.</Note>
            <div className="box stack"><h3>Get help from someone else</h3><p className="muted">Export a report to share on a forum or Discord. IP addresses, tokens and personal folder paths are removed.</p>
              <pre className="code small">{`CubeDock report (sample)\nSoftware: Paper 1.21.4  Java 21\nIP: [removed]  Path: C:\\Users\\[user]\\...\nplayit token: [removed]\n…`}</pre>
              <button className="btn" style={{ justifySelf: "start" }} onClick={() => toast("Report saved to Downloads as server-report.txt (mockup)")}><Download size={13} />Export report</button></div>
          </>}
        </div>
      </div>}

      {fixing && fixing.fix.kind === "safe" && <Modal title={fixing.fix.label} onClose={() => setFixing(null)} footer={<>
        <button className="btn" onClick={() => setFixing(null)}>Cancel</button>
        <button className="btn primary" onClick={() => { setFixed([...fixed, fixing.id]); setFixing(null); toast(`${fixing.title}: fixed. Backup made and the check now passes.`); }}>Back up and apply</button></>}>
        <p>Here’s exactly what changes:</p>
        <pre className="code">{fixing.fix.preview}</pre>
        <ol className="small muted" style={{ margin: 0, paddingLeft: 18 }}><li>Back up the server</li><li>Apply the change</li><li>Re-run this check</li></ol>
      </Modal>}
      {s && phase === "results" && <p className="small faint row"><ServerIcon id={s.iconId} custom={s.iconData ?? undefined} size={16} />Results for {s.name}. <button className="btn ghost sm" onClick={() => go({ name: "server", id: s.id, tab: "overview" })}>Open server</button></p>}
    </div></div>
  );
}

function FindingCard({ f, rank, fixed, onFix }: { f: Finding; rank: number; fixed: boolean; onFix: () => void }) {
  const conf = { confirmed: <Tone tone="bad" glyph="●">Confirmed</Tone>, likely: <Tone tone="warn">Likely</Tone>, "could not check": <Tone tone="idle" glyph="?">Could not check</Tone> }[f.confidence];
  return (
    <section className="panel">
      <div className="panel-h"><div className="row"><span className="mono faint">#{rank}</span><h3>{f.title}</h3></div>{fixed ? <Tone tone="ok">Fixed — check passed</Tone> : conf}</div>
      <div className="panel-b stack-12">
        <p>{f.explain}</p>
        <details><summary className="small muted" style={{ cursor: "pointer" }}>Evidence</summary><pre className="code small" style={{ marginTop: 6 }}>{f.evidence}</pre></details>
        {!fixed && (f.fix.kind === "safe" ? <button className="btn primary sm" style={{ justifySelf: "start" }} onClick={onFix}>{f.fix.label}…</button>
          : <div className="stack"><p className="eyebrow">How to fix</p><ol style={{ margin: 0, paddingLeft: 18 }} className="stack">{f.fix.steps.map((x) => <li key={x}>{x}</li>)}</ol></div>)}
      </div>
    </section>
  );
}
