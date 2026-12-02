// Real (backend-connected) versions of the Players, Server settings, Files and Backups tabs.
// Markup and classes follow the approved mockup tabs in Server.tsx.
import { StatsPanel } from "../components/StatsPanel";
import { NotifyPanel } from "../components/NotifyPanel";
import { RolesPanel } from "../components/RolesPanel";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, Ban, ChevronRight, Crown, File, Folder, Lock, Plus, RefreshCw, RotateCcw, Search, Trash2, UserMinus } from "lucide-react";
import { useApp } from "../state";
import { Explain, Help, Line, Modal, Note, Term, Tip, Toggle, Tone } from "../components/ui";
import { checkPending, clearPending, loadPending, notSaved, planChanges, riskyChanges, savedMessage, savePending } from "../settingsSave";
import { Stepper } from "../components/widgets";
import { api, api2, errText, fmtBytes, fmtDate, runJob, type BackupItem, type BackupSettings, type ConfigFileRef, type FileNode, type PlayerAction, type PlayerRow, type PropEntry, type Scalar } from "../api";
import type { Server } from "../data/types";
import { openMenu, type MenuItem } from "../components/ContextMenu";
import { Copy, ExternalLink, FolderOpen, MessageSquare } from "lucide-react";
import { MotdEditor } from "../components/MotdEditor";
import { useSafetyBackup } from "../components/SaveProgress";
import { useNarrow } from "./Server";
const copyText = (t: string, toast: (m: string, tone?: "ok" | "bad" | "info") => void) => navigator.clipboard.writeText(t).then(() => toast(`Copied “${t}”`)).catch(() => toast("Couldn’t copy: Windows blocked the clipboard.", "bad"));

/** Load something for a server and reload on demand. */
function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState("");
  const reload = useCallback(() => { setErr(""); return load().then(setData).catch((e) => setErr(errText(e))); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); reload(); }, [reload]);
  return { data, err, reload };
}

const LoadErr = ({ err, retry }: { err: string; retry: () => void }) => <Note tone="bad" title="Couldn’t load this"><div className="stack"><span>{err}</span><button className="btn sm" style={{ justifySelf: "start" }} onClick={retry}>Try again</button></div></Note>;

