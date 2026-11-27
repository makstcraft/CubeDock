// Server list message editor: two lines, **bold** / *italic* typed, other styles from buttons,
// live preview. Saves to MiniMOTD when installed, otherwise to server.properties.
import { useEffect, useRef, useState } from "react";
import { Bold, Italic, Palette, Strikethrough, Underline, Blend } from "lucide-react";
import { api2, api3, errText, runJob } from "../api";
import { useApp } from "../state";
import { Note, Tone } from "./ui";
import { useSafetyBackup } from "./SaveProgress";
import { ServerIcon } from "../icons/serverIcons";
import { fromLegacy, fromMini, gradientAt, hexOf, isColor, LEGACY, legacyProblems, parse, toLegacy, toMini, visibleLength, type Span } from "../motd";
import type { Server } from "../data/types";

const MINIMOTD = "16vhQOQN";

function Preview({ spans }: { spans: Span[] }) {
  return <>{spans.map((p, k) => {
    const style: React.CSSProperties = { fontWeight: p.b ? 700 : undefined, fontStyle: p.i ? "italic" : undefined, textDecoration: [p.u && "underline", p.s && "line-through"].filter(Boolean).join(" ") || undefined };
    // A gradient runs across its own text, as MiniMessage does.
    if (p.grad) { const n = [...p.text].length; return <span key={k} style={style}>{[...p.text].map((ch, j) => <span key={j} style={{ color: gradientAt(p.grad![0], p.grad![1], n > 1 ? j / (n - 1) : 0) }}>{ch}</span>)}</span>; }
    return <span key={k} style={{ ...style, color: p.color ? hexOf(p.color) : undefined }}>{p.text}</span>;
  })}</>;
}

