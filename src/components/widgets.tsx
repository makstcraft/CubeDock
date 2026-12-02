// Shared interactive widgets:
// command palette (Ctrl+K), stepper, and a file drop zone with a picker fallback.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { serverMenu, useServerActions } from "./serverActions";
import { DEMO } from "../api";
import type { MenuItem } from "./ContextMenu";
import { Minus, Plus, Search, Upload } from "lucide-react";
import { useApp, type ServerTab } from "../state";

/* ---------- Command palette ------------------------------------------- */
interface Cmd { id: string; label: string; group: string; keywords?: string; run: () => void }

export function CommandPalette() {
  const { go, servers, setTheme, theme } = useApp();
  const acts = useServerActions();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); opener.current = document.activeElement as HTMLElement; setOpen((o) => !o); }
    };
    const onOpen = () => { opener.current = document.activeElement as HTMLElement; setOpen(true); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("open-palette", onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("open-palette", onOpen); };
  }, []);
  useEffect(() => { if (open) { setQ(""); setActive(0); setTimeout(() => inputRef.current?.focus(), 0); } else opener.current?.focus?.(); }, [open]);

  const tabs: [ServerTab, string][] = [["overview", "Overview"], ["connect", "Connect"], ["players", "Players"], ["mods", "Plugins & mods"], ["backups", "Backups"], ["config", "Server settings"], ["files", "Files"], ["worlds", "Worlds"], ["map", "Map"]];
  const cmds: Cmd[] = useMemo(() => [
    { id: "home", label: "All servers", group: "Go to", run: () => go({ name: "home" }) },
    { id: "new", label: "Create server", group: "Actions", keywords: "new wizard add", run: () => go({ name: "wizard" }) },
    ...(DEMO ? [{ id: "fix", label: "Fix a problem", group: "Actions", keywords: "troubleshoot diagnose crash", run: () => go({ name: "fix" }) }] : []),
    { id: "import", label: "Import a server", group: "Actions", run: () => go({ name: "import" }) },
    { id: "settings", label: "App settings", group: "Go to", keywords: "preferences", run: () => go({ name: "settings" }) },
    { id: "theme", label: `Switch to ${theme === "dark" ? "light" : "dark"} theme`, group: "Actions", keywords: "appearance mode", run: () => setTheme(theme === "dark" ? "light" : "dark") },
    ...servers.flatMap((s) => tabs.map(([t, l]) => ({ id: `${s.id}-${t}`, label: `${s.name}: ${l}`, group: "Servers", keywords: `${s.software} ${s.version}`, run: () => go({ name: "server", id: s.id, tab: t }) }))),
    // The same actions as the server's right-click menu, only those valid right now.
    ...(DEMO ? [] : servers.flatMap((s) => serverMenu(s, acts).flatMap((m, k) => "sep" in m && m.sep ? [] : (() => { const it = m as Exclude<MenuItem, { sep: true }>; return it.disabled ? [] : [{ id: `${s.id}-act-${k}`, label: `${s.name}: ${it.label.replace(/…$/, "")}`, group: "Server actions", keywords: `${s.software} action`, run: it.onSelect }]; })()))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [servers, theme, go, setTheme]);

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = cmds.filter((c) => { const h = (c.label + " " + (c.keywords ?? "") + " " + c.group).toLowerCase(); return words.every((w) => h.includes(w)); }).slice(0, 40);
  if (!open) return null;
  const run = (c: Cmd) => { setOpen(false); setTimeout(c.run, 0); };

  return (
    <div className="scrim palette-scrim" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette-in"><Search size={15} aria-hidden />
          <input ref={inputRef} value={q} placeholder="Type a command or server name" aria-label="Search commands" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={list[active] ? `pc-${list[active].id}` : undefined}
            onChange={(e) => { setQ(e.target.value); setActive(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % Math.max(1, list.length)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + list.length) % Math.max(1, list.length)); }
              // preventDefault: focus returns to the opener, and the same Enter must not press it again.
              else if (e.key === "Enter" && list[active]) { e.preventDefault(); run(list[active]); }
              else if (e.key === "Escape") setOpen(false);
              else if (e.key === "Tab") e.preventDefault();
            }} />
          <kbd>Esc</kbd></div>
        <ul id="palette-list" role="listbox" className="palette-list">
          {list.map((c, i) => (
            <li key={c.id} id={`pc-${c.id}`} role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => run(c)}>
              <span>{c.label}</span><span className="faint small">{c.group}</span>
            </li>
          ))}
          {list.length === 0 && <li className="faint" role="option" aria-selected="false" aria-disabled="true">No commands match “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}

/* ---------- Stepper (small whole-number ranges, typing kept) ------------ */
export function Stepper({ value, onChange, min, max, label, unit }: { value: number; onChange: (n: number) => void; min: number; max: number; label: string; unit?: string }) {
  const [text, setText] = useState(String(value));
  const [note, setNote] = useState("");
  useEffect(() => setText(String(value)), [value]);
  const set = (n: number) => { const c = Math.min(max, Math.max(min, n)); onChange(c); setNote(c !== n ? `Kept to ${c} (allowed ${min}–${max}).` : ""); };
  return (
    <div className="stack" style={{ gap: 4 }}>
      <div className="stepper">
        <button type="button" className="btn icon" aria-label={`Decrease ${label}`} disabled={value <= min} onClick={() => set(value - 1)}><Minus size={14} /></button>
        <input className="input num" inputMode="numeric" role="spinbutton" aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} value={text}
          onChange={(e) => {
            const t = e.target.value.replace(/[^\d]/g, ""); setText(t);
            // Report a typed number straight away when it is allowed, so "unsaved changes" and Save
            // react while typing; out-of-range text is only corrected when leaving the field.
            const n = parseInt(t, 10); if (t !== "" && n >= min && n <= max && n !== value) { onChange(n); setNote(""); }
          }}
          onBlur={() => set(parseInt(text, 10) || min)}
          onKeyDown={(e) => { if (e.key === "ArrowUp") { e.preventDefault(); set(value + 1); } if (e.key === "ArrowDown") { e.preventDefault(); set(value - 1); } if (e.key === "Enter") set(parseInt(text, 10) || min); }} />
        <button type="button" className="btn icon" aria-label={`Increase ${label}`} disabled={value >= max} onClick={() => set(value + 1)}><Plus size={14} /></button>
        {unit && <span className="muted small">{unit}</span>}
      </div>
      {note && <span className="hint" role="status">{note}</span>}
    </div>
  );
}

/* ---------- File drop zone (drop + visible picker; drag never the only way) */
export function DropZone({ accept, label, hint, onFiles, children }: { accept: string; label: string; hint?: string; onFiles: (names: string[]) => void; children?: ReactNode }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={`dropzone ${over ? "over" : ""}`}
      onDragEnter={(e) => { e.preventDefault(); setOver(true); }}
      onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => { e.preventDefault(); setOver(false); onFiles([...e.dataTransfer.files].map((f) => f.name)); }}>
      <Upload size={16} aria-hidden />
      <span>{over ? "Drop to add" : label}</span>
      <button type="button" className="btn sm" onClick={() => input.current?.click()}>Choose file…</button>
      <input ref={input} type="file" accept={accept} hidden onChange={(e) => { onFiles([...(e.target.files ?? [])].map((f) => f.name)); e.target.value = ""; }} />
      {hint && <span className="hint" style={{ flexBasis: "100%" }}>{hint}</span>}
      {children}
    </div>
  );
}