// ---------- Players ---------------------------------------------------------------------------
export function LivePlayers({ s }: { s: Server }) {
  const { toast, confirm } = useApp();
  const { data, err, reload } = useLoad(() => api2.players(s.id), [s.id]);
  const [raw, setRaw] = useState("");
  const [fieldErr, setFieldErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [justAdded, setJustAdded] = useState<string | null>(null);
  // Online list changes with joins and leaves.
  useEffect(() => { reload(); }, [s.players?.join(","), s.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (name: string, a: PlayerAction, ok: string) => {
    setBusy(true);
    try { const real = await api2.playerAction(s.id, name, a); toast(ok.replace("{n}", real)); await new Promise((r) => setTimeout(r, data?.running ? 700 : 0)); await reload(); return real; }
    catch (e) { toast(errText(e), "bad"); return null; }
    finally { setBusy(false); }
  };
  if (err) return <LoadErr err={err} retry={reload} />;
  if (!data) return <div className="stack">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 40 }} />)}</div>;
  const wl = data.whitelistOn;
  const list: PlayerRow[] = data.rows;
  return (
    <div className="stack-16">
    <div className="split">
      <div className="stack-16">
        <div className="spread"><div className="row"><Toggle on={wl} onChange={(b) => api2.whitelistSet(s.id, b).then(() => { toast(b ? "Whitelist on" : "Whitelist off"); reload(); }).catch((e) => toast(errText(e), "bad"))} label="Whitelist" /><div><b>Whitelist {wl ? "on" : "off"}</b>{wl ? <div className="small faint">Only people on this list can join.</div> : <Line tone="warn">Anyone with your address can join.</Line>}</div></div></div>
        {!data.onlineMode && <Line tone="warn">Account checks off: anyone can join with any name, even yours.</Line>}
        <form className="row" onSubmit={async (e) => {
          e.preventDefault();
          const name = raw.trim().replace(/^@/, "");
          if (list.some((p) => p.name.toLowerCase() === name.toLowerCase() && p.whitelisted)) { setFieldErr(`${name} is already on the list.`); return; }
          if (!/^(\.[A-Za-z0-9_ ]{1,16}|[A-Za-z0-9_]{3,16})$/.test(name)) { setFieldErr("Minecraft names are 3–16 letters, numbers or _. Bedrock names start with a dot."); return; }
          setFieldErr("");
          const real = await act(name, "whitelistAdd", "{n} added to whitelist");
          if (real) { setRaw(""); setJustAdded(real); }
        }}>
          <label htmlFor="add-player" className="sr-only">Minecraft username</label>
          <input id="add-player" className="input" style={{ maxWidth: 260 }} placeholder="e.g. SamBuilds or .TomOnSwitch" value={raw} disabled={busy} onChange={(e) => { setRaw(e.target.value); setFieldErr(""); }} aria-invalid={!!fieldErr} aria-describedby={fieldErr ? "add-player-err" : "add-player-hint"} />
          <button className="btn primary" type="submit" disabled={busy}>{busy ? <RefreshCw size={13} className="spin" /> : <Plus size={13} />}Add player</button>
        </form>
        {fieldErr ? <p id="add-player-err" className="small tone-bad" role="alert">▲ {fieldErr}</p> : <Explain><p id="add-player-hint" className="hint">Java names: 3–16 letters, numbers or _. Bedrock names start with a dot{data.running ? "; add Bedrock players while the server is stopped" : ""}. Bedrock players can join once Bedrock support is added in a later version.</p></Explain>}
        <Tip id="players">Operators (op) can use admin commands like /gamemode. Only make people you trust operators. With the whitelist on, only listed players can join.</Tip>
        <div className="panel"><table className="t">
          <thead><tr><th>Player</th><th>Status</th><th>Role</th><th>On whitelist</th><th style={{ textAlign: "right" }}>Actions</th></tr></thead>
          <tbody>{list.map((p) => <tr key={p.name} className={p.name === justAdded ? "just-added" : undefined} onContextMenu={(e) => { const banIt = () => confirm({ title: `Ban ${p.name}?`, danger: true, action: "Ban player", body: <p>{p.name} will be disconnected and can’t rejoin until you unban them.</p>, onConfirm: () => { act(p.name, "ban", "{n} banned"); } }); const items: MenuItem[] = [
              { label: "Copy name", icon: <Copy size={14} />, onSelect: () => copyText(p.name, toast) },
              { sep: true },
              ...(!p.whitelisted && !p.banned ? [{ label: "Add to whitelist", onSelect: () => act(p.name, "whitelistAdd", "{n} added to whitelist"), disabled: busy }] : []),
              ...(p.whitelisted ? [{ label: "Remove from whitelist", onSelect: () => act(p.name, "whitelistRemove", "{n} removed from whitelist"), disabled: busy }] : []),
              ...(!p.banned ? [{ label: p.op ? "Remove op" : "Make op", icon: <Crown size={14} />, onSelect: () => act(p.name, p.op ? "deop" : "op", p.op ? "{n} is no longer an operator" : "{n} is now an operator"), disabled: busy }] : []),
              ...(p.online ? [{ label: "Kick", icon: <UserMinus size={14} />, onSelect: () => act(p.name, "kick", "{n} kicked. They can rejoin."), disabled: busy }] : []),
              { sep: true },
              p.banned ? { label: "Unban", onSelect: () => act(p.name, "unban", "{n} unbanned"), disabled: busy } : { label: "Ban…", icon: <Ban size={14} />, danger: true, onSelect: banIt, disabled: busy },
            ]; openMenu(e, items); }}>
            <td><b>{p.name}</b> <span className="tag">{p.platform}</span></td>
            <td>{p.banned ? <Tone tone="bad" glyph="⛔">Banned</Tone> : p.online ? <Tone tone="ok">Online</Tone> : <Tone tone="idle">Offline</Tone>}</td>
            <td>{p.op ? <span className="row" style={{ gap: 4 }}><Crown size={13} className="tone-warn" /><Term tip="Operators can use admin commands like /gamemode and /ban.">Operator</Term></span> : <span className="muted">Player</span>}</td>
            <td>{p.whitelisted ? "Yes" : <span className="muted">No</span>}</td>
            <td><div className="row" style={{ justifyContent: "flex-end" }}>
              {!p.whitelisted && !p.banned && <button className="btn sm" disabled={busy} onClick={() => act(p.name, "whitelistAdd", "{n} added to whitelist")}>Add to whitelist</button>}
              {p.whitelisted && <button className="btn ghost sm" disabled={busy} onClick={() => act(p.name, "whitelistRemove", "{n} removed from whitelist")}>Remove</button>}
              {!p.banned && <button className="btn sm" disabled={busy} onClick={() => act(p.name, p.op ? "deop" : "op", p.op ? "{n} is no longer an operator" : "{n} is now an operator")}>{p.op ? "Remove op" : "Make op"}</button>}
              {p.online && <button className="btn sm" disabled={busy} onClick={() => act(p.name, "kick", "{n} kicked. They can rejoin.")}><UserMinus size={12} />Kick</button>}
              {p.banned ? <button className="btn sm" disabled={busy} onClick={() => act(p.name, "unban", "{n} unbanned")}>Unban</button>
                : <button className="btn danger sm" disabled={busy} onClick={() => confirm({ title: `Ban ${p.name}?`, danger: true, action: "Ban player", body: <p>{p.name} will be disconnected and can’t rejoin until you unban them.</p>, onConfirm: () => { act(p.name, "ban", "{n} banned"); } })}><Ban size={12} />Ban</button>}
            </div></td>
          </tr>)}
          {list.length === 0 && <tr><td colSpan={5}><p className="muted" style={{ margin: 0, padding: "12px 0" }}>No players yet. Add the people who should be able to join.</p></td></tr>}
          </tbody>
        </table></div>
        <Explain><p className="small faint">{data.running ? "Changes are sent to the running server." : "The server is stopped, so the lists are edited directly."} Names are checked with Mojang (Java) or Xbox via GeyserMC (Bedrock).</p></Explain>
      </div>
      <Explain><aside className="box stack small"><h3>Who can do what</h3><p className="muted"><b>Whitelist</b>: the guest list. Only these names can join.</p><p className="muted"><b>Operator</b>: a player with admin commands. Give this only to people you trust.</p><p className="muted"><b>Kick</b> removes someone now; they can rejoin. <b>Ban</b> keeps them out.</p></aside></Explain>
    </div>
    <RolesPanel s={s} names={(data.rows ?? []).map((p) => p.name)} />
    <StatsPanel s={s} />
    <NotifyPanel s={s} />
    </div>
  );
}

