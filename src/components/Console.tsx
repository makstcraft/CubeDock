// Server console with live log filters and command autocomplete
// (vanilla commands + commands from enabled plugins/mods, plus player names).
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, CornerDownLeft, FileWarning } from "lucide-react";
import { consoleLines, mods, players } from "../data/content";
import { modCommands, vanillaCommands, type CommandDef } from "../data/commands";
import type { Server } from "../data/types";
import { CopyBtn, Modal, Seg, Tip } from "./ui";
import { api, DEMO, errText, on, type ConsoleSession } from "../api";
import { useApp } from "../state";

type Line = { t: string; lvl: "INFO" | "WARN" | "ERROR"; msg: string; mine?: boolean };
type Sugg = { value: string; label: string; hint: string; source: string; insert: string };

const now = () => new Date().toTimeString().slice(0, 8);
const norm = (s: string) => s.replace(/^\//, "");

// Sample: which plugins/mods each server has enabled (real app: read from the server).
const modsFor = (s: Server) =>
  !DEMO ? [] :
  s.software === "NeoForge" || s.software === "Forge" ? ["create", "spark"] :
  s.software === "Vanilla" ? [] :
  mods.filter((m) => m.installed && m.enabled).map((m) => m.id).concat(s.bedrock === "running" ? ["geyser"] : []);

export function Console({ s }: { s: Server }) {
  const running = s.status === "running";
  const [filter, setFilter] = useState<"all" | "WARN" | "ERROR" | "chat">("all");
  const [lines, setLines] = useState<Line[]>(DEMO ? consoleLines : []);
  const { toast } = useApp();
  // Real console: this session's lines (or the end of logs/latest.log), then live lines.
  useEffect(() => {
    if (DEMO) return;
    let alive = true;
    api.log(s.id).then((l) => { if (alive) { setLines(l); setFollow(true); } }).catch(() => {});
    const un = on.lines((p) => { if (p.id === s.id) setLines((cur) => [...cur, ...p.lines].slice(-3000)); });
    // A new start (also a restart) begins an empty console; the old one becomes a previous session.
    const uc = on.consoleCleared((id) => { if (id === s.id) { setLines([]); setFollow(true); loadSessions(); } });
    loadSessions();
    return () => { alive = false; un.then((f) => f()); uc.then((f) => f()); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id]);
  const [sessions, setSessions] = useState<ConsoleSession[]>([]);
  const [viewing, setViewing] = useState<string>("live");
  const [old, setOld] = useState<Line[]>([]);
  const [report, setReport] = useState<string | null>(null);
  function loadSessions() { if (!DEMO) api.consoleSessions(s.id).then(setSessions).catch(() => setSessions([])); }
  useEffect(() => {
    if (viewing === "live") return;
    api.consoleSession(s.id, viewing).then((l) => { setOld(l); setFollow(true); }).catch((e) => { toast(errText(e), "bad"); setViewing("live"); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewing]);
  const viewMeta = sessions.find((x) => x.id === viewing);
  const [cmd, setCmd] = useState("");
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [hIdx, setHIdx] = useState(-1);
  const [follow, setFollow] = useState(true);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const enabled = modsFor(s);
  const commands: CommandDef[] = useMemo(() => [...vanillaCommands, ...enabled.flatMap((id) => modCommands[id] ?? [])], [enabled.join()]);
  const online = DEMO ? players.filter((p) => p.online).map((p) => p.name) : (s.players ?? []);
  const sources = [...new Set(commands.map((c) => c.source))];

  // Work out what is being typed: a command name, or an argument of a known command.
  const input = norm(cmd);
  const matched = [...commands].sort((a, b) => b.name.length - a.name.length).find((c) => input === c.name || input.startsWith(c.name + " "));
  let suggestions: Sugg[] = [];
  let usage: CommandDef | undefined = matched;
  if (!matched || input === matched.name) {
    const q = input.toLowerCase();
    suggestions = commands.filter((c) => c.name.toLowerCase().startsWith(q) && c.name !== input)
      .sort((a, b) => (a.source === "Minecraft" ? 1 : 0) - (b.source === "Minecraft" ? 1 : 0) || a.name.localeCompare(b.name))
      .slice(0, 8)
      .map((c) => ({ value: c.name, label: c.usage, hint: c.desc, source: c.source, insert: (cmd.startsWith("/") ? "/" : "") + c.name + (c.args?.length ? " " : "") }));
    if (!usage) usage = commands.find((c) => c.name.startsWith(input) && input.length > 0);
  } else {
    const rest = input.slice(matched.name.length + 1);
    const toks = rest.split(" ");
    const idx = toks.length - 1;
    const cur = toks[idx].toLowerCase();
    const spec = matched.args?.[idx];
    const pool = spec === "player" ? online : Array.isArray(spec) ? spec : [];
    const head = cmd.slice(0, cmd.length - toks[idx].length);
    suggestions = pool.filter((v) => v.toLowerCase().startsWith(cur) && v.toLowerCase() !== cur).slice(0, 8)
      .map((v) => ({ value: v, label: v, hint: spec === "player" ? "Online player" : (matched.usage.match(/[<[][^>\]]+[>\]]/g)?.[idx] ?? "value").replace(/[<>[\]]/g, "").split("|").length > 1 ? "Option" : (matched.usage.match(/[<[][^>\]]+[>\]]/g)?.[idx] ?? "value").replace(/[<>[\]]/g, ""), source: matched.source, insert: head + v + (idx + 1 < (matched.args?.length ?? 0) ? " " : "") }));
  }
  const showList = open && suggestions.length > 0 && cmd.length > 0;
  const unknown = cmd.trim() && !matched && !commands.some((c) => c.name.startsWith(input.split(" ")[0]));

  useEffect(() => { setActive(0); }, [cmd]);
  useEffect(() => { if (follow && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; }, [lines, follow, filter]);

  const accept = (sg: Sugg) => { setCmd(sg.insert); setOpen(true); inputRef.current?.focus(); };
  const send = () => {
    const text = cmd.trim();
    if (!text) return;
    if (!DEMO) {
      // The server's own output is the reply; nothing is invented here.
      api.send(s.id, text).catch((e) => toast(errText(e), "bad"));
      setHistory((h) => [text, ...h.filter((x) => x !== text)].slice(0, 30));
      setHIdx(-1); setCmd(""); setOpen(false); setFollow(true);
      return;
    }
    const def = [...commands].sort((a, b) => b.name.length - a.name.length).find((c) => norm(text) === c.name || norm(text).startsWith(c.name + " "));
    const args = def ? norm(text).slice(def.name.length).trim().split(" ") : [];
    const reply = !running ? "Server isn’t running. Start it to send commands."
      : def ? (def.reply ?? "Done.").replace(/\{(\d)\}/g, (_, n) => (Number(n) === args.length && def.args?.[Number(n) - 1] === "text" ? args.slice(Number(n) - 1).join(" ") : args[Number(n) - 1]) || (def.args?.[Number(n) - 1] === "player" ? "you" : "…"))
      : `Unknown command “${text.split(" ")[0]}”. Type a letter to see the commands this server knows.`;
    setLines((l) => [...l, { t: now(), lvl: "INFO", msg: `> ${text}`, mine: true }, { t: now(), lvl: def && running ? "INFO" : "WARN", msg: reply, mine: true }]);
    setHistory((h) => [text, ...h.filter((x) => x !== text)].slice(0, 30));
    setHIdx(-1); setCmd(""); setOpen(false); setFollow(true);
  };

  const src = viewing === "live" ? lines : old;
  const shown = src.filter((l) => filter === "all" || (filter === "chat" ? l.msg.startsWith("<") : l.lvl === filter));

  return (
    <section className="panel console-panel">
      <div className="panel-h">
        <div className="row"><h2>Console</h2><span className="small faint num">{shown.length} lines</span></div>
        <div className="row wrap">
          {!DEMO && <label className="row small" style={{ gap: 6, minWidth: 0, maxWidth: "100%", flexWrap: "nowrap" }}><span className="muted">Session</span>
            <select className="input" style={{ width: "auto", minWidth: 0, maxWidth: "100%", height: 28 }} value={viewing} onChange={(e) => setViewing(e.target.value)} aria-label="Console session">
              <option value="live">{running || s.status === "starting" || s.status === "stopping" ? "This session (live)" : "Current"}</option>
              {sessions.length > 0 && <optgroup label="Previous sessions">{sessions.map((x) => <option key={x.id} value={x.id}>{sessionLabel(x)}</option>)}</optgroup>}
            </select></label>}
          <Seg label="Filter log" value={filter} onChange={setFilter} options={[{ v: "all", l: "All" }, { v: "WARN", l: "Warnings" }, { v: "ERROR", l: "Errors" }, { v: "chat", l: "Chat" }]} />
          {!follow && <button className="btn sm" onClick={() => setFollow(true)}><ArrowDownToLine size={13} />Jump to latest</button>}
        </div>
      </div>
      <div className="console console-log" ref={logRef} role="log" aria-live="polite" aria-label="Server log"
        onScroll={(e) => { const el = e.currentTarget; setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24); }}>
        {viewing !== "live" && viewMeta && <div className="ln faint">Previous session: {sessionLabel(viewMeta)}. {viewMeta.crashed ? `It crashed${viewMeta.crash ? `: ${viewMeta.crash}` : "."}` : viewMeta.exitCode != null ? `Ended with exit code ${viewMeta.exitCode}.` : "Ended."} Only the last 3000 lines are kept here; the server’s logs folder has everything.</div>}
        {viewing === "live" && !running && <div className="ln faint">Server is {s.status}.{lines.length ? " Showing what it printed last." : DEMO ? "" : sessions.length ? " Choose a previous session above to read it." : " Nothing logged yet."}</div>}
        {shown.map((l, i) => (
          <div key={i} className={`ln ${l.mine ? "ln-new mine" : ""} lvl-${l.lvl}`}>
            <span className="faint">{l.t}</span> <span className={l.lvl === "WARN" ? "tone-warn" : l.lvl === "ERROR" ? "tone-bad" : "faint"}>{l.lvl.padEnd(5)}</span> {l.msg}
          </div>
        ))}
        {shown.length === 0 && <div className="ln faint">No {filter === "chat" ? "chat messages" : filter === "WARN" ? "warnings" : "errors"} in this log. <button className="linkbtn" style={{ color: "var(--accent)" }} onClick={() => setFilter("all")}>Show all lines</button></div>}
      </div>

      {viewing !== "live" && viewMeta && <div className="prompt-help small row wrap"><span className="muted">You’re reading an earlier session. Commands go to the live console.</span>
        {viewMeta.crashReport && <button className="btn sm" onClick={() => api.crashReport(s.id, viewMeta.crashReport!).then(setReport).catch((e) => toast(errText(e), "bad"))}><FileWarning size={13} />Open crash report</button>}
        <button className="btn sm" onClick={() => setViewing("live")}>Back to live console</button></div>}
      {report !== null && <CrashReportModal text={report} name={viewMeta?.crashReport ?? "Crash report"} onClose={() => setReport(null)} />}
      {viewing === "live" && <div style={{ padding: "0 12px" }}><Tip id="console">Type commands without the slash, for example <code className="mono">say hello</code>. Press ↑ to repeat one. Earlier runs are under Session.</Tip></div>}
      <form className="prompt" style={viewing !== "live" ? { display: "none" } : undefined} onSubmit={(e) => { e.preventDefault(); send(); }}>
        {showList && (
          <ul id="cmd-list" role="listbox" className="cmd-list" aria-label="Command suggestions">
            {suggestions.map((sg, i) => (
              <li key={sg.value + i} id={`cmd-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); accept(sg); }} onMouseEnter={() => setActive(i)}>
                <code>{sg.label}</code><span className="muted">{sg.hint}</span><span className={`src ${sg.source === "Minecraft" ? "" : "mod"}`}>{sg.source}</span>
              </li>
            ))}
            <li className="cmd-foot" aria-hidden><kbd>Tab</kbd> complete <kbd>↑</kbd><kbd>↓</kbd> choose <kbd>Esc</kbd> close</li>
          </ul>
        )}
        <span className="mono prompt-caret" aria-hidden>&gt;</span>
        <input ref={inputRef} className="prompt-input mono" value={cmd} spellCheck={false} autoComplete="off"
          placeholder={running ? (DEMO ? "Type a command — suggestions include your plugins and mods" : "Type a command — suggestions include Minecraft commands and online players") : "Start the server to send commands"}
          aria-label="Console command" role="combobox" aria-expanded={showList} aria-controls="cmd-list" aria-autocomplete="list"
          aria-activedescendant={showList ? `cmd-${active}` : undefined} aria-describedby="cmd-usage"
          onChange={(e) => { setCmd(e.target.value); setOpen(true); setHIdx(-1); }}
          onBlur={() => setTimeout(() => setOpen(false), 100)}
          onKeyDown={(e) => {
            if (showList && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length); return; }
            if (showList && e.key === "Tab") { e.preventDefault(); accept(suggestions[active]); return; }
            if (e.key === "Escape") { setOpen(false); return; }
            if (!showList && e.key === "ArrowUp" && history.length) { e.preventDefault(); const n = Math.min(history.length - 1, hIdx + 1); setHIdx(n); setCmd(history[n]); return; }
            if (!showList && e.key === "ArrowDown" && hIdx >= 0) { e.preventDefault(); const n = hIdx - 1; setHIdx(n); setCmd(n < 0 ? "" : history[n]); }
          }} />
        <button className="btn primary sm" type="submit" disabled={!cmd.trim()}><CornerDownLeft size={13} />Send</button>
      </form>
      <div id="cmd-usage" className="prompt-help small" style={viewing !== "live" ? { display: "none" } : undefined}>
        {usage ? <><code className="mono">{usage.usage}</code><span className="muted"> — {usage.desc}</span>{usage.source !== "Minecraft" && <span className="src mod">{usage.source}</span>}</>
          : unknown ? <span className="tone-warn">▲ No command starts with “{input.split(" ")[0]}”. Check the spelling, or the plugin may be disabled.</span>
          : <span className="faint">Knows {commands.length} commands from {sources.join(", ")}. <kbd>↑</kbd> repeats your last command.</span>}
      </div>
    </section>
  );
}

const fmtTime = (unix: number) => new Date(unix * 1000).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export function sessionLabel(x: ConsoleSession) {
  const mins = Math.max(0, Math.round((x.ended - x.started) / 60));
  return `${fmtTime(x.started)} · ${mins < 1 ? "under a minute" : mins < 120 ? `${mins} min` : `${Math.round(mins / 60)} h`}${x.crashed ? " · Crashed" : ""}`;
}

/** Shows a crash report's text, read from the server's crash-reports folder. */
export function CrashReportModal({ text, name, onClose }: { text: string; name: string; onClose: () => void }) {
  return (
    <Modal wide title="Crash report" onClose={onClose} footer={<><CopyBtn text={text} label="Copy report" small={false} /><button className="btn primary" onClick={onClose}>Close</button></>}>
      <div className="stack"><span className="mono small faint">crash-reports\{name}</span>
        <pre className="code" style={{ maxHeight: 420, overflow: "auto", whiteSpace: "pre-wrap" }}>{text}</pre></div>
    </Modal>
  );
}
