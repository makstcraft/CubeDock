// Repeating UI refresh that pauses while the window is hidden (minimised or closed to the tray),
// and refreshes once as soon as it is visible again. Returns a stop function.
// Background work that must keep running (servers, backups, sleep) lives in Rust, not here.
export function poll(fn: () => unknown, ms: number): () => void {
  const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
  const t = setInterval(() => { if (!hidden()) fn(); }, ms);
  const onVis = () => { if (!hidden()) fn(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
  return () => { clearInterval(t); if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis); };
}