// ---------- Server settings ----------------------------------------------------------------
export function LiveConfig({ s }: { s: Server }) {
  const { toast } = useApp();
  const files = useLoad(() => api2.configFiles(s.id), [s.id]);
  const [file, setFile] = useState<string>(s.software === "Velocity" ? "__motd__" : "server.properties");
  const list: ConfigFileRef[] = [{ path: "server.properties", format: "properties" }, ...(files.data ?? []).filter((f) => f.path !== "server.properties")];
  const narrow = useNarrow(1000);
  return (
    <div className={narrow ? "stack-16" : "cfg-grid"}>
      {narrow ? <label className="field cfg-pick"><span>File</span>
        <select className="input" value={file} onChange={(e) => setFile(e.target.value)}>
          <option value="__motd__">Server list message</option>
          {list.map((f) => <option key={f.path} value={f.path}>{f.path}</option>)}
        </select>{files.err && <span className="small tone-bad">▲ {files.err}</span>}</label> :
      <nav className="stack" aria-label="Config files" style={{ alignContent: "start" }}>
        <button className="navbtn" aria-current={file === "__motd__"} onClick={() => setFile("__motd__")}><MessageSquare size={14} /><span>Server list message</span></button>
        <p className="eyebrow">Files</p>
        {list.map((f) => <button key={f.path} className="navbtn" aria-current={file === f.path} onClick={() => setFile(f.path)} title={f.path}><File size={14} /><span>{f.path.split("/").map((part, i, a) => <span key={i}>{part}{i < a.length - 1 ? "/" : ""}<wbr /></span>)}</span></button>)}
        {files.err && <p className="small tone-bad">▲ {files.err}</p>}
      </nav>}
      {file === "__motd__" ? <MotdEditor s={s} /> : file === "server.properties" ? <PropsEditor s={s} toast={toast} /> : <OtherConfig key={file} s={s} path={file} />}
    </div>
  );
}

function PropsEditor({ s, toast }: { s: Server; toast: ReturnType<typeof useApp>["toast"] }) {
  const { confirm, go } = useApp();
  const { data, err, reload } = useLoad(() => api2.propsGet(s.id), [s.id]);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [viewing, setViewing] = useState(false);
  const [saving, setSaving] = useState(false);
  // Result of the last save, shown beside the button (and announced), not only as a toast.
  const [result, setResult] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const progress = useSafetyBackup(s.id, saving);
  useEffect(() => { if (data) setVals(Object.fromEntries(data.entries.map((e) => [e.key, e.value]))); }, [data]);
  if (err) return <LoadErr err={err} retry={reload} />;
  if (!data) return <div className="stack" aria-busy="true" aria-label="Loading settings">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 44 }} />)}</div>;
  const entries = data.entries;
  const changes = planChanges(entries, vals);
  const order = ["General", "Gameplay", "Access", "World", "Performance", "Network", "Other"];
  const groups = order.filter((g) => entries.some((e) => e.group === g));
  const filtered = entries.filter((c) => (c.label + c.key + c.help).toLowerCase().includes(q.toLowerCase()));
  const doSave = async () => {
    const sent = changes;
    setSaving(true); setResult(null); setViewing(false);
    try {
      const running = await api2.propsSave(s.id, sent.map((c) => ({ key: c.key, value: c.to })));
      // Success only when the file, read again, really holds every new value.
      const fresh = await api2.propsGet(s.id);
      const missing = notSaved(sent, fresh.entries);
      if (missing.length) {
        setResult({ tone: "bad", text: `The file didn’t keep ${missing.map((m) => m.label).join(", ")}. Your edits are still here; try again${running ? " after stopping the server" : ""}.` });
        return;
      }
      if (running) savePending(s.id, sent);
      const msg = savedMessage("server.properties", sent, running);
      setResult({ tone: "ok", text: msg }); toast(msg);
      await reload();
    } catch (e) {
      // Edits stay in the form; the reason is shown next to the button.
      setResult({ tone: "bad", text: `Not saved: ${errText(e)}` });
    } finally { setSaving(false); }
  };
  const save = () => {
    const risky = riskyChanges(changes);
    if (!risky.length) { void doSave(); return; }
    confirm({ title: "Save these safety changes?", action: "Save changes", danger: risky.some((r) => r.key === "online-mode"),
      body: <div className="stack-12">{risky.map((r) => <p key={r.key}><b>{r.label}</b>: {r.from} → {r.to}. {r.key === "online-mode" ? "Anyone could join as any name, including yours. Only for a proxy setup." : r.key === "white-list" ? "Anyone who knows the address can join." : "Friends must use the new port in the address."}</p>)}<p className="muted">A backup is made first.</p></div>,
      onConfirm: () => { void doSave(); } });
  };
  return (
    <div className="stack-16">
      <LostEdits s={s} onApply={(v) => { setVals({ ...vals, ...v }); setResult(null); }} />
      {data.running && <Line tone="info" help={<Help label="Why changes wait for a restart">The server reads this file only when it starts. Until it restarts, in-game commands such as /difficulty can write their values back over this file.</Help>}>Applies after a restart.</Line>}
      <div className="spread wrap cfg-bar">
        <div className="addr" style={{ background: "var(--raised)", width: 320, maxWidth: "100%" }}><Search size={13} aria-hidden /><input aria-label="Search settings" placeholder="Search settings…" value={q} onChange={(e) => setQ(e.target.value)} style={{ border: 0, background: "none", outline: "none", height: 24, flex: 1 }} /></div>
        <div className="row wrap">
          <span className="small muted" aria-live="polite">{changes.length ? `${changes.length} unsaved ${changes.length === 1 ? "change" : "changes"}` : "No unsaved changes"}</span>
          {changes.length > 0 && <button className="linkbtn" onClick={() => setViewing(true)}>View changes</button>}
          <button className="btn" disabled={!changes.length || saving} onClick={() => { setVals(Object.fromEntries(entries.map((c) => [c.key, c.value]))); setResult(null); }}>Discard changes</button>
          <button className="btn primary" disabled={!changes.length || saving} aria-busy={saving} onClick={save}>{saving ? "Saving…" : "Save changes"}</button>
        </div>
      </div>
      <div role="status" aria-live="polite">{saving ? <span className="small muted">{progress}</span>
        : result && <Note tone={result.tone}>{result.text}</Note>}</div>
      {groups.map((g) => { const items = filtered.filter((c) => c.group === g); if (!items.length) return null; return (
        <section key={g} className="panel"><div className="panel-h"><h3>{g}</h3>{g === "Other" && <Explain><span className="small faint">No explanations for these. Unknown settings are kept as they are.</span></Explain>}</div>
          {items.map((c) => <div key={c.key} className="spread" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)", alignItems: "flex-start", flexWrap: "wrap" }}>
            <div className="grow" style={{ minWidth: 220 }}><div className="row wrap"><b>{c.label}</b>{data.running && c.restart && <span className="tag">Restart needed</span>}{vals[c.key] !== c.value && <span className="tag accent">Changed</span>}</div>
              <div className="small muted">{c.help}</div><div className="small faint mono">{c.key}{c.default !== null ? ` · default ${c.default === "" ? "(empty)" : c.default}` : ""}</div>
              {c.key === "online-mode" && vals[c.key] === "false" && <div style={{ marginTop: 6 }}><Note tone="bad">Anyone could join as any name, including yours. Only turn this off for a proxy setup.</Note></div>}
              {c.key === "level-seed" && <div className="small muted" style={{ marginTop: 4 }}>Changing the seed doesn’t change a world that already exists. To play on a new seed, make a new world: your current one is kept. <button className="linkbtn" onClick={() => go({ name: "server", id: s.id, tab: "worlds" })}>Make a new world in Worlds</button></div>}
              {c.key === "white-list" && vals[c.key] !== c.value && <div className="small faint" style={{ marginTop: 4 }}>Tip: the Players tab turns the whitelist on without a restart.</div>}</div>
            <div style={{ width: 240, maxWidth: "100%", flex: "none" }}><PropControl c={c} v={vals[c.key] ?? c.value} set={(v) => setVals({ ...vals, [c.key]: v })} /></div>
          </div>)}
        </section>); })}
      {filtered.length === 0 && <div className="empty"><h2>No settings match “{q}”</h2></div>}
      {viewing && <Modal title="Unsaved changes to server.properties" onClose={() => setViewing(false)}
        footer={<><button className="btn" onClick={() => setViewing(false)}>Keep editing</button><button className="btn primary" disabled={saving} onClick={save}>Save changes</button></>}>
        <div className="diff">{changes.map((c) => <div key={c.key}><div className="del">- {c.key}={c.from}</div><div className="add">+ {c.key}={c.to}</div></div>)}</div>
        <p className="small muted">A backup is made first (you can turn that off in Backups). Other lines and comments stay exactly as they are.{data.running ? " The server must restart to use the new values." : ""}</p>
      </Modal>}
    </div>
  );
}

