import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, CheckCircle2, Copy, Eye, EyeOff, Info, X, XCircle } from "lucide-react";
import { statusInfo } from "../data/servers";
import type { ServerStatus } from "../data/types";
import { errText } from "../api";
import { useApp } from "../state";

export function Status({ s }: { s: ServerStatus }) {
  const i = statusInfo[s];
  const anim = s === "starting" || s === "stopping" || s === "restarting" || s === "installing";
  return (
    <span className={`status tone-${i.tone}`} title={i.help}>
      <span className={`g ${anim ? "spin" : ""}`} aria-hidden>{i.glyph}</span>{i.label}
    </span>
  );
}

export function Tone({ tone, children, glyph }: { tone: "ok" | "warn" | "bad" | "info" | "idle"; children: ReactNode; glyph?: string }) {
  const g = glyph ?? { ok: "●", warn: "◆", bad: "▲", info: "◐", idle: "■" }[tone];
  return <span className={`status tone-${tone}`}><span className="g" aria-hidden>{g}</span>{children}</span>;
}

export function CopyBtn({ text, label = "Copy", small = true }: { text: string; label?: string; small?: boolean }) {
  const { toast } = useApp();
  const [done, setDone] = useState(false);
  return (
    <button
      className={`btn ${small ? "sm" : ""} ${label ? "" : "icon"}`}
      aria-label={label ? undefined : "Copy"}
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); } catch { toast("Couldn’t copy: Windows blocked the clipboard. Select the text and press Ctrl+C instead.", "bad"); return; }
        setDone(true); toast(`Copied “${text.length > 40 ? text.slice(0, 40) + "…" : text}”`); setTimeout(() => setDone(false), 1400);
      }}
    >
      {done ? <Check size={13} className="pop tone-ok" /> : <Copy size={13} />}{label && (done ? "Copied" : label)}
    </button>
  );
}

/** One short status or warning line: a glyph (not colour alone) + text, optional help. */
export function Line({ tone, children, help }: { tone: "ok" | "warn" | "bad" | "info"; children: ReactNode; help?: ReactNode }) {
  const g = { ok: "●", warn: "◆", bad: "▲", info: "◐" }[tone];
  return <div className="line small" role={tone === "bad" ? "alert" : undefined}><span className={`g tone-${tone}`} aria-hidden>{g}</span><span>{children}</span>{help}</div>;
}

/** A small "?" that opens a short explanation in place (native disclosure: keyboard and screen readers work). */
export function Help({ label, text, children }: { label: string; text?: string; children: ReactNode }) {
  return <details className={text ? "help text" : "help"}><summary aria-label={label} title={label}>{text ?? "?"}</summary><div className="help-b small">{children}</div></details>;
}

/** Hide every IPv4 address in a text (the port stays visible). */
export const maskIps = (t: string) => t.replace(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, "•••.•••.•••.•••");

export function Address({ value, masked, copyLabel = "Copy" }: { value: string; masked?: boolean; copyLabel?: string }) {
  const [show, setShow] = useState(!masked);
  const shown = show ? value : maskIps(value);
  return (
    <span className="addr">
      <code>{shown}</code>
      {masked && (
        <button className="btn ghost sm icon" onClick={() => setShow(!show)} aria-label={show ? "Hide address" : "Reveal address"} title={show ? "Hide" : "Reveal"}>
          {show ? <EyeOff size={13} /> : <Eye size={13} />}
        </button>
      )}
      <CopyBtn text={value} label={copyLabel} />
    </span>
  );
}

export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (b: boolean) => void; label: string; disabled?: boolean }) {
  return <button className="toggle" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} />;
}

export function Note({ tone = "info", children, title }: { tone?: "info" | "warn" | "bad" | "ok"; children: ReactNode; title?: string }) {
  const I = { info: Info, warn: AlertTriangle, bad: XCircle, ok: CheckCircle2 }[tone];
  return (
    <div className={`note ${tone}`} role={tone === "bad" ? "alert" : undefined}>
      <I size={15} className={`tone-${tone}`} />
      <div className="stack" style={{ gap: 3 }}>{title && <strong>{title}</strong>}<div>{children}</div></div>
    </div>
  );
}

export function Term({ children, tip }: { children: ReactNode; tip: string }) {
  return <abbr className="term" title={tip} tabIndex={0} style={{ textDecoration: "none" }}>{children}</abbr>;
}

