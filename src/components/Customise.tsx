// "Customise" edit mode shared by Home and the server Overview (Phase 3D).
// Drag-and-drop: handle ≥24px with grab cursor, insertion line, Esc cancels, keyboard pick-up with
// Space and arrows plus announcements, click-only Move up/down/Move to…. Save, Cancel and Reset to
// default; nothing changes until Save. Hidden sections say "Hidden" (not colour alone). Live-region status.
import { useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, GripVertical, LayoutGrid as GridIcon } from "lucide-react";
import { defaults, move, setHidden, setSize, type SectionDef, type Size, type Slot } from "../layout";
import { Seg } from "./ui";

export function useLayoutEditor<E = null>(saved: Slot[], defs: SectionDef[], persist: (s: Slot[], extra: E) => void, savedExtra?: E, defaultExtra?: E) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Slot[]>(saved);
  const [current, setCurrent] = useState<Slot[]>(saved);
  const [xDraft, setXDraft] = useState<E>(savedExtra as E);
  const [xCurrent, setXCurrent] = useState<E>(savedExtra as E);
  const [say, setSay] = useState("");
  return {
    editing, slots: editing ? draft : current, extra: editing ? xDraft : xCurrent, say, setSay,
    start: () => { setDraft(current); setXDraft(xCurrent); setEditing(true); setSay("Customise mode. Move, resize, show or hide sections, then choose Save layout."); },
    cancel: () => { setEditing(false); setDraft(current); setXDraft(xCurrent); setSay("Layout changes cancelled."); },
    save: () => { persist(draft, xDraft); setCurrent(draft); setXCurrent(xDraft); setEditing(false); setSay("Layout saved."); },
    reset: () => { setDraft(defaults(defs)); if (defaultExtra !== undefined) setXDraft(defaultExtra); setSay("Default layout restored. Choose Save layout to keep it."); },
    change: (s: Slot[]) => setDraft(s),
    changeExtra: (e: E) => setXDraft(e),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ed = ReturnType<typeof useLayoutEditor<any>>;

export function CustomiseBar({ ed, extra }: { ed: Ed; extra?: ReactNode }) {
  return (
    <>
      {!ed.editing ? <button className="btn" onClick={ed.start}><GridIcon size={14} aria-hidden />Customise</button>
        : <div className="row wrap cz-bar" role="group" aria-label="Customise layout">
          {extra}
          <button className="btn" onClick={ed.reset}>Reset to default</button>
          <button className="btn" onClick={ed.cancel}>Cancel</button>
          <button className="btn primary" onClick={ed.save}>Save layout</button>
        </div>}
      <span className="sr-only" role="status" aria-live="polite">{ed.say}</span>
    </>
  );
}

export function LayoutGrid({ ed, defs, render }: { ed: Ed; defs: SectionDef[]; render: (id: string) => ReactNode }) {
  const [held, setHeld] = useState<{ id: string; from: number } | null>(null);
  const [over, setOver] = useState<{ i: number; after: boolean } | null>(null);
  const dragId = useRef<string | null>(null);
  const label = (id: string) => defs.find((d) => d.id === id)?.label ?? id;
  const slots = ed.slots;
  const n = slots.length;
  const moveTo = (id: string, to: number, announce = true) => {
    const from = slots.findIndex((s) => s.id === id);
    const next = move(slots, from, to);
    ed.change(next);
    if (announce) ed.setSay(`${label(id)} moved to position ${next.findIndex((s) => s.id === id) + 1} of ${n}.`);
  };

  if (!ed.editing) {
    return <div className="lg">{slots.filter((s) => !s.hidden).map((s) => { const body = render(s.id); return body ? <div key={s.id} className={`lg-cell ${s.size}`}>{body}</div> : null; })}</div>;
  }
  return (
    <div className="lg editing">
      <p className="small muted lg-help">Drag a section by its handle, or focus the handle and press Space, then the arrow keys, then Space again (Esc puts it back). The buttons do the same. Sections marked “Always shown” can show errors or safety warnings, so they can’t be hidden.</p>
      {slots.map((s, i) => {
        const d = defs.find((x) => x.id === s.id);
        const isHeld = held?.id === s.id;
        return (
          <div key={s.id} className={`lg-cell ${s.size} ${s.hidden ? "is-hidden" : ""} ${isHeld ? "is-held" : ""} ${over?.i === i ? (over.after ? "drop-after" : "drop-before") : ""}`}
            onDragOver={(e) => { if (!dragId.current) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); setOver({ i, after: e.clientY > r.top + r.height / 2 }); }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => { e.preventDefault(); const id = dragId.current; dragId.current = null; setOver(null); if (!id) return; const from = slots.findIndex((x) => x.id === id); let to = over?.after ? i + 1 : i; if (from < to) to -= 1; moveTo(id, to); }}>
            <div className="lg-tools">
              <button className="lg-handle" draggable aria-pressed={isHeld} aria-label={`Move ${label(s.id)}, position ${i + 1} of ${n}`} aria-describedby="lg-kbd"
                onDragStart={(e) => { dragId.current = s.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", s.id); }}
                onDragEnd={() => { dragId.current = null; setOver(null); }}
                onKeyDown={(e) => {
                  if (e.key === " " || e.key === "Enter") { e.preventDefault(); if (isHeld) { setHeld(null); ed.setSay(`${label(s.id)} dropped at position ${i + 1} of ${n}.`); } else { setHeld({ id: s.id, from: i }); ed.setSay(`${label(s.id)} picked up. Use the arrow keys, then Space to drop, or Esc to cancel.`); } }
                  else if (isHeld && (e.key === "ArrowUp" || e.key === "ArrowLeft")) { e.preventDefault(); moveTo(s.id, i - 1); }
                  else if (isHeld && (e.key === "ArrowDown" || e.key === "ArrowRight")) { e.preventDefault(); moveTo(s.id, i + 1); }
                  else if (isHeld && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); moveTo(s.id, held!.from, false); setHeld(null); ed.setSay(`Move cancelled. ${label(s.id)} is back at position ${held!.from + 1}.`); }
                }}
                onBlur={() => { if (isHeld) setHeld(null); }}><GripVertical size={16} aria-hidden /></button>
              <b className="lg-name">{label(s.id)}</b>
              {s.hidden ? <span className="tag">Hidden</span> : d?.locked ? <span className="tag">Always shown</span> : null}
              <span className="grow" />
              <button className="btn sm icon" aria-label={`Move ${label(s.id)} up`} disabled={i === 0} onClick={() => moveTo(s.id, i - 1)}><ArrowUp size={14} aria-hidden /></button>
              <button className="btn sm icon" aria-label={`Move ${label(s.id)} down`} disabled={i === n - 1} onClick={() => moveTo(s.id, i + 1)}><ArrowDown size={14} aria-hidden /></button>
              <select className="input lg-moveto" aria-label={`Move ${label(s.id)} to position`} value={i} onChange={(e) => moveTo(s.id, +e.target.value)}>
                {slots.map((_, k) => <option key={k} value={k}>Position {k + 1}</option>)}
              </select>
              <Seg label={`Width of ${label(s.id)}`} value={s.size} onChange={(v: Size) => { ed.change(setSize(slots, s.id, v)); ed.setSay(`${label(s.id)}: ${v === "full" ? "full width" : "half width"}.`); }} options={[{ v: "full", l: "Full" }, { v: "half", l: "Half" }]} />
              {d?.locked ? <span className="small muted">Can’t be hidden</span>
                : <label className="check"><input type="checkbox" checked={!s.hidden} aria-label={`Show ${label(s.id)}`} onChange={(e) => { ed.change(setHidden(slots, s.id, !e.target.checked, defs)); ed.setSay(`${label(s.id)} ${e.target.checked ? "shown" : "hidden"}.`); }} /><span>Show</span></label>}
            </div>
            {!s.hidden && (render(s.id) ? <div className="lg-preview" {...{ inert: "" }} aria-hidden>{render(s.id)}</div> : <p className="small muted" style={{ margin: 0 }}>Nothing to show right now. It appears here when there is something.</p>)}
          </div>
        );
      })}
      <span id="lg-kbd" className="sr-only">Press Space to pick up, arrow keys to move, Space to drop, Escape to cancel.</span>
    </div>
  );
}
