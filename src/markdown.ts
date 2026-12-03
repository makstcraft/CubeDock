// Small, safe Markdown subset for release notes: headings, bullet and numbered lists, paragraphs,
// **bold**, *italic*, `code` and [links](https://...). Output is plain data rendered by React, so
// raw HTML in the notes is shown as text, never parsed or injected.

export type Inline =
  | { t: "text"; v: string }
  | { t: "b"; c: Inline[] }
  | { t: "i"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inline[] };

export type Block =
  | { t: "h"; level: number; c: Inline[] }
  | { t: "ul"; items: Inline[][] }
  | { t: "ol"; items: Inline[][] }
  | { t: "p"; c: Inline[] };

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s{0,3}[-*+]\s+(.*)$/;
const NUMBERED = /^\s{0,3}\d{1,3}[.)]\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const CONTINUATION = /^\s{2,}\S/;

/** Lines like "Changed:" in the plain-text notes CubeDock 0.2.x published act as headings. */
const LABEL = /^[A-Z][A-Za-z ]{1,30}:$/;

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let para: string[] = [];
  let list: { t: "ul" | "ol"; items: string[] } | null = null;
  const flushPara = () => { if (para.length) { out.push({ t: "p", c: parseInline(para.join(" ")) }); para = []; } };
  const flushList = () => { if (list) { out.push({ t: list.t, items: list.items.map(parseInline) }); list = null; } };
  for (const raw of lines) {
    const line = raw.replace(/\t/g, "  ");
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if (RULE.test(line)) { flushPara(); flushList(); continue; }
    const h = HEADING.exec(line);
    if (h) { flushPara(); flushList(); out.push({ t: "h", level: h[1].length, c: parseInline(h[2]) }); continue; }
    const b = BULLET.exec(line) ?? null;
    const n = b ? null : NUMBERED.exec(line);
    if (b || n) {
      flushPara();
      const kind = b ? "ul" : "ol";
      if (list && list.t !== kind) flushList();
      if (!list) list = { t: kind, items: [] };
      list.items.push((b ?? n)![1].trim());
      continue;
    }
    if (list && CONTINUATION.test(line)) { list.items[list.items.length - 1] += " " + line.trim(); continue; }
    flushList();
    if (!para.length && LABEL.test(line.trim())) { out.push({ t: "h", level: 3, c: [{ t: "text", v: line.trim().slice(0, -1) }] }); continue; }
    para.push(line.trim());
  }
  flushPara(); flushList();
  return out;
}

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const push = (n: Inline) => { if (text) { out.push({ t: "text", v: text }); text = ""; } out.push(n); };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length && /[\\`*_[\]()#+\-.!<>]/.test(s[i + 1])) { text += s[i + 1]; i += 2; continue; }
    if (ch === "`") {
      const end = s.indexOf("`", i + 1);
      if (end > i) { push({ t: "code", v: s.slice(i + 1, end) }); i = end + 1; continue; }
    }
    if ((ch === "*" || ch === "_") && s[i + 1] === ch) {
      const end = s.indexOf(ch + ch, i + 2);
      if (end > i + 2) { push({ t: "b", c: parseInline(s.slice(i + 2, end)) }); i = end + 2; continue; }
    }
    if ((ch === "*" || ch === "_") && s[i + 1] !== ch && s[i + 1] !== " " && s[i + 1] !== undefined) {
      // Underscores inside words (file_name) stay literal.
      const wordBefore = ch === "_" && i > 0 && /\w/.test(s[i - 1]);
      const end = s.indexOf(ch, i + 1);
      if (!wordBefore && end > i + 1 && s[end - 1] !== " " && !(ch === "_" && /\w/.test(s[end + 1] ?? ""))) {
        push({ t: "i", c: parseInline(s.slice(i + 1, end)) }); i = end + 1; continue;
      }
    }
    if (ch === "[") {
      const close = s.indexOf("](", i + 1);
      const end = close > 0 ? s.indexOf(")", close + 2) : -1;
      if (close > i && end > close) {
        push({ t: "link", href: s.slice(close + 2, end).trim(), c: parseInline(s.slice(i + 1, close)) });
        i = end + 1; continue;
      }
    }
    text += ch; i++;
  }
  if (text) out.push({ t: "text", v: text });
  return out;
}

/** Links that open in the browser: https on github.com under the CubeDock repository only.
 * Any other link is shown as its text plus the address, not clickable. Rust checks again. */
export function isTrustedNotesLink(href: string): boolean {
  let u: URL;
  try { u = new URL(href); } catch { return false; }
  return u.protocol === "https:" && u.hostname === "github.com" && !u.username && !u.password && !u.port
    && /^\/makstcraft\/CubeDock(\/|$)/.test(u.pathname);
}

export function inlineText(c: Inline[]): string {
  return c.map((n) => n.t === "text" || n.t === "code" ? n.v : inlineText(n.c)).join("");
}