export function Modal({ title, children, footer, onClose, wide }: { title: string; children: ReactNode; footer?: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Keep the latest onClose without re-running the focus setup on every render (that moved
  // focus back to the first button whenever the screen behind updated).
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const app = document.querySelector<HTMLElement>(".app");
    app?.setAttribute("inert", "");
    const first = ref.current?.querySelector<HTMLElement>("[data-autofocus]") ?? ref.current?.querySelector<HTMLElement>(".modal-b button, .modal-b input, .modal-b select, .modal-b textarea, .modal-f button");
    first?.focus();
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); closeRef.current(); return; }
      if (e.key !== "Tab" || !ref.current) return;
      const f = [...ref.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select, textarea, a[href], summary")];
      if (!f.length) return;
      const a = f[0], z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    window.addEventListener("keydown", k);
    return () => { window.removeEventListener("keydown", k); app?.removeAttribute("inert"); prev?.focus?.(); };
  }, []);
  // Rendered outside .app (which is made inert), so dialogs opened from inside a screen still work.
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && closeRef.current()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby="modal-title" ref={ref}>
        <div className="modal-h"><h2 id="modal-title">{title}</h2><button className="btn ghost sm icon" onClick={() => closeRef.current()} aria-label="Close"><X size={14} /></button></div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmHost() {
  const { confirmState: c, closeConfirm } = useApp();
  if (!c) return null;
  return (
    <Modal title={c.title} onClose={closeConfirm} footer={<>
      <button className="btn" onClick={closeConfirm} data-autofocus={c.danger ? "" : undefined}>Cancel</button>
      <button className={`btn ${c.danger ? "danger-solid" : "primary"}`} onClick={() => { c.onConfirm(); closeConfirm(); }}>{c.action}</button>
    </>}>
      {c.body}
    </Modal>
  );
}

export function Toasts() {
  const { toasts, dismissToast } = useApp();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          {t.tone === "bad" ? <XCircle size={14} className="tone-bad" /> : <CheckCircle2 size={14} className={`tone-${t.tone}`} />}{t.msg}{t.undo && <button className="btn sm" onClick={() => { t.undo!(); dismissToast(t.id); }}>Undo</button>}
        </div>
      ))}
    </div>
  );
}

export function Spark({ data, color = "var(--accent)", w = 120, h = 28, max }: { data: number[]; color?: string; w?: number; h?: number; max?: number }) {
  const m = max ?? Math.max(...data) * 1.1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - (v / m) * h}`).join(" ");
  return <svg className="spark" width={w} height={h} aria-hidden><polyline className="draw" pathLength={1} points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => <button key={o.v} aria-pressed={value === o.v} onClick={() => onChange(o.v)}>{o.l}</button>)}
    </div>
  );
}

export function useTicker(active: boolean, ms: number, max: number) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    setN(0);
    const t = setInterval(() => setN((x) => (x >= max ? x : x + 1)), ms);
    return () => clearInterval(t);
  }, [active, ms, max]);
  return n;
}

/** Honest placeholder for parts of the approved UI that arrive in a later version. */
export function Later({ what, phase, children }: { what: string; phase: string; children?: ReactNode }) {
  return (
    <div className="empty" style={{ paddingTop: 48 }}>
      <span className="tag">Coming in a later version</span>
      <h2>{what} isn’t available yet</h2>
      <p style={{ maxWidth: 520 }}>This part of CubeDock arrives with {phase}. Nothing here is set up for you yet{children ? "" : "."}</p>
      {children}
    </div>
  );
}

/** Small "later" label for a disabled control. */
export const LaterTag = () => <span className="tag" title="Coming in a later version">Later</span>;

/** Noob mode tip: short, dismissible, shown only when Noob mode is on in Settings. */
/** True when Noob mode (extra explanations) is on in Settings. */
export function useNoob() { const { settings } = useApp(); return !!settings?.noobMode; }

/** Explanation text shown only in Noob mode. With `sr`, screen readers still get it when hidden
 *  (for text summaries that stand in for a graph). */
export function Explain({ children, sr }: { children: ReactNode; sr?: boolean }) {
  const noob = useNoob();
  if (noob) return <>{children}</>;
  return sr ? <div className="sr-only">{children}</div> : null;
}

export function Tip({ id, children }: { id: string; children: ReactNode }) {
  const { settings, saveSettings, toast } = useApp();
  if (!settings?.noobMode || settings.dismissedTips.includes(id)) return null;
  return (
    <div className="note info tip" role="note">
      <Info size={15} className="tone-info" />
      <div className="small" style={{ flex: 1 }}><b>Tip: </b>{children}</div>
      <button className="btn ghost sm icon" aria-label="Close this tip" title="Close this tip" onClick={() => void saveSettings({ dismissedTips: [...settings.dismissedTips, id] }).catch((e) => toast(`Tip not hidden: ${errText(e)}`, "bad"))}><X size={13} /></button>
    </div>
  );
}