function PropControl({ c, v, set }: { c: PropEntry; v: string; set: (v: string) => void }) {
  if (c.control === "secret") return <SecretInput label={c.label} v={v} set={set} />;
  if (c.control === "toggle") return <label className="check"><input type="checkbox" checked={v === "true"} onChange={(e) => set(e.target.checked ? "true" : "false")} aria-label={c.label} /><span>{v === "true" ? "On" : "Off"}</span></label>;
  if (c.control === "select") return <select className="input" value={v} onChange={(e) => set(e.target.value)} aria-label={c.label}>{(c.options.includes(v) ? c.options : [v, ...c.options]).map((o) => <option key={o}>{o}</option>)}</select>;
  if (c.control === "number" && c.min !== null && c.max !== null && c.max - c.min <= 2000) return <Stepper value={Number(v) || 0} onChange={(n) => set(String(n))} min={c.min} max={c.max} label={c.label} />;
  return <input className="input" value={v} onChange={(e) => set(e.target.value)} aria-label={c.label} inputMode={c.control === "number" ? "numeric" : undefined} />;
}

function OtherConfig({ s, path }: { s: Server; path: string }) {
  const { toast } = useApp();
  const { data, err, reload } = useLoad(() => api2.configRead(s.id, path), [s.id, path]);
  const [raw, setRaw] = useState("");
  const [vals, setVals] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);
  const [res, setRes] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const progress = useSafetyBackup(s.id, saving);
  useEffect(() => { if (data) { setRaw(data.text); setVals({}); } }, [data]);
  if (err) return <LoadErr err={err} retry={reload} />;
  if (!data) return <div className="skeleton" style={{ height: 200 }} />;
  const changed = Object.entries(vals).filter(([l, v]) => data.scalars.find((x) => x.line === +l)?.value !== v);
  const saveWith = async (write: () => Promise<void>) => {
    setSaving(true); setRes(null);
    try { await write(); const msg = `Saved ${path} (backup made). Restart the server to use it.`; setRes({ tone: "ok", text: msg }); toast(msg); await reload(); }
    catch (e) { setRes({ tone: "bad", text: `Not saved: ${errText(e)} Your edits are still here.` }); } finally { setSaving(false); }
  };
  const saveGenerated = () => saveWith(() => api2.configSetValues(s.id, path, changed.map(([l, v]) => [+l, v])));
  const saveRaw = () => saveWith(() => api2.configSaveRaw(s.id, path, raw));
  const sc: Scalar[] = data.scalars;
  return (
    <div className="stack-16">
      <Note tone="info" title="We don’t know this file’s layout">{sc.length ? "We generated controls for values whose type is clear. Everything else stays in the raw editor." : "No values with a clear type were found, so this file is edited as text."} Comments and unknown keys are never removed.</Note>
      <div role="status" aria-live="polite">{saving ? <span className="small muted">{progress}</span> : res && <Note tone={res.tone}>{res.text}</Note>}</div>
      {sc.length > 0 && <section className="panel"><div className="panel-h"><h3>Generated controls</h3><div className="row"><span className="small faint">{changed.length} change{changed.length === 1 ? "" : "s"}</span><button className="btn primary sm" disabled={!changed.length || saving} onClick={saveGenerated}>Save changes</button></div></div>
        <div className="panel-b stack-12" style={{ maxHeight: 420, overflow: "auto" }}>
          {sc.map((x) => { const v = vals[x.line] ?? x.value; return (
            <div key={x.line} className="spread" style={{ alignItems: "flex-start" }}>
              <div className="grow"><span className="mono small">{x.path}</span>{x.comment && <div className="small faint">{x.comment}</div>}</div>
              {x.kind === "bool" ? <label className="check"><input type="checkbox" checked={v === "true"} onChange={(e) => setVals({ ...vals, [x.line]: e.target.checked ? "true" : "false" })} aria-label={x.path} /><span>{v === "true" ? "true" : "false"}</span></label>
                : <input className="input" style={{ width: 140 }} value={v} inputMode="decimal" aria-label={x.path} onChange={(e) => setVals({ ...vals, [x.line]: e.target.value })} />}
            </div>); })}
        </div></section>}
      <section className="panel"><div className="panel-h"><h3>Raw editor</h3><span className="small faint">{path}</span></div><div className="panel-b">
        <textarea className="input mono" rows={16} value={raw} onChange={(e) => setRaw(e.target.value)} spellCheck={false} aria-label="Raw config" />
        <div className="row" style={{ marginTop: 8 }}><button className="btn primary" disabled={raw === data.text || saving} onClick={saveRaw}>Save file</button><span className="small faint">Syntax is checked before saving{data.format === "yaml" || data.format === "toml" || data.format === "json" ? "" : " (not available for this file type)"}.</span></div>
      </div></section>
    </div>
  );
}

