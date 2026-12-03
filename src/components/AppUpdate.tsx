// CubeDock's own updates (not server updates): checked on startup and with "Check for updates".
// Installs only when the owner clicks Update. Before installing, every running server must save
// and stop; if any can't, the update is cancelled and CubeDock keeps running as it is.
import { useEffect, useSyncExternalStore } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { api, appUpdateApi, errText, isTauri, type StopReport } from "../api";
import { Markdown } from "./Markdown";
import { useApp } from "../state";

type Phase =
  | { k: "idle" }
  | { k: "checking" }
  | { k: "latest"; at: Date }
  | { k: "available"; update: Update; at: Date }
  | { k: "downloading"; update: Update; done: number; total: number | null }
  | { k: "stopping"; update: Update }
  | { k: "installing"; update: Update }
  | { k: "error"; msg: string; update?: Update };

let phase: Phase = { k: "idle" };
const subs = new Set<() => void>();
const set = (p: Phase) => { phase = p; subs.forEach((f) => f()); };
const useUpdatePhase = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => phase);

const OFFLINE = "Couldn't check for updates. Check your internet connection and try again. CubeDock keeps working as it is.";

/** Ask GitHub for a newer version. Never downloads anything by itself. */
export async function checkForAppUpdate(): Promise<Update | null> {
  if (phase.k === "checking" || phase.k === "downloading" || phase.k === "stopping" || phase.k === "installing") return null;
  set({ k: "checking" });
  try {
    const u = await check({ timeout: 20000 });
    if (u) { set({ k: "available", update: u, at: new Date() }); return u; }
    set({ k: "latest", at: new Date() });
    return null;
  } catch (e) {
    console.warn("update check failed", e);
    set({ k: "error", msg: OFFLINE });
    return null;
  }
}

function stopText(r: StopReport): string {
  const bad = r.servers.filter((s) => !(s.saved && s.stopped));
  return `The update was cancelled because ${bad.map((s) => `${s.name} ${s.problem ?? "didn't stop"}`).join(" ")} CubeDock is still the old version and works as before.`;
}

/** Download, then save and stop servers, then install. The app closes while the installer runs. */
async function runUpdate(update: Update) {
  set({ k: "downloading", update, done: 0, total: null });
  try {
    let done = 0;
    await update.download((ev) => {
      if (ev.event === "Started") set({ k: "downloading", update, done: 0, total: ev.data.contentLength ?? null });
      else if (ev.event === "Progress") { done += ev.data.chunkLength; if (phase.k === "downloading") set({ ...phase, done }); }
    });
  } catch (e) {
    const why = errText(e);
    set({ k: "error", msg: /signature/i.test(why)
      ? "The downloaded update failed its safety check (its signature doesn't match), so it was not installed. Nothing was changed."
      : `The download didn't finish (${why}). Nothing was changed. Try again later.`, update });
    return;
  }
  set({ k: "stopping", update });
  let report: StopReport;
  try { report = await appUpdateApi.stopForUpdate(); } catch (e) { set({ k: "error", msg: `Servers couldn't be stopped (${errText(e)}). The update was cancelled.`, update }); return; }
  if (!report.ok) { set({ k: "error", msg: stopText(report), update }); return; }
  set({ k: "installing", update });
  try {
    await update.install(); // Windows closes CubeDock here and the installer takes over.
  } catch (e) {
    await appUpdateApi.aborted().catch(() => {});
    set({ k: "error", msg: `The update couldn't be installed (${errText(e)}). CubeDock is still the old version and works as before. Your servers are stopped; start them again when you're ready.`, update });
  }
}

/** One automatic check per app start, a few seconds after opening. Says nothing if offline. */
export function useStartupUpdateCheck(dev: boolean | undefined) {
  const { toast } = useApp();
  useEffect(() => {
    if (!isTauri() || dev !== false) return;
    const t = setTimeout(() => {
      void checkForAppUpdate().then((u) => { if (u) toast(`CubeDock ${u.version} is available. Open Settings to see what's new and update.`, "info"); });
    }, 4000);
    return () => clearTimeout(t);
  }, [dev, toast]);
}

const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;
const time = (d: Date) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** The "CubeDock updates" row in Settings. */
export function AppUpdatePanel({ version, dev }: { version: string; dev: boolean }) {
  const p = useUpdatePhase();
  const { confirm, toast } = useApp();
  const busy = p.k === "checking" || p.k === "downloading" || p.k === "stopping" || p.k === "installing";
  const upd = "update" in p ? p.update : undefined;
  const ask = (u: Update) => confirm({
    title: `Update CubeDock to ${u.version}?`, action: "Update",
    body: <div className="stack"><p>CubeDock downloads the update first. Then every running server is saved and stopped, and CubeDock closes while the update installs. It opens again when it's done.</p>
      <p>If a server can't confirm that it saved, the update is cancelled and nothing changes. Your servers, worlds, backups and settings are kept.</p></div>,
    onConfirm: () => void runUpdate(u),
  });
  let status: React.ReactNode;
  if (dev) status = <>Updates are checked only in the installed app. This is a development build.</>;
  else switch (p.k) {
    case "idle": status = <>You have CubeDock {version}.</>; break;
    case "checking": status = <>Checking for updates…</>; break;
    case "latest": status = <>You have the latest version ({version}). Checked at {time(p.at)}.</>; break;
    case "available": status = <>Version {p.update.version} is available. You have {version}.</>; break;
    case "downloading": status = <>Downloading {p.update.version}… {p.total ? `${mb(p.done)} of ${mb(p.total)}` : mb(p.done)}</>; break;
    case "stopping": status = <>Saving and stopping servers before the update…</>; break;
    case "installing": status = <>Installing. CubeDock will close and open again.</>; break;
    case "error": status = <>{p.msg}</>; break;
  }
  const pct = p.k === "downloading" && p.total ? Math.round((p.done / p.total) * 100) : null;
  return (
    <div style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }} className="stack">
      <div className="spread">
        <div><b>CubeDock updates</b><div className="small muted" role="status" aria-live="polite">{status}</div></div>
        <div className="row" style={{ flex: "none" }}>
          {upd && (p.k === "available" || p.k === "error") && <button className="btn primary sm" onClick={() => ask(upd)}>Update to {upd.version}</button>}
          <button className="btn sm" disabled={dev || busy} onClick={() => void checkForAppUpdate()}>Check for updates</button>
        </div>
      </div>
      {pct !== null && <div className="progress" role="progressbar" aria-label="Update download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ ["--p" as string]: pct / 100 }} /></div>}
      {upd?.body && (p.k === "available" || p.k === "error") && <details><summary className="small">What's new in {upd.version}</summary><Markdown text={upd.body} openLink={(u) => { api.openProjectLink(u).catch((e) => toast(errText(e), "bad")); }} /></details>}
      <p className="small faint">Checks GitHub when CubeDock starts and when you click Check. Never installs without your click.</p>
    </div>
  );
}
