// Server actions shared by the server header, the right-click menus and the command palette,
// so each action behaves (and asks) the same way everywhere.
import { useState } from "react";
import { Archive, Copy, CopyPlus, Folder, ListX, Pencil, Play, RefreshCw, Square, Trash2 } from "lucide-react";
import type { MenuItem } from "./ContextMenu";
import { api, api2, DEMO, errText, fmtBytes, runJob } from "../api";
import { useApp } from "../state";
import { useStartStop } from "../screens/Home";
import type { Server } from "../data/types";

const isActive = (s: Server) => ["running", "starting", "restarting", "stopping"].includes(s.status);

function DeleteBody({ s, opts }: { s: Server; opts: { keepBackups: boolean } }) {
  const [keep, setKeep] = useState(opts.keepBackups);
  return (
    <div className="stack-12">
      <p>The server’s whole folder moves to the Windows Recycle Bin: its <b>world</b>, settings, plugins or mods, and logs. You can restore it from the Recycle Bin until it is emptied.</p>
      <p className="mono small faint">{s.folder}</p>
      <label className="check"><input type="checkbox" checked={keep} onChange={(e) => { setKeep(e.target.checked); opts.keepBackups = e.target.checked; }} /><span><strong>Keep this server’s backups</strong><br /><span className="small muted">{keep ? "Backups stay in the backups folder beside your servers." : "Backups also move to the Recycle Bin."}</span></span></label>
      {isActive(s) && <p className="tone-warn small">◆ {s.name} is running. It is saved and stopped first{s.playersOnline ? `, which disconnects ${s.playersOnline} player${s.playersOnline === 1 ? "" : "s"}` : ""}.</p>}
      <p className="small muted">Only want it gone from this app? Use <b>Remove from list</b> instead: it changes no files.</p>
    </div>
  );
}

function RenameBody({ s, box }: { s: Server; box: { name: string } }) {
  const [v, setV] = useState(box.name);
  return (
    <label className="field"><span>Server name</span>
      <input className="input" data-autofocus value={v} maxLength={40} onChange={(e) => { setV(e.target.value); box.name = e.target.value; }} />
      <span className="hint">Only you see this name in the app. Friends see the server list message. The folder keeps its name ({s.folder.split(/[\\/]/).pop()}).</span>
    </label>
  );
}

function CloneBody({ s, box, p }: { s: Server; box: { name: string }; p: { size: number; free: number | null; port: number; folder: string } }) {
  const [v, setV] = useState(box.name);
  const short = p.free != null && p.free < p.size + 1e9;
  return (
    <div className="stack-12">
      <p>Makes an independent copy of {s.name}: its world, settings and plugins or mods. {s.name} itself isn’t changed.</p>
      <label className="field"><span>Name of the copy</span><input className="input" data-autofocus value={v} maxLength={40} onChange={(e) => { setV(e.target.value); box.name = e.target.value; }} /></label>
      <dl className="kv small"><dt>Space needed</dt><dd>{fmtBytes(p.size)}{p.free != null ? ` · ${fmtBytes(p.free)} free` : ""}</dd><dt>Port</dt><dd className="mono">{p.port} <span className="faint">(its own, unused)</span></dd><dt>Folder</dt><dd className="mono">{p.folder}</dd></dl>
      {short && <p className="tone-bad small">▲ Not enough free space on this drive.</p>}
      <p className="small muted">Not copied: backups, logs, and things that identify one server (Minecraft’s management secret, bStats id, Floodgate key, Velocity forwarding secret). The copy makes new ones when it first starts.</p>
    </div>
  );
}

