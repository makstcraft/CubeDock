// Real Plugins & mods tab: Modrinth search, install with dependencies, enable/disable,
// updates, remove, local .jar files. Markup follows the approved mockup tab in Server.tsx.
import { useCallback, useEffect, useState } from "react";
import { useSafetyBackup } from "../components/SaveProgress";
import { ModIcon } from "../components/ModIcon";
import { openMenu } from "../components/ContextMenu";
import { Copy } from "lucide-react";
import { Download, FilePlus, RefreshCw, Search, Trash2 } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useApp } from "../state";
import { Help, Line, Note, Seg, Tip, Toggle, Tone } from "../components/ui";
import { api3, errText, fmtBytes, runJob, type ModHit, type ModInstalled, type ModUpdate } from "../api";
import type { Server } from "../data/types";

/** Modrinth mixes loaders and topic categories in one list; show only loaders. */
const LOADERS = ["paper", "purpur", "folia", "spigot", "bukkit", "velocity", "fabric", "quilt", "forge", "neoforge"];

const fmtCount = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n);

export function LiveMods({ s }: { s: Server }) {
  const { toast, confirm } = useApp();
  const [view, setView] = useState<"installed" | "browse">("installed");
  const [data, setData] = useState<Awaited<ReturnType<typeof api3.modsList>> | null>(null);
  const [err, setErr] = useState("");
  const [ups, setUps] = useState<ModUpdate[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const progress = useSafetyBackup(s.id, !!busy);
  const reload = useCallback(() => {
    setErr("");
    api3.modsList(s.id).then(setData).catch((e) => setErr(errText(e)));
    api3.modsUpdates(s.id).then(setUps).catch(() => setUps(null));
  }, [s.id]);
  useEffect(() => { setData(null); reload(); }, [reload, s.status]);

  if (err) return <Note tone="bad" title="Couldn’t load this"><div className="stack"><span>{err}</span><button className="btn sm" style={{ justifySelf: "start" }} onClick={reload}>Try again</button></div></Note>;
  if (!data) return <div className="stack">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 44 }} />)}</div>;
  if (!data.folder) return <div className="empty"><h2>{s.software} can’t load plugins or mods</h2><p>{s.software === "Vanilla" ? "Vanilla is exactly what Mojang ships. To add plugins, create a Paper server; for mods, Fabric or NeoForge." : "This server software doesn’t support add-ons the app can manage."}</p></div>;

  const noun = data.folder === "mods" ? "mod" : "plugin";
  const stopped = !data.running;
  const upd = (f: string) => ups?.find((u) => u.fileName === f);
  const job = async (label: string, start: () => Promise<string>, done: string) => {
    setBusy(label);
    try { await runJob(start); toast(done); } catch (e) { toast(errText(e), "bad"); } finally { setBusy(null); reload(); }
  };
  const quick = async (label: string, f: () => Promise<unknown>, done: string) => {
    setBusy(label);
    try { await f(); toast(done, "info"); } catch (e) { toast(errText(e), "bad"); } finally { setBusy(null); reload(); }
  };

  return (
    <div className="stack-16">
      <div className="spread"><Seg label="Mods view" value={view} onChange={setView} options={[{ v: "installed", l: `Installed (${data.items.length})` }, { v: "browse", l: "Browse Modrinth" }]} />
        <span className="small faint">A backup is made automatically before any change{" "}(Backups tab setting).</span></div>
      {!stopped && <Line tone="info" help={<Help label={`Why stop the server first`}>Windows keeps {noun} files locked while the server runs. New {noun}s load after a restart.</Help>}>Running: you can add {noun}s. Stop it to turn off, update or remove them.</Line>}
      {busy && <p className="small muted" role="status">{busy}… {progress.startsWith("Saving") ? "" : progress}</p>}
      {view === "installed" ? (
        <>
          {ups && ups.length > 0 && <div className="box spread"><span><b>{ups.length} update{ups.length > 1 ? "s" : ""} available</b> <span className="small muted">compatible with {s.software} {s.version}</span></span>
            <button className="btn sm" disabled={!stopped || !!busy} title={stopped ? undefined : "Stop the server first"} onClick={() => job("Updating", () => api3.modsUpdate(s.id, null), "Updated. Backup made first.")}><RefreshCw size={12} />Update all</button></div>}
          <Tip id="mods">Plugins run only on the server, so friends don’t install anything. Mods marked “Friends need it” must also be installed in each player’s game.</Tip>
          <div className="panel"><table className="t">
            <thead><tr><th>Name</th><th>Type</th><th>Players need it?</th><th>Status</th><th style={{ textAlign: "right" }}>Actions</th></tr></thead>
            <tbody>
              {data.items.map((m: ModInstalled) => { const u = upd(m.fileName); const why = !stopped ? "Stop the server first" : undefined; return <tr key={m.fileName} onContextMenu={(e) => openMenu(e, [
                ...(u ? [{ label: `Update to ${u.latest}`, icon: <RefreshCw size={14} />, disabled: !stopped || !!busy, hint: why, onSelect: () => job(`Updating ${m.title}`, () => api3.modsUpdate(s.id, m.fileName), `${m.title} updated to ${u.latest}. Backup made first.`) }] : []),
                { label: m.enabled ? "Disable" : "Enable", disabled: !stopped || !!busy, hint: why, onSelect: () => quick(m.enabled ? "Disabling" : "Enabling", () => api3.modsSetEnabled(s.id, m.fileName, !m.enabled), `${m.title} ${m.enabled ? "disabled" : "enabled"}. It applies at the next start.`) },
                { label: "Copy file name", icon: <Copy size={14} />, onSelect: () => navigator.clipboard.writeText(m.fileName).then(() => toast(`Copied “${m.fileName}”`)).catch(() => toast("Couldn’t copy: Windows blocked the clipboard.", "bad")) },
                { sep: true },
                { label: "Remove…", icon: <Trash2 size={14} />, danger: true, disabled: !stopped || !!busy, hint: why, onSelect: () => confirm({ title: `Remove ${m.title}?`, danger: true, action: "Move to Recycle Bin", body: <p>The file goes to the Windows Recycle Bin. Its settings folder stays{data.folder === "plugins" ? " in plugins" : " in config"}, and a backup is made first.</p>, onConfirm: () => quick("Removing", () => api3.modsRemove(s.id, m.fileName), `${m.title} removed. Backup made first.`) }) },
              ])}>
                <td><div className="row" style={{ alignItems: "flex-start", gap: 10 }}><ModIcon serverId={s.id} projectId={m.projectId} fileName={m.fileName} /><div style={{ minWidth: 0 }}><b>{m.title}</b> {m.versionNumber && <span className="faint small">{m.versionNumber}</span>}
                  <div className="small muted mono">{m.fileName} · {fmtBytes(m.size)}</div>
                  {!m.projectId && <div className="small faint">Local file — not found on Modrinth, so no update checks.</div>}
                  {m.neededBy && <div className="small faint">Installed because {m.neededBy} needs it.</div>}
                  {m.enabled && m.missing.length > 0 && <div className="small tone-warn">▲ Needs {m.missing.join(", ")}, which {m.missing.length > 1 ? "aren’t" : "isn’t"} installed. It won’t load until you add {m.missing.length > 1 ? "them" : "it"} from Browse Modrinth.</div>}</div></div></td>
                <td><span className="tag">{noun}</span></td>
                <td>{!data.modLoader ? <span className="muted">No</span> : m.clientSide === "required" ? <Tone tone="warn">Yes — friends install it</Tone> : m.clientSide === "optional" ? <span className="muted">Optional</span> : m.clientSide === "unsupported" ? <span className="muted">No</span> : <span className="muted">Not available</span>}</td>
                <td>{u ? <Tone tone="warn">Update {u.latest}</Tone> : m.enabled ? <Tone tone="ok">Enabled</Tone> : <Tone tone="idle">Disabled</Tone>}</td>
                <td><div className="row" style={{ justifyContent: "flex-end" }}>
                  {u && <button className="btn sm" disabled={!stopped || !!busy} title={stopped ? undefined : "Stop the server first"} onClick={() => job(`Updating ${m.title}`, () => api3.modsUpdate(s.id, m.fileName), `${m.title} updated to ${u.latest}. Backup made first.`)}>Update</button>}
                  <Toggle on={m.enabled} disabled={!stopped || !!busy} onChange={(b) => quick(b ? "Enabling" : "Disabling", () => api3.modsSetEnabled(s.id, m.fileName, b), `${m.title} ${b ? "enabled" : "disabled"}. It applies at the next start.`)} label={`Enable ${m.title}`} />
                  <button className="btn ghost sm icon" disabled={!stopped || !!busy} aria-label={`Remove ${m.title}`} title={stopped ? undefined : "Stop the server first"} onClick={() => confirm({ title: `Remove ${m.title}?`, danger: true, action: "Move to Recycle Bin", body: <p>The file goes to the Windows Recycle Bin. Its settings folder stays{data.folder === "plugins" ? " in plugins" : " in config"}, and a backup is made first.</p>, onConfirm: () => quick("Removing", () => api3.modsRemove(s.id, m.fileName), `${m.title} removed. Backup made first.`) })}><Trash2 size={13} /></button>
                </div></td>
              </tr>; })}
              {data.items.length === 0 && <tr><td colSpan={5}><div className="empty"><h2>No {noun}s installed</h2><p>{data.folder === "plugins" ? "Plugins add features like homes, protection or minigames. Your friends don’t need to install them." : "Mods add new content or speed things up. Friends must install mods marked “Friends need it”."}</p><button className="btn" onClick={() => setView("browse")}>Browse Modrinth</button></div></td></tr>}
            </tbody>
          </table></div>
          <div className="box spread"><span className="small muted">Have a .jar file already? We check that it’s a {s.software} {noun} before adding it.</span>
            <button className="btn sm" disabled={!!busy} onClick={async () => {
              const f = await openDialog({ multiple: false, directory: false, filters: [{ name: `${noun} .jar`, extensions: ["jar"] }] });
              if (typeof f === "string") quick("Adding", () => api3.modsAddLocal(s.id, f), `${f.split(/[\\/]/).pop()} added. Compatibility with ${s.version} isn’t confirmed for local files: test before players join.`);
            }}><FilePlus size={13} />Add a .jar file…</button></div>
        </>
      ) : <Browse s={s} noun={noun} modLoader={data.modLoader} onInstall={(h) => job(`Installing ${h.title}`, () => api3.modsInstall(s.id, h.projectId), `${h.title} installed${stopped ? "" : " — restart to load it"}. Backup made first.`)} busy={!!busy} />}
    </div>
  );
}

