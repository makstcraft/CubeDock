// Limited roles without OP, powered by LuckPerms. The owner never types a permission command.
import { useEffect, useState } from "react";
import { AlertTriangle, Plus, RotateCcw, ShieldCheck, Trash2 } from "lucide-react";
import { api, api3, api6, errText, runJob, type Role, type RolesView } from "../api";
import { useApp } from "../state";
import { Note } from "./ui";
import type { Server } from "../data/types";

const LP = "Vebnzrzj";
const slug = (n: string) => n.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);

export function RolesPanel({ s, names }: { s: Server; names: string[] }) {
  const { toast, confirm } = useApp();
  const [v, setV] = useState<RolesView | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [roles, setRoles] = useState<Role[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState("");
  const [who, setWho] = useState("");
  const [give, setGive] = useState("");
  const [custom, setCustom] = useState("");
  const [newName, setNewName] = useState("");
  const [check, setCheck] = useState<{ player: string; rows: { node: string; allowed: boolean | null }[] } | null>(null);
  const load = () => api6.rolesGet(s.id).then((x) => { setV(x); if (!dirty) setRoles(x.roles); }).catch((e) => setLoadErr(errText(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, [s.id, dirty]);
  if (!v && loadErr) return <Note tone="bad" title="Couldn’t load roles">{loadErr}</Note>;
  if (!v) return <div className="skeleton" style={{ height: 56 }} aria-label="Loading roles" />;
  const cat = (node: string) => v.catalog.find((c) => c.node === node);
  const edit = (key: string, f: (r: Role) => Role) => { setRoles((rs) => rs.map((r) => r.key === key ? f(r) : r)); setDirty(true); };
  const toggle = (r: Role, node: string, on: boolean) => {
    const go = () => edit(r.key, (x) => ({ ...x, nodes: on ? [...x.nodes, node] : x.nodes.filter((n) => n !== node) }));
    const c = cat(node);
    if (on && (c?.dangerous || node.endsWith("*") || node.startsWith("luckperms"))) confirm({ title: `Give ${r.name} “${c?.name ?? node}”?`, danger: true, action: "Add anyway",
      body: <p>{c?.desc ?? "This permission can give more access than the role is meant to have."} Players with it can get around the limits of their role. Only give it to people you’d trust with OP.</p>, onConfirm: go });
    else go();
  };
  const save = async () => { try { await api6.rolesSave(s.id, roles); setDirty(false); toast("Roles saved. Apply them to the server to use them."); load(); } catch (e) { toast(errText(e), "bad"); } };
  const apply = async () => {
    setBusy("Applying…");
    try { if (dirty) { await api6.rolesSave(s.id, roles); setDirty(false); } const n = await api6.rolesApply(s.id); toast(n ? `Roles applied (${n} changes).` : "Roles already up to date."); }
    catch (e) { toast(errText(e), "bad"); } finally { setBusy(""); load(); }
  };
  const install = async () => {
    try {
      const plan = await api3.modsPlan(s.id, LP);
      confirm({ title: "Add roles to this server?", action: "Back up and install",
        body: <div className="stack-12"><p>Roles are powered by <b>LuckPerms</b>, a free permissions plugin by Luck (MIT licence). We install the official {plan.items[0].title} {plan.items[0].versionNumber} from Modrinth, checked with its sha512, after a backup.</p><p className="muted">It loads when the server next starts. The app only manages the roles it creates (named “si-…”); groups you made in LuckPerms yourself are never changed.</p></div>,
        onConfirm: async () => { setBusy("Installing LuckPerms…"); try { await runJob(() => api3.modsInstall(s.id, LP)); toast("LuckPerms installed. It loads at the next start."); } catch (e) { toast(errText(e), "bad"); } finally { setBusy(""); load(); } } });
    } catch (e) { toast(errText(e), "bad"); }
  };
  const assign = (player: string, key: string | null) => {
    const isOp = v.ops.some((o) => o.toLowerCase() === player.toLowerCase());
    const run = (removeOp: boolean) => api6.roleAssign(s.id, player, key, removeOp).then(() => { toast(key ? `${player} is now ${roles.find((r) => r.key === key)?.name}.` : `${player} has no role now.`); setWho(""); load(); }).catch((e) => toast(errText(e), "bad"));
    if (isOp && key) confirm({ title: `${player} is an operator (OP)`, action: "Remove OP and give the role",
      body: <div className="stack-12"><p>OP ignores roles: an operator can use every command no matter which role they have.</p><p>Remove OP from {player} now, so the role limits them? You can give OP back in the player list.</p><p className="muted">Cancel keeps OP; you can still give the role afterwards from here without removing OP.</p></div>,
      onConfirm: () => run(true) });
    else run(false);
  };
  const runCheck = async (player: string) => {
    setBusy(`Checking ${player}…`);
    try { setCheck({ player, rows: await api6.rolesCheck(s.id, player) }); } catch (e) { toast(errText(e), "bad"); } finally { setBusy(""); }
  };
  const ready = v.installed && v.loaded;
  const unapplied = dirty || JSON.stringify(v.roles) !== JSON.stringify(v.applied);

  return (
    <section className="panel"><div className="panel-h"><h3>Roles</h3><span className="small faint">Powered by LuckPerms (Luck, MIT)</span></div>
      <div className="panel-b stack-12">
        <p className="small muted">Let trusted players use some commands without making them OP.</p>
        {!v.supported ? <Note tone="info" title="Not available for this server">{v.reason}</Note>
        : !v.installed ? <div className="row wrap"><button className="btn primary" disabled={!!busy} onClick={install}><ShieldCheck size={13} />{busy || "Set up roles…"}</button><span className="small faint">Adds LuckPerms after you confirm.</span></div>
        : <>
          {!v.loaded && <Note tone="info">{v.running ? "Waiting for LuckPerms to load. If it was just installed, restart the server." : "Start the server to apply roles and give them to players. You can edit roles while it’s stopped."}</Note>}
          {v.ops.length > 0 && <Note tone="warn" title="OP ignores roles">{v.ops.join(", ")} {v.ops.length === 1 ? "is an operator and" : "are operators and"} can use every command, whatever role they have.</Note>}
          <div className="stack">
            {roles.map((r) => <div key={r.key} className="box stack">
              <div className="spread">
                <button className="btn ghost sm" aria-expanded={open === r.key} onClick={() => setOpen(open === r.key ? null : r.key)}><b>{r.name}</b>&nbsp;<span className="faint">level {r.weight} · {r.nodes.length} command{r.nodes.length === 1 ? "" : "s"}</span></button>
                <div className="row">
                  {r.nodes.some((n) => cat(n)?.dangerous || n.endsWith("*")) && <span className="small" style={{ color: "var(--warn)" }}><AlertTriangle size={12} /> can get around limits</span>}
                  {!r.preset && <button className="btn ghost sm" aria-label={`Delete ${r.name}`} onClick={() => confirm({ title: `Delete the ${r.name} role?`, danger: true, action: "Delete role", body: <p>Players with this role lose it when you apply the change. Nothing else is changed.</p>, onConfirm: () => { setRoles((rs) => rs.filter((x) => x.key !== r.key)); setDirty(true); } })}><Trash2 size={12} /></button>}
                </div>
              </div>
              {open === r.key && <div className="stack">
                <CommandPicker catalog={v.catalog} nodes={r.nodes} onToggle={(node, on) => toggle(r, node, on)} roleName={r.name} />
                {r.nodes.filter((n) => !cat(n)).length > 0 && <p className="small">Plugin permissions: {r.nodes.filter((n) => !cat(n)).map((n) => <button key={n} className="btn ghost sm mono" onClick={() => toggle(r, n, false)} title="Remove">{n} ×</button>)}</p>}
                <form className="row" onSubmit={(e) => { e.preventDefault(); const n = custom.trim(); if (!/^[A-Za-z0-9._*-]{1,120}$/.test(n)) { toast("Permissions use letters, numbers, dots, - _ and *.", "bad"); return; } toggle(r, n, true); setCustom(""); }}>
                  <input className="input mono" style={{ maxWidth: 280 }} placeholder="plugin.permission (e.g. worldedit.wand)" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Add a plugin permission" />
                  <button className="btn sm" type="submit">Add</button></form>
              </div>}
            </div>)}
          </div>
          <div className="row wrap">
            <form className="row" onSubmit={(e) => { e.preventDefault(); const name = newName.trim(); const key = slug(name); if (!key || roles.some((r) => r.key === key)) { toast("Choose another name.", "bad"); return; } setRoles((rs) => [...rs, { key, name: name.slice(0, 24), weight: 15, nodes: [], preset: false }]); setOpen(key); setNewName(""); setDirty(true); }}>
              <input className="input" style={{ maxWidth: 180 }} placeholder="New role name" value={newName} maxLength={24} onChange={(e) => setNewName(e.target.value)} aria-label="New role name" />
              <button className="btn sm" type="submit" disabled={!newName.trim()}><Plus size={12} />New role</button></form>
            <button className="btn sm" onClick={() => confirm({ title: "Reset the four preset roles?", action: "Reset", body: <p>Member, Helper, Moderator and Admin get their original commands back. Your own roles stay.</p>, onConfirm: () => { setRoles((rs) => [...v.presets, ...rs.filter((r) => !r.preset)]); setDirty(true); } })}><RotateCcw size={12} />Reset presets</button>
            {dirty && <button className="btn sm" onClick={save}>Save</button>}
            <button className="btn sm primary" disabled={!ready || !!busy || !unapplied} title={!ready ? "Start the server with LuckPerms loaded" : undefined} onClick={apply}>{busy || "Apply to server"}</button>
            {unapplied && <span className="small faint">Changes aren’t on the server yet.</span>}
            {!ready && <span className="small muted">Start the server with LuckPerms loaded to apply.</span>}
          </div>
          <div className="box stack">
            <b>Players with a role</b>
            {v.members.length === 0 && <span className="small muted">Nobody yet.</span>}
            {v.members.map(([p, k]) => <div key={p} className="spread small"><span>{p} · {roles.find((r) => r.key === k)?.name ?? k}</span>
              <span className="row"><button className="btn ghost sm" disabled={!ready || !!busy} onClick={() => runCheck(p)}>Check</button><button className="btn ghost sm" disabled={!ready} onClick={() => assign(p, null)}>Remove role</button></span></div>)}
            <form className="row wrap" onSubmit={(e) => { e.preventDefault(); if (who && give) assign(who.trim(), give); }}>
              <input className="input" list="role-players" style={{ maxWidth: 200 }} placeholder="Player name" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Player" />
              <datalist id="role-players">{names.map((n) => <option key={n} value={n} />)}</datalist>
              <select className="input" style={{ maxWidth: 180 }} value={give} onChange={(e) => setGive(e.target.value)} aria-label="Role"><option value="">Choose a role</option>{v.applied.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</select>
              <button className="btn sm primary" type="submit" disabled={!ready || !who || !give}>Give role</button>
            </form>
            {v.applied.length === 0 && <span className="small faint">Apply the roles to the server first.</span>}
          </div>
          {check && <div className="box stack"><div className="spread"><b>What {check.player} can use (LuckPerms’ own check)</b><button className="btn ghost sm" onClick={() => setCheck(null)}>Close</button></div>
            <p className="small">Allowed: {check.rows.filter((r) => r.allowed).map((r) => "/" + (cat(r.node)?.name ?? r.node)).join(", ") || "none"}</p>
            <p className="small muted">Blocked: {check.rows.filter((r) => r.allowed === false).map((r) => "/" + (cat(r.node)?.name ?? r.node)).join(", ") || "none"}{check.rows.some((r) => r.allowed == null) ? " · some couldn’t be checked" : ""}</p>
            <p className="small faint">OP is not part of this check: an operator can use everything.</p></div>}
          {!v.running && <button className="btn sm" onClick={() => api.start(s.id).catch((e) => toast(errText(e), "bad"))}>Start the server</button>}
        </>}
      </div>
    </section>
  );
}

const GROUPS: [string, string[]][] = [
  ["Chat and information", ["help", "list", "me", "msg", "tell", "w", "teammsg", "tm", "trigger", "seed", "say"]],
  ["Moderation", ["kick", "ban", "pardon", "banlist", "ban-ip", "pardon-ip", "whitelist"]],
  ["Moving and watching", ["teleport", "tp", "spectate", "gamemode"]],
  ["World and time", ["time", "weather", "difficulty", "gamerule", "setworldspawn", "spawnpoint", "worldborder"]],
  ["Items and players", ["clear", "effect", "give", "enchant", "xp", "experience", "kill", "summon"]],
  ["Building", ["setblock", "fill", "clone", "place"]],
  ["Server", ["save-all", "save-on", "save-off", "reload", "stop"]],
];
type Cmd = { name: string; node: string; desc: string; dangerous: boolean };
/** Commands grouped by purpose; commands that can get around limits are always listed apart. */
export function groupCommands(catalog: Cmd[]): [string, Cmd[]][] {
  const safe = catalog.filter((c) => !c.dangerous);
  const used = new Set<string>();
  const out: [string, Cmd[]][] = GROUPS.map(([g, names]) => { const l = safe.filter((c) => names.includes(c.name)); l.forEach((c) => used.add(c.node)); return [g, l] as [string, Cmd[]]; }).filter(([, l]) => l.length);
  const rest = safe.filter((c) => !used.has(c.node));
  if (rest.length) out.push(["Other", rest]);
  const danger = catalog.filter((c) => c.dangerous);
  if (danger.length) out.push(["Can get around limits", danger]);
  return out;
}

function CommandPicker({ catalog, nodes, onToggle, roleName }: { catalog: Cmd[]; nodes: string[]; onToggle: (node: string, on: boolean) => void; roleName: string }) {
  const [q, setQ] = useState("");
  const [shut, setShut] = useState<string[]>([]);
  const groups = groupCommands(catalog);
  const match = (c: Cmd) => !q.trim() || (c.name + " " + c.desc).toLowerCase().includes(q.trim().toLowerCase());
  return (
    <div className="cmdpick stack-12">
      <label className="field" style={{ maxWidth: 360 }}><span>Find a command</span><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="for example teleport" aria-describedby="cmd-count" /></label>
      <span id="cmd-count" className="small muted">{roleName} can use {catalog.filter((c) => nodes.includes(c.node)).length} of {catalog.length} commands.</span>
      {groups.map(([g, list]) => { const shown = list.filter(match); if (!shown.length) return null; const on = list.filter((c) => nodes.includes(c.node)).length; const isOpen = q.trim() !== "" || !shut.includes(g); const danger = g === "Can get around limits"; return (
        <fieldset key={g} className={`cmdgroup ${danger ? "danger" : ""}`}>
          <legend><button type="button" className="cmdgroup-h" aria-expanded={isOpen} onClick={() => setShut(isOpen ? [...shut, g] : shut.filter((x) => x !== g))}>
            <span aria-hidden>{isOpen ? "▾" : "▸"}</span> {danger ? "▲ " : ""}{g} <span className="muted">· {on} of {list.length} on</span></button></legend>
          {danger && isOpen && <p className="small" style={{ margin: "0 0 8px" }}>These let a player run other commands or change permissions, so they can get around this role’s limits. You’ll be asked to confirm.</p>}
          {isOpen && <div className="cmdgrid">{shown.map((c) => <label key={c.node} className="check cmdrow">
            <input type="checkbox" checked={nodes.includes(c.node)} onChange={(e) => onToggle(c.node, e.target.checked)} />
            <span className="mono">/{c.name}</span><span className="muted small">{c.desc}</span></label>)}</div>}
        </fieldset>); })}
      {groups.every(([, l]) => !l.some(match)) && <p className="muted">No command matches “{q}”.</p>}
    </div>
  );
}