export function useServerActions() {
  const { confirm, toast, refresh, go, view } = useApp();
  const { start, stop } = useStartStop();
  const leaveIfOpen = (id: string) => { if (view.name === "server" && view.id === id) go({ name: "home" }); };

  const restart = (s: Server) => api.restart(s.id).catch((e) => toast(errText(e), "bad"));
  const copyAddress = async (s: Server) => {
    const a = `localhost:${s.javaPort}`;
    try { await navigator.clipboard.writeText(a); toast(`Copied “${a}”`); } catch { toast("Couldn’t copy: Windows blocked the clipboard.", "bad"); }
  };
  const openFolder = (s: Server) => api.openFolder(s.id).catch((e) => toast(errText(e), "bad"));
  const backUp = async (s: Server) => {
    toast(`Backing up ${s.name}…`, "info");
    try { await runJob(() => api2.backupNow(s.id)); toast(`${s.name} backed up`); } catch (e) { toast(errText(e), "bad"); }
  };
  const rename = (s: Server) => {
    const box = { name: s.name };
    confirm({ title: `Rename ${s.name}`, action: "Rename", body: <RenameBody s={s} box={box} />,
      onConfirm: () => { const n = box.name.trim(); if (!n || n === s.name) return; api.renameServer(s.id, n).then(() => { toast(`Renamed to “${n}”`); refresh(); }).catch((e) => toast(errText(e), "bad")); } });
  };
  const removeFromList = (s: Server) => confirm({
    title: `Remove ${s.name} from the list?`, action: isActive(s) ? "Stop and remove from list" : "Remove from list",
    body: <div className="stack-12"><p>{s.name} disappears from CubeDock. <b>No files are deleted or changed</b>: the folder, world and backups stay where they are.</p><p className="mono small faint">{s.folder}</p>
      {isActive(s) && <p className="tone-warn small">◆ It is running, so it is saved and stopped first.</p>}
      <p className="small muted">To use it again later, choose Import a server and pick this folder (Import makes a copy).</p></div>,
    onConfirm: () => {
      toast(isActive(s) ? `Saving ${s.name} and stopping…` : `Removing ${s.name} from the list…`, "info");
      api.unregisterServer(s.id, isActive(s)).then(async () => { toast(`${s.name} removed from the list. Its files are unchanged.`); leaveIfOpen(s.id); await refresh(); }).catch((e) => toast(errText(e), "bad"));
    },
  });
  const del = (s: Server) => {
    const opts = { keepBackups: true };
    confirm({
      title: `Delete ${s.name}?`, danger: true, action: isActive(s) ? "Stop and delete" : "Delete server",
      body: <DeleteBody s={s} opts={opts} />,
      onConfirm: () => {
        if (isActive(s)) toast(`Saving ${s.name} and stopping before deleting…`, "info");
        api.deleteServer(s.id, opts.keepBackups, isActive(s)).then(async () => { toast(`${s.name} moved to the Recycle Bin${opts.keepBackups ? ". Backups kept." : ", with its backups."}`); leaveIfOpen(s.id); await refresh(); }).catch((e) => toast(errText(e), "bad"));
      },
    });
  };
  const duplicate = async (s: Server) => {
    if (isActive(s)) { toast(`Stop ${s.name} first, so the copy has a complete, saved world.`, "info"); return; }
    let p;
    try { p = await api.clonePreview(s.id); } catch (e) { toast(errText(e), "bad"); return; }
    const box = { name: `${s.name} copy`.slice(0, 40) };
    confirm({ title: `Duplicate ${s.name}`, action: "Make a copy", body: <CloneBody s={s} box={box} p={p} />,
      onConfirm: async () => {
        toast(`Copying ${s.name}…`, "info");
        try { const nid = await runJob(() => api.cloneServer(s.id, box.name)); await refresh(); toast(`“${box.name}” is ready. ${s.name} is unchanged.`); if (nid) go({ name: "server", id: nid, tab: "overview" }); }
        catch (e) { toast(errText(e), "bad"); }
      } });
  };
  return { start, stop, restart, copyAddress, openFolder, backUp, rename, duplicate, removeFromList, del, isActive, live: !DEMO };
}

/** Right-click menu for a server: only the actions that make sense in its current state. */
export function serverMenu(s: Server, a: ReturnType<typeof useServerActions>): MenuItem[] {
  const st = s.status;
  const busy = st === "installing";
  const canStart = st === "stopped" || st === "crashed" || st === "update";
  return [
    ...(canStart ? [{ label: st === "crashed" ? "Start again" : "Start", icon: <Play size={14} />, onSelect: () => a.start(s) }] : []),
    ...(st === "running" ? [{ label: "Stop", icon: <Square size={14} />, onSelect: () => a.stop(s) }, { label: "Restart", icon: <RefreshCw size={14} />, onSelect: () => a.restart(s) }] : []),
    { sep: true },
    { label: "Copy address", icon: <Copy size={14} />, onSelect: () => a.copyAddress(s) },
    { label: "Open folder", icon: <Folder size={14} />, onSelect: () => a.openFolder(s) },
    { sep: true },
    ...(!busy ? [{ label: "Rename…", icon: <Pencil size={14} />, onSelect: () => a.rename(s) }] : []),
    ...(!busy ? [{ label: "Duplicate…", icon: <CopyPlus size={14} />, onSelect: () => a.duplicate(s) }] : []),
    ...(!busy ? [{ label: "Back up now", icon: <Archive size={14} />, onSelect: () => a.backUp(s) }] : []),
    { sep: true },
    ...(!busy ? [{ label: "Remove from list…", icon: <ListX size={14} />, onSelect: () => a.removeFromList(s) },
      { label: "Delete…", icon: <Trash2 size={14} />, danger: true, onSelect: () => a.del(s) }] : []),
  ];
}
