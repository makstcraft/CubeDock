import { Fragment, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { parseMarkdown, isTrustedNotesLink, inlineText, type Inline } from "../markdown";

/** Release notes as safe, simple formatting. `openLink` opens a trusted link in the browser. */
export function Markdown({ text, openLink, headingLevel = 4 }: { text: string; openLink?: (href: string) => void; headingLevel?: 3 | 4 | 5 }) {
  const blocks = parseMarkdown(text);
  return (
    <div className="md small">
      {blocks.map((b, k) => {
        if (b.t === "h") {
          const lvl = Math.min(6, headingLevel + Math.max(0, b.level - 2));
          const H = `h${lvl}` as "h4";
          return <H key={k} className="md-h">{inl(b.c, openLink)}</H>;
        }
        if (b.t === "ul") return <ul key={k}>{b.items.map((it, j) => <li key={j}>{inl(it, openLink)}</li>)}</ul>;
        if (b.t === "ol") return <ol key={k}>{b.items.map((it, j) => <li key={j}>{inl(it, openLink)}</li>)}</ol>;
        return <p key={k}>{inl(b.c, openLink)}</p>;
      })}
    </div>
  );
}

function inl(c: Inline[], openLink?: (href: string) => void): ReactNode {
  return c.map((n, k) => {
    switch (n.t) {
      case "text": return <Fragment key={k}>{n.v}</Fragment>;
      case "b": return <strong key={k}>{inl(n.c, openLink)}</strong>;
      case "i": return <em key={k}>{inl(n.c, openLink)}</em>;
      case "code": return <code key={k} className="mono">{n.v}</code>;
      case "link": {
        const label = inlineText(n.c);
        if (openLink && isTrustedNotesLink(n.href)) {
          return <a key={k} href={n.href} title="Opens in your web browser"
            onClick={(e) => { e.preventDefault(); openLink(n.href); }}>{inl(n.c, openLink)}<ExternalLink size={12} aria-hidden style={{ marginLeft: 2, verticalAlign: "-1px" }} /><span className="sr-only"> (opens in your web browser)</span></a>;
        }
        return <Fragment key={k}>{inl(n.c, openLink)}{label.trim() !== n.href ? <span className="mono"> ({n.href})</span> : null}</Fragment>;
      }
    }
  });
}