// ---------- Files ----------------------------------------------------------------------------
export function LiveFiles({ s }: { s: Server }) {
  const { toast, confirm } = useApp();
  const [path, setPath] = useState<string[]>([]);
  const rel = path.join("/");
  const { data, err, reload } = useLoad(() => api2.filesList(s.id, rel), [s.id, rel]);
  const [open, setOpen] = useState<string | null>(null);
  const [file, setFile] = useState<{ text: string | null; orig: string; binary: boolean; tooBig: boolean } | null>(null);
  const openFile = (p: string) => { setOpen(p); setFile(null); api2.fileRead(s.id, p).then((f) => setFile({ text: f.text, orig: f.text ?? "", binary: f.binary, tooBig: f.tooBig })).catch((e) => { toast(errText(e), "bad"); setOpen(null); }); };
  const folderName = s.folder.split(/[\\/]/).pop();
  return (
    <div style={{ display: "grid", gridTemplateColumns: open ? "minmax(0,1fr) minmax(0,1.2fr)" : "1fr", gap: 16 }}>
      <div className="panel">
        <div className="panel-h"><div className="row small mono"><button className="btn ghost sm" onClick={() => setPath([])}>{folderName}</button>{path.map((p, i) => <span key={i} className="row"><ChevronRight size={12} /><button className="btn ghost sm" onClick={() => setPath(path.slice(0, i + 1))}>{p}</button></span>)}</div>
          <button className="btn sm" onClick={() => api.openFolder(s.id).catch((e) => toast(errText(e), "bad"))}>Show in Explorer</button></div>
        {err ? <div className="panel-b"><LoadErr err={err} retry={reload} /></div> : !data ? <div className="panel-b stack">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 28 }} />)}</div> :
        <table className="t"><thead><tr><th>Name</th><th className="num">Size</th><th>Modified</th><th /></tr></thead><tbody>
          {data.map((f: FileNode) => { const p = rel ? `${rel}/${f.name}` : f.name; const go = () => f.link ? toast("This is a link to somewhere else, so it isn’t opened here.", "info") : f.kind === "dir" ? setPath([...path, f.name]) : openFile(p); return (
          <tr key={f.name} className="clickable" onClick={go} onContextMenu={(e) => openMenu(e, [
            { label: f.kind === "dir" ? "Open folder" : "Open", icon: <FolderOpen size={14} />, onSelect: go, disabled: !!f.link, hint: f.link ? "Links aren’t opened here" : undefined },
            { label: "Copy name", icon: <Copy size={14} />, onSelect: () => copyText(f.name, toast) },
            { label: "Copy path", onSelect: () => copyText(p, toast) },
            { label: "Show server folder in Explorer", icon: <ExternalLink size={14} />, onSelect: () => api.openFolder(s.id).catch((er) => toast(errText(er), "bad")) },
            { sep: true },
            f.protected ? { label: "Delete", icon: <Lock size={14} />, onSelect: () => {}, disabled: true, hint: "Protected" }
              : { label: "Move to Recycle Bin…", icon: <Trash2 size={14} />, danger: true, onSelect: () => confirm({ title: `Delete ${f.name}?`, danger: true, action: "Move to Recycle Bin", body: <p>It goes to the Windows Recycle Bin, so you can get it back.{s.status === "running" ? " The server is running; deleting files it uses can cause errors." : ""}</p>, onConfirm: () => api2.fileDelete(s.id, p).then(() => { toast(`${f.name} moved to Recycle Bin`); if (open === p) setOpen(null); reload(); }).catch((er) => toast(errText(er), "bad")) }) },
          ])}>
            <td><span className="row">{f.kind === "dir" ? <Folder size={14} className="tone-warn" aria-hidden /> : <File size={14} className="faint" aria-hidden />}<button className="linkbtn" onClick={(e) => { e.stopPropagation(); go(); }}>{f.name}{f.kind === "dir" && <span className="sr-only"> (folder)</span>}</button>{f.protected && <span title="Protected: deleting this would break the server"><Lock size={12} className="faint" /></span>}{f.link && <span className="tag">link</span>}</span></td>
            <td className="muted num">{f.size != null ? fmtBytes(f.size) : "—"}</td><td className="muted">{f.modified ? fmtDate(f.modified) : "—"}</td>
            <td onClick={(e) => e.stopPropagation()}>{!f.protected && <button className="btn ghost sm icon" aria-label={`Delete ${f.name}`} onClick={() => confirm({ title: `Delete ${f.name}?`, danger: true, action: "Move to Recycle Bin", body: <p>It goes to the Windows Recycle Bin, so you can get it back.{s.status === "running" ? " The server is running; deleting files it uses can cause errors." : ""}</p>, onConfirm: () => api2.fileDelete(s.id, p).then(() => { toast(`${f.name} moved to Recycle Bin`); if (open === p) setOpen(null); reload(); }).catch((e) => toast(errText(e), "bad")) })}><Trash2 size={13} /></button>}</td>
          </tr>); })}
          {data.length === 0 && <tr><td colSpan={4}><div className="empty"><p>This folder is empty. Files the server creates will appear here.</p>{path.length > 0 && <button className="btn sm" onClick={() => setPath(path.slice(0, -1))}>Go up a folder</button>}</div></td></tr>}
        </tbody></table>}
      </div>
      {open && <div className="panel"><div className="panel-h"><span className="mono">{open}</span><div className="row"><button className="btn sm" onClick={() => setOpen(null)}>Close</button></div></div>
        <div className="panel-b stack">
          {!file ? <div className="skeleton" style={{ height: 200 }} /> : file.binary ? <Line tone="info">Binary file: can’t be edited here.</Line> : file.tooBig ? <Line tone="info">Over 2 MB: not shown here. Use Show in Explorer.</Line> : <>
            {open === "server.properties" && <Explain><p className="small muted" style={{ margin: 0 }}>The Server settings tab edits this file with labelled controls.</p></Explain>}
            <textarea className="input mono" rows={18} value={file.text ?? ""} onChange={(e) => setFile({ ...file, text: e.target.value })} spellCheck={false} aria-label="File contents" />
            <div className="row"><button className="btn primary" disabled={file.text === file.orig} onClick={() => api2.fileWrite(s.id, open, file.text ?? "").then(() => { toast(`${open} saved (backup made first)`); setFile({ ...file, orig: file.text ?? "" }); reload(); }).catch((e) => toast(errText(e), "bad"))}>Save file</button><span className="small faint">The previous version is kept in the backups folder. Server must restart to notice changes.</span></div></>}
        </div></div>}
    </div>
  );
}

