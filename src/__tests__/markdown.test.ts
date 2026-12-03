import { describe, it, expect } from "vitest";
import { parseMarkdown, parseInline, isTrustedNotesLink } from "../markdown";

// The real notes published with v0.2.1 (latest.json "notes"), shortened only in the middle.
const V021 = `CubeDock 0.2.1: cleaner screens

Changed:
- Less text everywhere. With Noob mode off (Settings), screens show labels, values, buttons and short warnings only. Turn Noob mode on for explanations.
- Warnings are now one short line each. Where more detail helps, a small "?" button opens it in place.

Fixed:
- Stray dots in the Player stats and Notifications panels.

Known issue:
- The installer writes a log to %TEMP%\\CubeDock-install.log.

Good to know:
- Click More info, then Run anyway, only if you downloaded it from github.com/makstcraft/CubeDock.
- Updating keeps your servers, worlds and backups.`;

const GITHUB_STYLE = `## What's new
**CubeDock 0.2.2** makes the map _faster_.

### Changed
* Map: drag to pan, \`Home\` key centres.
* See [the release page](https://github.com/makstcraft/CubeDock/releases/tag/v0.2.2) or [elsewhere](https://evil.example/x).
  This line continues the item.
1. First
2. Second

---
<img src=x onerror=alert(1)> <script>alert(1)</script>
Full Changelog: https://github.com/makstcraft/CubeDock/compare/v0.2.1...v0.2.2`;

describe("release notes Markdown", () => {
  it("reads the real v0.2.1 plain notes: labels become headings, dashes become lists", () => {
    const b = parseMarkdown(V021);
    expect(b.map((x) => x.t)).toEqual(["p", "h", "ul", "h", "ul", "h", "ul", "h", "ul"]);
    expect(b[1]).toEqual({ t: "h", level: 3, c: [{ t: "text", v: "Changed" }] });
    const ul = b[2] as { t: "ul"; items: unknown[] };
    expect(ul.items).toHaveLength(2);
    // Backslash in a Windows path survives.
    expect(JSON.stringify(b[6])).toContain("%TEMP%\\\\CubeDock-install.log");
  });

  it("reads GitHub-style notes", () => {
    const b = parseMarkdown(GITHUB_STYLE);
    expect(b[0]).toMatchObject({ t: "h", level: 2 });
    expect(b[1]).toMatchObject({ t: "p", c: [{ t: "b" }, { t: "text" }, { t: "i" }, { t: "text" }] });
    expect(b[2]).toMatchObject({ t: "h", level: 3 });
    const ul = b[3] as { t: "ul"; items: ReturnType<typeof parseInline>[] };
    expect(ul.t).toBe("ul");
    expect(ul.items[0]).toContainEqual({ t: "code", v: "Home" });
    expect(ul.items[1].filter((n) => n.t === "link")).toHaveLength(2);
    expect(JSON.stringify(ul.items[1])).toContain("This line continues the item.");
    expect(b[4]).toMatchObject({ t: "ol" });
    // Raw HTML stays text: it is never turned into elements.
    const p = b[5] as { t: "p"; c: { t: string; v?: string }[] };
    expect(p.c.every((n) => n.t === "text")).toBe(true);
    expect(p.c.map((n) => n.v).join("")).toContain("<script>alert(1)</script>");
  });

  it("keeps underscores inside words", () => {
    expect(parseInline("file_name_here and snake_case")).toEqual([{ t: "text", v: "file_name_here and snake_case" }]);
  });

  it("opens only https links to the CubeDock repository", () => {
    expect(isTrustedNotesLink("https://github.com/makstcraft/CubeDock/releases/tag/v0.2.2")).toBe(true);
    expect(isTrustedNotesLink("https://github.com/makstcraft/CubeDock")).toBe(true);
    expect(isTrustedNotesLink("http://github.com/makstcraft/CubeDock")).toBe(false);
    expect(isTrustedNotesLink("https://github.com/makstcraft/CubeDockEvil")).toBe(false);
    expect(isTrustedNotesLink("https://github.com.evil.example/makstcraft/CubeDock")).toBe(false);
    expect(isTrustedNotesLink("https://user@github.com/makstcraft/CubeDock")).toBe(false);
    expect(isTrustedNotesLink("javascript:alert(1)")).toBe(false);
    expect(isTrustedNotesLink("file:///C:/Windows")).toBe(false);
  });
});