export function MotdEditor({ s }: { s: Server }) {
  const { toast, confirm, refresh } = useApp();
  const [info, setInfo] = useState<Awaited<ReturnType<typeof api3.motdInfo>> | null>(null);
  const [err, setErr] = useState("");
  const [lines, setLines] = useState<[string, string]>(["", ""]);
  const [orig, setOrig] = useState<[string, string]>(["", ""]);
  const [lost, setLost] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const progress = useSafetyBackup(s.id, busy === "Saving…");
  const [result, setResult] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [pick, setPick] = useState<null | "color" | "grad">(null);
  const [c1, setC1] = useState("gold"); const [c2, setC2] = useState("#55FFFF");
  const refs = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)];
  const [focus, setFocus] = useState(0);

  const load = () => api3.motdInfo(s.id).then((i) => {
    setInfo(i);
    let l: [string, string], lo: string[];
    if (i.mini?.lines) { const a = fromMini(i.mini.lines[0]), b = fromMini(i.mini.lines[1]); l = [a.text, b.text]; lo = [...new Set([...a.lost, ...b.lost])]; if (i.mini.count > 1) lo.push(`${i.mini.count - 1} more message${i.mini.count > 2 ? "s" : ""} that MiniMOTD picks at random (only the first is edited here)`); }
    else { const r = fromLegacy(i.legacy); l = r.lines; lo = r.lost; }
    setLines(l); setOrig(l); setLost(lo); setErr("");
  }).catch((e) => setErr(errText(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [s.id]);

  if (err) return <Note tone="bad" title="Couldn’t read the server list message">{err}</Note>;
  if (!info) return <div className="skeleton" style={{ height: 160 }} />;
  const mini = !!info.mini?.config && info.mini.enabled;
  const spans = lines.map(parse);
  const problems = mini ? [] : [...new Set(spans.flatMap(legacyProblems))];
  const dirty = lines[0] !== orig[0] || lines[1] !== orig[1];
  const proxyNoMini = s.software === "Velocity" && !mini;

  // Wrap the selected text of the focused line with markers.
  const wrap = (a: string, b = a) => {
    const el = refs[focus].current; if (!el) return;
    const [x, y] = [el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length];
    const v = el.value; const sel = v.slice(x, y) || "text";
    const nv = v.slice(0, x) + a + sel + b + v.slice(y);
    setLines((l) => (focus === 0 ? [nv, l[1]] : [l[0], nv]));
    setTimeout(() => { el.focus(); el.setSelectionRange(x + a.length, x + a.length + sel.length); }, 0);
  };
  const save = async () => {
    setBusy("Saving…"); setResult(null);
    try {
      let msg: string;
      if (mini) {
        const want: [string, string] = [toMini(spans[0]), toMini(spans[1])];
        const running = await api3.motdSetMini(s.id, want[0], want[1]);
        // Success only if MiniMOTD's file, read again, holds the new lines.
        const again = await api3.motdInfo(s.id);
        if (!again.mini?.lines || again.mini.lines[0] !== want[0] || again.mini.lines[1] !== want[1]) throw new Error("MiniMOTD’s settings file didn’t keep the new message. Nothing else was changed.");
        msg = running ? "Saved to MiniMOTD and reloaded: the server list shows it now." : "Saved to MiniMOTD. It shows from the next start.";
      } else {
        const v = spans.map(toLegacy).join("\n").replace(/\n$/, "");
        const running = await api2.propsSave(s.id, [{ key: "motd", value: v }]);
        const again = await api3.motdInfo(s.id);
        if (again.legacy !== v) throw new Error("server.properties didn’t keep the new message.");
        msg = running ? "Saved to server.properties. Restart the server to show it in the server list." : "Saved to server.properties. It shows from the next start.";
        await refresh();
      }
      setResult({ tone: "ok", text: msg }); toast(msg);
      await load();
    } catch (e) { setResult({ tone: "bad", text: `Not saved: ${e instanceof Error ? e.message : errText(e)} Your text is still here.` }); } finally { setBusy(null); }
  };
  const installMini = async () => {
    try {
      const plan = await api3.modsPlan(s.id, MINIMOTD);
      confirm({ title: "Add MiniMOTD for gradients and custom colours?", action: "Back up and install", body: <div className="stack-12">
        <p>MiniMOTD is a free plugin (MIT licence, by jpenilla) that shows your server list message with gradients and any colour. We install {plan.items[0].title} {plan.items[0].versionNumber} from Modrinth, checked with its sha512, after a backup.</p>
        <p className="muted">It loads at the next start. Until then the built-in message is shown. You can remove it any time in Plugins & mods.</p></div>,
        onConfirm: async () => { setBusy("Installing MiniMOTD…"); try { await runJob(() => api3.modsInstall(s.id, MINIMOTD)); toast("MiniMOTD installed. Save your message to use it."); await load(); } catch (e) { toast(errText(e), "bad"); } finally { setBusy(null); } } });
    } catch (e) { toast(errText(e), "bad"); }
  };
  const swatches = (val: string, set: (c: string) => void, label: string) => (
    <div className="stack" style={{ gap: 6 }}><span className="small muted">{label}</span>
      <div className="row wrap" style={{ gap: 4 }}>{Object.entries(LEGACY).map(([n, c]) => <button key={n} className="swatch" aria-pressed={val === n} title={c.label} aria-label={c.label} style={{ background: c.hex }} onClick={() => set(n)} />)}</div>
      {mini && <label className="row small" style={{ gap: 6 }}>Any colour <input type="color" value={hexOf(val)} onChange={(e) => set(e.target.value.toUpperCase())} aria-label={`${label}: any colour`} /></label>}
    </div>);

  return (
    <div className="stack-16" style={{ maxWidth: 720 }}>
      <div><h2>Server list message</h2><p className="small muted">What players see under your server’s name in Minecraft’s server list. Two lines.</p></div>
      <div className="row wrap"><span className="small">Shown with:</span>{mini ? <Tone tone="ok">MiniMOTD — gradients and any colour</Tone> : <Tone tone="idle">Minecraft’s built-in message — 16 colours, no gradients</Tone>}</div>
      {proxyNoMini && <Note tone="info">Velocity shows the message from velocity.toml or a plugin. Add MiniMOTD to edit it here.</Note>}
      {info.mini?.problem && <Note tone="warn">{info.mini.problem}</Note>}
      {info.mini && !info.mini.enabled && <Note tone="warn">MiniMOTD is installed but disabled, so the built-in message is edited. Enable it in Plugins & mods to use it.</Note>}
      {lost.length > 0 && <Note tone="warn" title="Some formatting can’t be shown in the editor">The current message uses {lost.join(", ")}. It stays as it is until you save; saving replaces it with what you see in the preview.</Note>}
      <div className="row wrap" role="toolbar" aria-label="Formatting">
        <button className="btn sm" onClick={() => wrap("**")} title="Bold (or type **text**)"><Bold size={13} />Bold</button>
        <button className="btn sm" onClick={() => wrap("*")} title="Italic (or type *text*)"><Italic size={13} />Italic</button>
        <button className="btn sm" onClick={() => wrap("__")}><Underline size={13} />Underline</button>
        <button className="btn sm" onClick={() => wrap("~~")}><Strikethrough size={13} />Strikethrough</button>
        <button className="btn sm" aria-expanded={pick === "color"} onClick={() => setPick(pick === "color" ? null : "color")}><Palette size={13} />Colour</button>
        <button className="btn sm" aria-expanded={pick === "grad"} disabled={!mini} title={mini ? undefined : "Gradients need MiniMOTD"} onClick={() => setPick(pick === "grad" ? null : "grad")}><Blend size={13} />Gradient</button>
        {!mini && <span className="small faint">Gradients need MiniMOTD.</span>}
      </div>
      {pick && <div className="box stack-12">
        {swatches(c1, setC1, pick === "grad" ? "From" : "Colour")}
        {pick === "grad" && swatches(c2, setC2, "To")}
        <div className="row"><button className="btn sm primary" disabled={!isColor(c1) || (pick === "grad" && !isColor(c2))} onClick={() => { wrap(pick === "grad" ? `{${c1}>${c2}|` : `{${c1}|`, "}"); setPick(null); }}>Apply to selected text</button><button className="btn sm" onClick={() => setPick(null)}>Close</button></div>
      </div>}
      {[0, 1].map((k) => <label key={k} className="field"><span>Line {k + 1}</span>
        <input ref={refs[k]} className="input mono" value={lines[k]} maxLength={400} onFocus={() => setFocus(k)} onChange={(e) => { const v = e.target.value.replace(/[\r\n]/g, ""); setLines((l) => (k === 0 ? [v, l[1]] : [l[0], v])); }} aria-describedby="motd-help" />
        {visibleLength(spans[k]) > 45 && <span className="hint tone-warn">About {visibleLength(spans[k])} characters: Minecraft may cut off anything past about 45.</span>}</label>)}
      <p id="motd-help" className="hint">Type **two stars** for bold and *one star* for italic. Select text, then use the buttons for the rest.</p>
      <div className="stack"><p className="eyebrow">Preview</p>
        <div className="mcpreview"><ServerIcon id={s.iconId} custom={s.iconData ?? undefined} size={48} style={{ background: "#1a1a1a" }} /><div style={{ flex: 1, minWidth: 0 }}><div className="spread"><span>{s.name}</span><span style={{ color: "#a8a8a8" }}>0/{s.playersMax}</span></div>
          <div className="motd" style={{ color: "#AAAAAA" }}><Preview spans={spans[0]} /><br /><Preview spans={spans[1]} /></div></div></div>
        <span className="small faint">Close to what Minecraft shows; its font and exact colours differ slightly.</span></div>
      {problems.length > 0 && <Note tone="warn">{problems.join(" ")}</Note>}
      <div className="row wrap">
        <button className="btn primary" disabled={!dirty || problems.length > 0 || !!busy || proxyNoMini} onClick={save}>{busy ?? "Back up and save"}</button>
        <button className="btn" disabled={!dirty || !!busy} onClick={() => setLines(orig)}>Discard changes</button>
        {!info.mini && info.plugins && <button className="btn ghost" disabled={!!busy} onClick={installMini}>Add MiniMOTD for gradients…</button>}
      </div>
      <div role="status" aria-live="polite">{busy ? <span className="small muted">{busy === "Saving…" ? progress : busy}</span>
        : result ? <Note tone={result.tone}>{result.text}</Note>
        : !dirty ? <span className="small muted">No changes to save. Edit a line above to enable saving.</span>
        : proxyNoMini ? <span className="small muted">Add MiniMOTD first: Velocity keeps its message elsewhere.</span>
        : problems.length ? <span className="small muted">Fix the warning above to save.</span> : null}</div>
    </div>
  );
}
