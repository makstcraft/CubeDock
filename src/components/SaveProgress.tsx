import { useEffect, useState } from "react";
import { DEMO, fmtBytes, on, type SafetyBackup } from "../api";

/**
 * While a save is running, shows what the automatic backup is doing, with real numbers from the
 * backend ("Backing up 45 MB of 210 MB"). A big world can take a minute or more to zip, and a
 * plain "Saving…" for that long looks as if nothing happens.
 */
export function useSafetyBackup(id: string, active: boolean): string {
  const [p, setP] = useState<SafetyBackup | null>(null);
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (!active || DEMO) { setP(null); setSecs(0); return; }
    let un: (() => void) | undefined;
    let dead = false;
    void on.safetyBackup((x) => { if (x.id === id) setP(x.finished ? null : x); }).then((u) => { if (dead) u(); else un = u; });
    const t0 = Date.now();
    const timer = setInterval(() => setSecs(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => { dead = true; un?.(); clearInterval(timer); };
  }, [id, active]);
  if (!active) return "";
  return saveLine(p, secs);
}

/** Text for the save status line. Exported for tests. */
export function saveLine(p: SafetyBackup | null, secs: number): string {
  const t = secs >= 5 ? ` (${secs} s)` : "";
  if (!p) return `Saving…${t}`;
  if (p.total > 0) {
    const pct = Math.min(100, Math.floor((p.done / p.total) * 100));
    return `Making a backup first: ${fmtBytes(p.done)} of ${fmtBytes(p.total)} (${pct}%)${t}. Your change is written right after.`;
  }
  if (p.step === "Saving the world") return `The server is saving the world before the backup${t}…`;
  return `Making a backup first${t}…`;
}