function Browse({ s, noun, modLoader, onInstall, busy }: { s: Server; noun: string; modLoader: boolean; onInstall: (h: ModHit) => void; busy: boolean }) {
  const { confirm } = useApp();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<ModHit[] | null>(null);
  const [err, setErr] = useState("");
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setErr("");
    const tm = setTimeout(() => api3.modsSearch(s.id, q).then((h) => alive && setHits(h)).catch((e) => alive && setErr(errText(e))), 350);
    return () => { alive = false; clearTimeout(tm); };
  }, [q, s.id, n]);
  const ask = async (h: ModHit) => {
    try {
      const plan = await api3.modsPlan(s.id, h.projectId);
      const deps = plan.items.filter((p) => p.neededBy);
      confirm({ title: `Install ${h.title}?`, action: "Back up and install", body: <div className="stack">
        <p>{plan.items[0].title} {plan.items[0].versionNumber}{plan.items[0].versionType !== "release" ? ` (${plan.items[0].versionType} — no full release exists for ${s.version})` : ""}.</p>
        {deps.length > 0 && <p>It also needs: {deps.map((d) => `${d.title} ${d.versionNumber}`).join(", ")}.</p>}
        {plan.friendsNeed.length > 0 && <Note tone="warn" title="Friends must install these too">{plan.friendsNeed.join(", ")}. Players without them can’t join.</Note>}
        <p className="small muted">Every file is checked against Modrinth’s sha512 before it’s used.</p></div>, onConfirm: () => onInstall(h) });
    } catch (e) { setErr(errText(e)); }
  };
  return (
    <>
      <div className="row wrap">
        <div className="addr" style={{ background: "var(--raised)", flex: 1, minWidth: 220 }}><Search size={13} /><input aria-label="Search Modrinth" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${noun}s…`} style={{ border: 0, background: "none", outline: "none", height: 24, flex: 1 }} /></div>
        <span className="tag">{s.software}</span><span className="tag">{s.software === "Velocity" ? "any version" : s.version}</span>
      </div>
      {err ? <Note tone="bad" title="Couldn’t reach Modrinth"><div className="stack"><span>{err} Your installed {noun}s are fine. Check your internet connection, then try again.</span><button className="btn sm" style={{ justifySelf: "start" }} onClick={() => setN(n + 1)}>Try again</button></div></Note>
        : !hits ? <div className="stack">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 44 }} />)}</div>
        : <div className="panel"><table className="t"><tbody>
          {hits.map((m) => <tr key={m.projectId}>
            <td><div className="row" style={{ alignItems: "flex-start", gap: 10 }}><ModIcon serverId={s.id} iconUrl={m.iconUrl} /><div style={{ minWidth: 0 }}><b>{m.title}</b> <span className="faint small">by {m.author} · {fmtCount(m.downloads)} downloads</span><div className="small muted">{m.description}</div></div></div>
              <div className="row" style={{ marginTop: 4 }}>{m.loaders.filter((l) => LOADERS.includes(l)).map((l) => <span key={l} className="tag">{l}</span>)}{modLoader && m.clientSide === "required" && <span className="tag warn">Friends must install too</span>}</div></td>
            <td style={{ textAlign: "right", width: 140 }}><button className="btn sm primary" disabled={busy} onClick={() => ask(m)}><Download size={12} />Install</button></td>
          </tr>)}
          {hits.length === 0 && <tr><td><div className="empty"><h2>No {noun}s match</h2><p>Nothing for “{q}” that works on {s.software} {s.software === "Velocity" ? "" : s.version}.</p><button className="btn sm" onClick={() => setQ("")}>Clear search</button></div></td></tr>}
        </tbody></table></div>}
      <p className="small faint">Results from Modrinth, filtered to {s.software}{s.software === "Velocity" ? "" : ` ${s.version}`}. Versions and dependencies are checked again before install.</p>
    </>
  );
}
