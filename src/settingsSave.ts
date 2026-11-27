// Pure logic behind "Save changes" in Server settings, kept out of React so it can be tested.

export interface SaveEntry { key: string; value: string; label: string; restart: boolean }
export interface PlannedChange { key: string; label: string; from: string; to: string; restart: boolean }

/** The edits that differ from the file as last read. Untouched keys are never sent. */
export function planChanges(entries: SaveEntry[], vals: Record<string, string>): PlannedChange[] {
  return entries
    .filter((e) => vals[e.key] !== undefined && vals[e.key] !== e.value)
    .map((e) => ({ key: e.key, label: e.label, from: e.value, to: vals[e.key], restart: e.restart }));
}

/** Changes that weaken safety need one clear confirmation before saving. */
export function riskyChanges(changes: PlannedChange[]): PlannedChange[] {
  return changes.filter((c) => (c.key === "online-mode" && c.to === "false") || (c.key === "white-list" && c.to === "false") || c.key === "server-port");
}

/**
 * After a save, the file is read again. Success is reported only when every saved value is
 * really in the file; anything else is listed so the owner sees what didn't stick.
 */
export function notSaved(changes: PlannedChange[], reread: { key: string; value: string }[]): PlannedChange[] {
  return changes.filter((c) => reread.find((e) => e.key === c.key)?.value !== c.to);
}

/** One plain sentence for the result. */
export function savedMessage(file: string, changes: PlannedChange[], running: boolean): string {
  const n = changes.length;
  const what = `${n} ${n === 1 ? "change" : "changes"}`;
  // The server reads its settings file only when it starts, so every change waits for a restart.
  return `Saved ${what} to ${file}.${running ? " Restart the server to use them." : ""}`;
}

// ---------- edits saved while the server was running ----------
// Whether a running server writes its own values back over server.properties is NOT verified
// yet (owner's request: check, don't assume). So the app remembers what it saved while the
// server ran and checks the file again later; anything missing is reported, never dropped quietly.
export interface Pending { at: number; values: Record<string, string> }
const pkey = (id: string) => `si.pendingProps.v1.${id}`;
export function loadPending(id: string): Pending | null {
  try { const x = JSON.parse(localStorage.getItem(pkey(id)) ?? "null"); return x && typeof x.at === "number" && x.values && typeof x.values === "object" ? x : null; } catch { return null; }
}
export function savePending(id: string, changes: PlannedChange[]) {
  const old = loadPending(id);
  const values = { ...(old?.values), ...Object.fromEntries(changes.map((c) => [c.key, c.to])) };
  try { localStorage.setItem(pkey(id), JSON.stringify({ at: Date.now(), values })); } catch { /* checked this session only */ }
}
export function clearPending(id: string) { try { localStorage.removeItem(pkey(id)); } catch { /* ignore */ } }

/** Compare remembered values with the file. "lost" = file now differs; "done" = safe to forget. */
export function checkPending(p: Pending, file: { key: string; value: string }[], startedAtSec: number | null, running: boolean): { lost: { key: string; want: string; now: string }[]; done: boolean } {
  const lost = Object.entries(p.values).flatMap(([key, want]) => { const now = file.find((e) => e.key === key)?.value; return now !== undefined && now !== want ? [{ key, want, now }] : []; });
  // Forget only after the server has started again from the saved file with every value intact.
  const restarted = running && startedAtSec != null && startedAtSec * 1000 > p.at;
  return { lost, done: !lost.length && restarted };
}