// ---------- Backups --------------------------------------------------------------------------
export function LiveBackups({ s }: { s: Server }) {
  const { toast, confirm, refresh } = useApp();
  const { data, err, reload } = useLoad(() => api2.backups(s.id), [s.id]);
  const [busy, setBusy] = useState<string | null>(null);
  const [rolesNote, setRolesNote] = useState<string | null>(null); // after restoring a backup made while running
  const [set, setSet] = useState<BackupSettings | null>(null);
  useEffect(() => { if (data) setSet(data.settings); }, [data]);
  const saveSet = (n: BackupSettings) => { setSet(n); api2.backupSettings(s.id, n).catch((e) => { toast(errText(e), "bad"); reload(); }); };
  const now = async () => {
    setBusy("Backing up…");
    try { await runJob(() => api2.backupNow(s.id), (p) => setBusy(p.step === 0 ? "Saving the world…" : p.total ? `Copying ${Math.round(((p.done ?? 0) / p.total) * 100)}%…` : "Copying…")); await reload(); toast("Backup saved"); }
    catch (e) { toast(errText(e), "bad"); } finally { setBusy(null); }
  };
  const restore = (b: BackupItem) => confirm({
    title: `Restore backup from ${fmtDate(b.created)}?`, action: "Save current & restore",
    body: <div className="stack"><p>The server stops, and the world goes back to how it was at <b>{fmtDate(b.created)}</b>.</p><p className="muted">First we save the current world as a new backup, so you can undo this.</p></div>,
    onConfirm: async () => {
      setBusy("Restoring…");
      try {
        const rolesLater = await api2.backupRolesExportOnly(s.id, b.id).catch(() => false);
        await runJob(() => api2.backupRestore(s.id, b.id), (p) => setBusy(`${p.steps[p.step]}…`));
        setRolesNote(rolesLater ? "Roles weren't restored. To bring them back, start the server and run lp import cubedock-backup in the console." : null);
        toast(`Restored ${fmtDate(b.created)}. Current state saved first.`); await reload(); await refresh(); }
      catch (e) { toast(errText(e), "bad"); await reload(); } finally { setBusy(null); }
    },
  });
  const list = useMemo(() => data?.backups ?? [], [data]);
  if (err) return <LoadErr err={err} retry={reload} />;
  return (
    <div className="split">
      <div className="stack-16">
        <div className="spread"><div><h2>Backups</h2><p className="small muted">{data ? <>Saved to <span className="mono">{data.folder}</span> · {fmtBytes(data.usedBytes)} used</> : "…"}</p></div>
          <button className="btn primary" disabled={!!busy} onClick={now}>{busy ? <><RefreshCw size={13} className="spin" />{busy}</> : <><Archive size={13} />Back up now</>}</button></div>
        {rolesNote && <p className="small" role="status">{rolesNote}</p>}
        {s.status === "running" && <Explain><p className="small faint">The server keeps running. It saves the world and pauses autosave while the copy is made.</p></Explain>}
        {data && data.freeBytes != null && data.freeBytes < data.estimateBytes + 1e9 && <Note tone="bad" title="Not enough disk space for a backup">A backup can need up to {fmtBytes(data.estimateBytes)} plus 1 GB spare, and only {fmtBytes(data.freeBytes)} is free on this drive. Remove old backups or free some space first.</Note>}
        {data && data.freeBytes != null && data.freeBytes >= data.estimateBytes + 1e9 && data.freeBytes < data.estimateBytes * 3 + 5e9 && <Note tone="warn" title="Disk space is getting low">{fmtBytes(data.freeBytes)} free. Each backup of this server can take up to {fmtBytes(data.estimateBytes)}.</Note>}
        {data && data.pendingCleanup.length > 0 && <Note tone="info" title={`${data.pendingCleanup.length} automatic backup${data.pendingCleanup.length === 1 ? "" : "s"} can be cleaned up`}>
          <div className="stack"><span>You keep the newest {data.settings.keepAuto} automatic backups (made before mod changes, config edits, updates and restores). These older ones would be removed for good, freeing {fmtBytes(data.pendingCleanup.reduce((a, b) => a + b.size, 0))}. Manual backups are never removed.</span>
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{data.pendingCleanup.slice(0, 8).map((b) => <li key={b.id}>{fmtDate(b.created)} · {b.reason} · {fmtBytes(b.size)}</li>)}{data.pendingCleanup.length > 8 && <li>and {data.pendingCleanup.length - 8} more</li>}</ul>
            <div className="row"><button className="btn sm" disabled={!!busy} onClick={() => confirm({ title: `Remove ${data.pendingCleanup.length} old automatic backups?`, danger: true, action: "Remove permanently", body: <p>They are deleted for good, and from now on automatic backups beyond {data.settings.keepAuto} are removed after each new backup. Manual backups and the newest good backup always stay.</p>, onConfirm: () => api2.backupsCleanup(s.id, data.pendingCleanup.map((b) => b.id)).then((n) => { toast(`${n} old backups removed`); reload(); }).catch((e) => toast(errText(e), "bad")) })}>Review and clean up</button><span className="small faint">Nothing is removed until you confirm.</span></div></div></Note>}
        <Tip id="backups">A backup is a copy of the world and settings. Restore puts everything back to that moment; we save the current state first, so you can undo it.</Tip>
        <div className="panel"><table className="t"><thead><tr><th>When</th><th>Why</th><th className="num">Size</th><th style={{ textAlign: "right" }}>Actions</th></tr></thead><tbody>
          {!data && [0, 1].map((i) => <tr key={i}><td colSpan={4}><div className="skeleton" style={{ height: 22 }} /></td></tr>)}
          {list.map((b) => <tr key={b.id} onContextMenu={(e) => openMenu(e, [
            { label: "Restore…", icon: <RotateCcw size={14} />, onSelect: () => restore(b), disabled: !!busy },
            { sep: true },
            { label: "Delete permanently…", icon: <Trash2 size={14} />, danger: true, disabled: !!busy, onSelect: () => confirm({ title: "Delete this backup permanently?", danger: true, action: "Delete permanently", body: <p>Backup from <b>{fmtDate(b.created)}</b> ({fmtBytes(b.size)}) is deleted for good. This can’t be undone.</p>, onConfirm: () => api2.backupDelete(s.id, b.id).then(reload).catch((er) => toast(errText(er), "bad")) }) },
          ])}><td><time dateTime={new Date(b.created * 1000).toISOString()} title={new Date(b.created * 1000).toLocaleString([], { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })} tabIndex={0}><b>{fmtDate(b.created)}</b></time>{b.note && <div className="small faint">{b.note}</div>}</td><td><span className="tag">{b.reason}</span></td><td className="num muted">{fmtBytes(b.size)}</td>
            <td><div className="row" style={{ justifyContent: "flex-end" }}>
              <button className="btn sm" disabled={!!busy} onClick={() => restore(b)}><RotateCcw size={12} />Restore</button>
              <button className="btn ghost sm icon" aria-label="Delete backup" disabled={!!busy} onClick={() => confirm({ title: "Delete this backup permanently?", danger: true, action: "Delete permanently", body: <p>Backup from <b>{fmtDate(b.created)}</b> ({fmtBytes(b.size)}) is deleted for good. This can’t be undone.</p>, onConfirm: () => api2.backupDelete(s.id, b.id).then(reload).catch((e) => toast(errText(e), "bad")) })}><Trash2 size={13} /></button>
            </div></td></tr>)}
          {data && list.length === 0 && <tr><td colSpan={4}><div className="empty"><p>No backups yet. Make one now, or turn on scheduled backups.</p></div></td></tr>}
        </tbody></table></div>
      </div>
      <aside className="panel"><div className="panel-h"><h3>Automatic backups</h3></div><div className="panel-b stack-12">
        {set && <>
          <div className="row"><Toggle on={set.scheduled} onChange={(b) => saveSet({ ...set, scheduled: b })} label="Scheduled backups" /><b>Every</b><select className="input" style={{ width: 90 }} aria-label="Hours between backups" value={set.everyHours} onChange={(e) => saveSet({ ...set, everyHours: +e.target.value })}>{[1, 3, 6, 12, 24].map((h) => <option key={h} value={h}>{h} h</option>)}</select></div>
          <label className="field"><span>Keep scheduled</span><select className="input" value={set.keep} onChange={(e) => saveSet({ ...set, keep: +e.target.value })}>{[...new Set([5, 10, 20, set.keep])].sort((a, b) => a - b).map((k) => <option key={k} value={k}>{k}</option>)}</select><Explain><span className="hint">Older scheduled backups are removed.</span></Explain></label>
          <label className="field"><span>Keep automatic</span><select className="input" value={set.keepAuto} onChange={(e) => saveSet({ ...set, keepAuto: +e.target.value })}>{[...new Set([3, 5, 10, 20, set.keepAuto])].sort((a, b) => a - b).map((k) => <option key={k} value={k}>{k}</option>)}</select><Explain><span className="hint">Backups made before changes. {set.autoCleanupOk ? "Older ones are removed after each new backup." : "Nothing is removed until you approve the first cleanup."} Manual backups and the newest good backup always stay.</span></Explain></label>
          <p className="eyebrow">Always back up before</p>
          <label className="check"><input type="checkbox" checked={set.beforeUpdate} onChange={(e) => saveSet({ ...set, beforeUpdate: e.target.checked })} />Updates</label>
          <label className="check"><input type="checkbox" checked={set.beforeMods} onChange={(e) => saveSet({ ...set, beforeMods: e.target.checked })} />Mod or plugin changes</label>
          <label className="check"><input type="checkbox" checked={set.beforeConfig} onChange={(e) => saveSet({ ...set, beforeConfig: e.target.checked })} />Config edits</label>
          {set.lastScheduled && <p className="small faint">Last scheduled backup: {fmtDate(set.lastScheduled)}</p>}
          <Explain><p className="small faint">Scheduled backups run while CubeDock is open.</p></Explain>
        </>}
      </div></aside>
    </div>
  );
}

