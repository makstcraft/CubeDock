// Right-click menus. Replaces the browser's menu everywhere except text fields and selected
// text (those keep Windows' own Cut/Copy/Paste/Select all). Opens with the mouse, Shift+F10
// or the Menu key, and is fully keyboard driven.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export type MenuItem =
  | { sep: true }
  | { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean; hint?: string; sep?: false };

type Open = { x: number; y: number; items: MenuItem[]; back: HTMLElement | null };
let setOpenGlobal: ((o: Open | null) => void) | null = null;

/** Open a menu for a mouse or keyboard `contextmenu` event. */
export function openMenu(e: React.MouseEvent | MouseEvent, items: MenuItem[]) {
  const isSep = (i: MenuItem) => "sep" in i && !!i.sep;
  const shown: MenuItem[] = [];
  for (const i of items) { if (isSep(i) && (!shown.length || isSep(shown[shown.length - 1]))) continue; shown.push(i); }
  while (shown.length && isSep(shown[shown.length - 1])) shown.pop();
  if (!shown.length || !setOpenGlobal) return;
  e.preventDefault();
  e.stopPropagation();
  const t = e.currentTarget as HTMLElement | null;
  // Keyboard (Shift+F10 / Menu key) gives no useful mouse position: anchor to the element.
  let x = e.clientX, y = e.clientY;
  if ((x === 0 && y === 0) || e.button === -1) {
    const r = (t ?? (document.activeElement as HTMLElement)).getBoundingClientRect();
    x = r.left + Math.min(24, r.width / 2); y = r.top + Math.min(r.height, 28);
  }
  setOpenGlobal({ x, y, items: shown, back: (document.activeElement as HTMLElement) ?? t });
}

const editable = (el: Element | null) => !!el?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");

export function ContextMenuHost() {
  const [o, setO] = useState<Open | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { setOpenGlobal = setO; return () => { setOpenGlobal = null; }; }, []);

  // No browser menu (Back, Reload, Print…) anywhere, except where Windows' text menu is useful.
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      if (editable(e.target as Element)) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim()) return;
      e.preventDefault();
    };
    window.addEventListener("contextmenu", h);
    return () => window.removeEventListener("contextmenu", h);
  }, []);

  // Keep the menu inside the window (portrait screens, small windows).
  useLayoutEffect(() => {
    if (!o || !ref.current) { setPos(null); return; }
    const r = ref.current.getBoundingClientRect();
    const x = Math.max(4, Math.min(o.x, window.innerWidth - r.width - 4));
    const y = o.y + r.height > window.innerHeight - 4 ? Math.max(4, o.y - r.height) : o.y;
    setPos({ x, y });
  }, [o]);
  // Focus the first item once the menu is placed and visible (hidden elements can't take focus).
  useEffect(() => { if (pos) ref.current?.querySelector<HTMLElement>("[role=menuitem]:not([aria-disabled=true])")?.focus(); }, [pos]);

  useEffect(() => {
    if (!o) return;
    const close = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setO(null); };
    const blur = () => setO(null);
    window.addEventListener("mousedown", close, true);
    window.addEventListener("wheel", blur, true);
    window.addEventListener("resize", blur);
    window.addEventListener("blur", blur);
    return () => { window.removeEventListener("mousedown", close, true); window.removeEventListener("wheel", blur, true); window.removeEventListener("resize", blur); window.removeEventListener("blur", blur); };
  }, [o]);

  if (!o) return null;
  // Focus goes back first, so a dialog opened by the action returns focus to the right place.
  const done = () => { const b = o.back; setO(null); b?.focus?.(); };
  const keys = (e: React.KeyboardEvent) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not([aria-disabled=true])") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus(); }
    else if (e.key === "Home") { e.preventDefault(); items[0]?.focus(); }
    else if (e.key === "End") { e.preventDefault(); items[items.length - 1]?.focus(); }
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); done(); }
    else if (e.key.length === 1 && /\S/.test(e.key)) {
      const n = items.find((el, k) => k > i && el.textContent?.trim().toLowerCase().startsWith(e.key.toLowerCase())) ?? items.find((el) => el.textContent?.trim().toLowerCase().startsWith(e.key.toLowerCase()));
      n?.focus();
    }
  };
  return (
    <div ref={ref} className="ctxmenu" role="menu" aria-label="Actions" onKeyDown={keys} onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos?.x ?? o.x, top: pos?.y ?? o.y, visibility: pos ? "visible" : "hidden" }}>
      {o.items.map((it, k) => "sep" in it && it.sep ? <div key={k} className="ctxsep" role="separator" /> : (() => {
        const m = it as Exclude<MenuItem, { sep: true }>;
        return <button key={k} role="menuitem" tabIndex={-1} className={`ctxitem ${m.danger ? "danger" : ""}`} aria-disabled={m.disabled || undefined} title={m.hint}
          onClick={() => { if (m.disabled) return; done(); m.onSelect(); }}>
          <span className="ctxicon" aria-hidden>{m.icon}</span><span>{m.label}</span>{m.disabled && m.hint && <span className="ctxhint">{m.hint}</span>}
        </button>;
      })())}
    </div>
  );
}
