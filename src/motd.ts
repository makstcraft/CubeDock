// MOTD editor model. The owner types plain text with **bold** and *italic*; the toolbar adds
// __underline__, ~~strikethrough~~, {colour|text} and {from>to|text} (gradient).
// It converts to MiniMessage (MiniMOTD) or legacy § codes (server.properties), and back.

export type Span = { text: string; b?: boolean; i?: boolean; u?: boolean; s?: boolean; color?: string; grad?: [string, string] };

export const LEGACY: Record<string, { code: string; hex: string; label: string }> = {
  black: { code: "0", hex: "#000000", label: "Black" }, dark_blue: { code: "1", hex: "#0000AA", label: "Dark blue" },
  dark_green: { code: "2", hex: "#00AA00", label: "Dark green" }, dark_aqua: { code: "3", hex: "#00AAAA", label: "Dark aqua" },
  dark_red: { code: "4", hex: "#AA0000", label: "Dark red" }, dark_purple: { code: "5", hex: "#AA00AA", label: "Purple" },
  gold: { code: "6", hex: "#FFAA00", label: "Gold" }, gray: { code: "7", hex: "#AAAAAA", label: "Grey" },
  dark_gray: { code: "8", hex: "#555555", label: "Dark grey" }, blue: { code: "9", hex: "#5555FF", label: "Blue" },
  green: { code: "a", hex: "#55FF55", label: "Green" }, aqua: { code: "b", hex: "#55FFFF", label: "Aqua" },
  red: { code: "c", hex: "#FF5555", label: "Red" }, light_purple: { code: "d", hex: "#FF55FF", label: "Pink" },
  yellow: { code: "e", hex: "#FFFF55", label: "Yellow" }, white: { code: "f", hex: "#FFFFFF", label: "White" },
};
const byCode = Object.fromEntries(Object.entries(LEGACY).map(([n, v]) => [v.code, n]));
const COLOR = /^(#[0-9a-fA-F]{6}|[a-z_]+)$/;
export const isColor = (c: string) => COLOR.test(c) && (c.startsWith("#") || c in LEGACY);
export const hexOf = (c: string) => (c.startsWith("#") ? c : LEGACY[c]?.hex ?? "#FFFFFF");

/** Parse the editor's text for one line into styled spans. Unknown markers stay as text. */
export function parse(src: string): Span[] {
  const out: Span[] = [];
  const st = { b: false, i: false, u: false, s: false };
  let color: string | undefined, grad: [string, string] | undefined, close = false;
  let buf = "";
  const flush = () => { if (buf) out.push({ text: buf, ...(st.b && { b: true }), ...(st.i && { i: true }), ...(st.u && { u: true }), ...(st.s && { s: true }), ...(color && { color }), ...(grad && { grad }) }); buf = ""; };
  for (let k = 0; k < src.length;) {
    const two = src.slice(k, k + 2);
    if (two === "**") { flush(); st.b = !st.b; k += 2; continue; }
    if (two === "__") { flush(); st.u = !st.u; k += 2; continue; }
    if (two === "~~") { flush(); st.s = !st.s; k += 2; continue; }
    if (src[k] === "*") { flush(); st.i = !st.i; k += 1; continue; }
    if (src[k] === "{" && !close) {
      const m = /^\{([#a-zA-Z0-9_]+)(?:>([#a-zA-Z0-9_]+))?\|/.exec(src.slice(k));
      if (m && isColor(m[1]) && (!m[2] || isColor(m[2]))) { flush(); if (m[2]) grad = [m[1], m[2]]; else color = m[1]; close = true; k += m[0].length; continue; }
    }
    if (src[k] === "}" && close) { flush(); color = undefined; grad = undefined; close = false; k += 1; continue; }
    buf += src[k]; k += 1;
  }
  flush();
  return out;
}

const tagColor = (c: string) => (c.startsWith("#") ? c.toUpperCase() : c);

/** MiniMessage for MiniMOTD. User text is escaped so "<" can't become a tag. */
export function toMini(spans: Span[]): string {
  return spans.map((p) => {
    let t = p.text.replace(/\\/g, "\\\\").replace(/</g, "\\<");
    if (p.s) t = `<strikethrough>${t}</strikethrough>`;
    if (p.u) t = `<underlined>${t}</underlined>`;
    if (p.i) t = `<italic>${t}</italic>`;
    if (p.b) t = `<bold>${t}</bold>`;
    if (p.grad) t = `<gradient:${tagColor(p.grad[0])}:${tagColor(p.grad[1])}>${t}</gradient>`;
    else if (p.color) t = `<color:${tagColor(p.color)}>${t}</color>`;
    return t;
  }).join("");
}

/** Nearest of the 16 legacy colours (for previewing hex colours in legacy mode we refuse instead). */
export function legacyProblems(spans: Span[]): string[] {
  const p: string[] = [];
  if (spans.some((x) => x.grad)) p.push("Gradients need MiniMOTD.");
  if (spans.some((x) => x.color?.startsWith("#"))) p.push("Custom colours need MiniMOTD. Pick one of the 16 Minecraft colours instead.");
  return p;
}

/** Legacy § codes for server.properties. Throws if a span uses something legacy can't show. */
export function toLegacy(spans: Span[]): string {
  if (legacyProblems(spans).length) throw new Error(legacyProblems(spans).join(" "));
  return spans.map((p) => "§r" + (p.color ? "§" + LEGACY[p.color].code : "") + (p.b ? "§l" : "") + (p.i ? "§o" : "") + (p.u ? "§n" : "") + (p.s ? "§m" : "") + p.text).join("").replace(/^§r/, "");
}

const esc = (t: string) => t.replace(/\*/g, "∗").replace(/_{2}/g, "_​_").replace(/~{2}/g, "~​~").replace(/[{}]/g, (c) => (c === "{" ? "｛" : "｝"));

/** Back to editor text. Markers in the text itself are swapped for look-alikes so they stay text. */
export function toEditor(spans: Span[]): string {
  return spans.map((p) => {
    let t = esc(p.text);
    if (p.s) t = `~~${t}~~`;
    if (p.u) t = `__${t}__`;
    if (p.i) t = `*${t}*`;
    if (p.b) t = `**${t}**`;
    if (p.grad) t = `{${p.grad[0]}>${p.grad[1]}|${t}}`;
    else if (p.color) t = `{${p.color}|${t}}`;
    return t;
  }).join("");
}

export interface Imported { lines: [string, string]; lost: string[] }

/** Read a server.properties MOTD (§ codes, \n between lines). Reports what can't be kept. */
export function fromLegacy(motd: string): Imported {
  const lost = new Set<string>();
  const lines = motd.split("\n");
  if (lines.length > 2) lost.add("lines after the second");
  const conv = (l: string) => {
    const spans: Span[] = [];
    let cur: Span = { text: "" };
    const push = () => { if (cur.text) spans.push(cur); };
    for (let k = 0; k < l.length; k++) {
      if (l[k] === "§" && k + 1 < l.length) {
        const c = l[++k].toLowerCase();
        push();
        const keep = { ...cur, text: "" };
        if (c in byCode) cur = { text: "", color: byCode[c] };
        else if (c === "r") cur = { text: "" };
        else if (c === "l") cur = { ...keep, b: true };
        else if (c === "o") cur = { ...keep, i: true };
        else if (c === "n") cur = { ...keep, u: true };
        else if (c === "m") cur = { ...keep, s: true };
        else if (c === "k") { lost.add("scrambled (§k) text"); cur = keep; }
        else if (c === "x") { lost.add("hex colour codes"); cur = keep; }
        else cur = keep;
        continue;
      }
      cur.text += l[k];
    }
    push();
    return toEditor(spans);
  };
  return { lines: [conv(lines[0] ?? ""), conv(lines[1] ?? "")], lost: [...lost] };
}

/** Read MiniMOTD MiniMessage. Only tags the editor can show are understood; others are reported. */
export function fromMini(line: string): { text: string; lost: string[] } {
  const lost = new Set<string>();
  const spans: Span[] = [];
  const stack: { tag: string; set: Partial<Span> }[] = [];
  const style = (): Partial<Span> => Object.assign({}, ...stack.map((s) => s.set));
  let buf = "";
  const flush = () => { if (buf) spans.push({ ...style(), text: buf } as Span); buf = ""; };
  for (let k = 0; k < line.length;) {
    if (line[k] === "\\" && k + 1 < line.length) { buf += line[k + 1]; k += 2; continue; }
    if (line[k] === "<") {
      const end = line.indexOf(">", k);
      if (end < 0) { buf += line.slice(k); break; }
      const raw = line.slice(k + 1, end); k = end + 1;
      flush();
      if (raw.startsWith("/")) { const n = raw.slice(1).split(":")[0]; const at = stack.map((s) => s.tag).lastIndexOf(n); if (at >= 0) stack.splice(at); continue; }
      if (raw === "reset" || raw === "r") { stack.length = 0; continue; }
      const [n, ...args] = raw.split(":");
      const named = n.toLowerCase();
      const set: Partial<Span> | null =
        named === "bold" || named === "b" ? { b: true } : named === "italic" || named === "i" || named === "em" ? { i: true } :
        named === "underlined" || named === "u" ? { u: true } : named === "strikethrough" || named === "st" ? { s: true } :
        (named === "color" || named === "colour" || named === "c") && args[0] && isColor(args[0].toLowerCase().startsWith("#") ? args[0] : args[0].toLowerCase()) ? { color: args[0].startsWith("#") ? args[0] : args[0].toLowerCase(), grad: undefined } :
        isColor(raw.startsWith("#") ? raw : named) ? { color: raw.startsWith("#") ? raw : named, grad: undefined } :
        named === "gradient" && args.length >= 2 && args.slice(0, 2).every((a) => isColor(a.startsWith("#") ? a : a.toLowerCase())) ? { grad: [args[0], args[1]] as [string, string], color: undefined } : null;
      if (!set) { lost.add(`<${n}>`); continue; }
      if (named === "gradient" && args.length > 2) lost.add("gradients with more than two colours (first two kept)");
      stack.push({ tag: named === "c" || named === "colour" ? "color" : named, set });
      continue;
    }
    buf += line[k]; k += 1;
  }
  flush();
  return { text: toEditor(spans), lost: [...lost] };
}

/** Per-character colours for a gradient preview. */
export function gradientAt(a: string, b: string, t: number) {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(hexOf(h).slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(",")})`;
}

/** Visible length (Minecraft cuts long lines; about 45 characters fit the server list). */
export const visibleLength = (spans: Span[]) => spans.reduce((n, s) => n + s.text.length, 0);