/** Passwords and secrets stay hidden unless the user reveals them. */
function SecretInput({ label, v, set }: { label: string; v: string; set: (v: string) => void }) {
  const [show, setShow] = useState(false);
  return <span className="row" style={{ gap: 4 }}><input className="input" type={show ? "text" : "password"} value={v} onChange={(e) => set(e.target.value)} aria-label={label} autoComplete="off" /><button className="btn ghost sm" onClick={() => setShow(!show)}>{show ? "Hide" : "Reveal"}</button></span>;
}

/** Settings saved while the server ran that are no longer in the file. Shown until resolved. */
export function LostEdits({ s, onApply }: { s: Server; onApply?: (v: Record<string, string>) => void }) {
  const { go } = useApp();
  const [lost, setLost] = useState<{ key: string; want: string; now: string }[]>([]);
  useEffect(() => {
    const p = loadPending(s.id); if (!p) { setLost([]); return; }
    api2.propsGet(s.id).then((f) => { const r = checkPending(p, f.entries, s.startedAt ?? null, s.status === "running"); if (r.done) clearPending(s.id); setLost(r.lost); }).catch(() => {});
  }, [s.id, s.status, s.startedAt]);
  if (!lost.length) return null;
  return (
    <Note tone="bad" title="Some saved settings are no longer in server.properties">
      <div className="stack">
        <span>You saved these while the server was running, and the file now has other values. The server may have written its own values back.</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>{lost.map((l) => <li key={l.key}><span className="mono">{l.key}</span>: you saved <b className="mono">{l.want}</b>, the file now says <span className="mono">{l.now}</span></li>)}</ul>
        <div className="row wrap">
          {onApply ? <button className="btn sm" onClick={() => onApply(Object.fromEntries(lost.map((l) => [l.key, l.want])))}>Put my values back in the form</button>
            : <button className="btn sm" onClick={() => go({ name: "server", id: s.id, tab: "config" })}>Open Server settings</button>}
          <button className="btn sm ghost" onClick={() => { clearPending(s.id); setLost([]); }}>Keep the file’s values</button>
        </div>
        <span className="small muted">Tip: stop the server before saving settings, so nothing can write over them.</span>
      </div>
    </Note>
  );
}
