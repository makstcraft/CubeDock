# CubeDock — design plan (formerly "Server Instance")

## Concept: "the workbench"
A calm workshop control room. The app feels like a well-made bench tool: graphite surfaces, crisp
1px rules, a single warm accent ("copper") for primary action and selection, and status colours that
never double as decoration. Minecraft character comes from **original block glyphs** (isometric cubes,
stepped corners, 2px pixel notches on selected rows), not from textures or pixel fonts.

## Colour tokens
Dark (default) — neutral graphite with a slight warm cast so copper sits naturally.

| token | dark | light | use |
|---|---|---|---|
| `--bg` | #15171a | #f3f2ef | window |
| `--panel` | #1c1f23 | #fbfaf8 | main workspace |
| `--raised` | #23272c | #ffffff | inputs, rows on hover, popovers |
| `--sunk` | #111316 | #e9e7e2 | rail, console, code |
| `--line` | #2e3339 | #d9d6cf | 1px rules |
| `--line-strong` | #3d434a | #bdb9b0 | input borders |
| `--text` | #e8e6e1 | #1d1f22 | body (AA on all surfaces) |
| `--text-2` | #a9adb3 | #555a61 | secondary (≥4.5:1) |
| `--text-3` | #858a91 | #6b7077 | hints, meta (≥4.5:1 on panel) |
| `--accent` | #d9874a | #934814 | copper: primary, selection, focus (light darkened 2026-11-27 for ≥4.5:1 small text) |
| `--accent-ink` | #1a1008 | #ffffff | text on accent |
| `--ok` | #5fbf7a | #1c6a32 | running, working (light ≥4.5:1 on --sunk) |
| `--warn` | #e0b14a | #8a6100 | update, needs attention |
| `--bad` | #e8695c | #b3261e | crashed, failed, destructive |
| `--info` | #6fa8d6 | #22629a | starting, installing, neutral progress |
| `--idle` | #8b9097 | #6b7077 | stopped / off |

Status always = colour + glyph + word (e.g. ● Running, ▲ Crashed, ◐ Starting).

## Type
IBM Plex Sans (UI) + JetBrains Mono (addresses, logs, config keys, numbers). Bundled via @fontsource.
Scale (px): 12 small/meta (minimum: nothing under 12px) · 14 body (dense desktop) · 17 section title ·
22 page title · 27 empty-state title. Line height 1.45 body, 1.2 titles. Tabular numbers for metrics.

## Spacing, radii, elevation
4px grid: 4 · 8 · 12 · 16 · 24 · 32. Radii: 3px controls, 5px panels, 0 for tables. No shadows except
popovers/modals (one soft shadow). No gradients, no blur.

## Icons
- UI icons: lucide (stroke 1.75, 16px) — bundled npm package, no CDN.
- Server icons: 32 original 16×16-grid SVG glyphs drawn in code (blocks, tools, landscape motifs),
  rendered at 64/32/24px with `shape-rendering: crispEdges`. Each has a 2-tone palette.

## Layout rules
- Three columns: **server rail** (232px; collapses to 64px icons under 1280px wide) · **workspace** ·
  optional **inspector** panel inside some screens.
- **Resource budget bar** pinned at bottom of rail: stacked bar of RAM per server + Windows + game.
- Top of workspace: server header (icon, name, status, address+Copy, Start/Stop) then tab strip.
- Prefer tables/lists and split panes over card grids. Cards only for genuinely different choices
  (templates, connect methods).
- Plain-English copy; technical terms get a dotted underline + one-line explanation.

## Motion
120–180ms ease-out for hover/press/panel transitions; progress bars animate. All disabled under
`prefers-reduced-motion`.

## Accessibility
Visible 2px copper focus ring with 2px offset on every interactive element. Keyboard: Tab order,
Arrow keys within rail, Esc closes dialogs. All text pairs checked ≥4.5:1.

---

## Critique of v1 (what looked like a template) → revisions
1. *"Overview with four stat cards in a row"* is the classic AI dashboard. **Revised:** health is a
   single dense metrics strip with sparklines inline, plus a table of readings.
2. *Copper on graphite risks looking like every "warm dark" theme.* **Revised:** use copper sparingly
   (primary button, selected row's left notch, focus) — never for headings or large fills.
3. *Rounded pill badges everywhere.* **Revised:** status uses square 8px block glyph + word, no pills.
4. *Generic sidebar with logo on top.* **Revised:** the rail is a "server rack": each server is a
   row with a tiny live status block and port number, like slots in a rack.
5. *Wizard as centred modal.* **Revised:** full-workspace wizard with a step list on the left and a
   live "what this creates" summary on the right, so beginners always see consequences.
6. *Lucide icons for server icons would look stock.* **Revised:** all server icons are original pixel
   glyphs drawn on a 16-grid.

## Decisions log
- Mockup state lives in one React context; no router (a screen enum), easy to port to Tauri.
- Fake data in `src/data/*.ts`, typed in `src/data/types.ts`.
- "Demo states" switcher: floating, visually distinct (dashed outline, monospaced label), bottom-right.
- Mockup marker: small "MOCKUP · sample data" tag in the title bar.

---

## Design pass (2026-11-26)

### Brief
- **Audience:** first-time Windows hosts with no networking knowledge; some experienced users.
- **Emotion:** calm confidence — "I can do this, and I can see what's going on".
- **Theme:** productivity (primary), borrowing one lever from dev-tools: mono type for addresses, ports and logs.
- **Boldness:** 3 of 5 (app screen).
- **Signature moment:** when a server finishes installing, its block icon drops onto a rack plate once (600 ms), with a status notch.
- **Must NOT look like:** a generic dark admin dashboard (KPI cards, purple glow, glass).

### What was applied, and where
| Area | Where |
|---|---|
| UX laws (Fitts, Hick, Jakob, Postel, Tesler) | larger targets, grouped tabs, forgiving inputs, "Use recommended" shortcuts |
| Visual restraint | `src/taste.css`, health hero, no stripe cards, quiet row actions |
| Accessibility | `src/a11y.css`, skip link, focus management, dialog trap, live regions, forced colours |
| Copy | button labels, success/error/empty copy, sentence case, timestamps |
| Craft | `src/craft.css`: warm neutrals, 1.25 type scale, 4px spacing, tabular nums, nested radii |
| Motion | `src/motion.css`: press feedback, modal/toast entrances, no motion on frequent actions |
| Psychology of use | `src/psych.css`, wizard draft + resume, progress, next-step prompts, last-check recall |
| Interactables | `src/interact.css`, command palette (Ctrl+K + titlebar button), steppers for player limit and small config numbers |
| Drag and drop | file drop zones with visible "Choose file…" fallback; stray drops can't navigate away |

### Known gaps
Reflow at 320px doesn't apply (window minimum is 1100×700), and contrast hasn't been measured with a tool for every pair.
