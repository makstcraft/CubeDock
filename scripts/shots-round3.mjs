// Round 3 screenshots (hidden headless browser, fake backend; NOT the real app).
import { chromium } from "playwright-core";
import { mkdirSync, readFileSync } from "node:fs";
const out = process.argv[2] ?? "shots-ui/round3"; mkdirSync(out, { recursive: true });
const src = readFileSync("scripts/shots-live.mjs", "utf8");
const bridge = src.slice(src.indexOf("const bridge = ") + 15, src.indexOf("\nconst browser")).trim().replace(/;$/, "");
const b = await chromium.launch({ channel: "msedge", headless: true });
const sizes = { wide: [1440, 900, 1], portrait: [760, 1280, 1], snapped: [960, 1040, 1], narrow: [640, 800, 1], scaled: [1100, 700, 1.5] };
const errors = [];
const shot = async (name, size, theme, setup, steps) => {
  const [w, h, dpr] = sizes[size];
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  await p.addInitScript({ content: "(" + bridge + ")()" });
  await p.addInitScript(([t, s]) => { window.__theme = t; Object.assign(window, s); }, [theme, setup ?? {}]);
  await p.goto("http://localhost:5180"); await p.waitForTimeout(900);
  try { await steps(p); } catch (e) { errors.push(`${name}: ${String(e.message).split(String.fromCharCode(10))[0]}`); }
  try { await p.waitForTimeout(700); } catch (e) { errors.push(`${name} ${size} ${theme}: page crashed`); await ctx.close().catch(() => {}); return; }
  const sideways = await p.evaluate(() => [...document.querySelectorAll(".main .scroll")].some((el) => el.scrollWidth > el.clientWidth + 1));
  if (sideways) errors.push(`${name} ${size} ${theme}: sideways scrolling in the workspace`);
  await p.screenshot({ path: `${out}/${name}-${size}-${theme}.png` });
  await ctx.close();
};
const open = async (p, tab) => { await p.click(".slot:has-text('Weekend Survival')"); await p.waitForTimeout(400);
  const t = p.locator(`.tab:text-is("${tab}")`); if (await t.count()) await t.first().click(); else { await p.click("summary:has-text('More')"); await p.click(`.tabmore-menu button:has-text("${tab}")`); } await p.waitForTimeout(600); };
const onlyTheme = process.argv[3];
for (const theme of ["dark", "light"].filter((t) => !onlyTheme || t === onlyTheme)) for (const size of Object.keys(sizes)) {
  if (onlyTheme === "light" && ["wide"].includes(size)) continue;
  await shot("home-2", size, theme, {}, async () => {});
  await shot("home-10", size, theme, { __many: 8 }, async () => {});
  await shot("settings", size, theme, {}, async (p) => { await open(p, "Server settings"); });
  await shot("motd", size, theme, {}, async (p) => { await open(p, "Server settings"); if (await p.locator(".cfg-pick select").count()) await p.selectOption(".cfg-pick select", "__motd__"); else await p.click("button:has-text('Server list message')"); });
  await shot("roles", size, theme, {}, async (p) => { await open(p, "Players"); await p.click("button[aria-expanded]:has-text('Moderator')"); await p.locator(".cmdpick").scrollIntoViewIfNeeded(); });
  await shot("stats", size, theme, {}, async (p) => { await open(p, "Players"); await p.locator("h3:text-is('Player stats')").scrollIntoViewIfNeeded(); });
  await shot("chunky", size, theme, { __pregen: "idle" }, async (p) => { await open(p, "Worlds"); await p.locator("legend:has-text('Choose an area')").scrollIntoViewIfNeeded(); });
  await shot("more-menu", size, theme, {}, async (p) => { await p.click(".slot:has-text('Weekend Survival')"); if (await p.locator("summary:has-text('More')").count()) await p.click("summary:has-text('More')"); });
  await shot("connect", size, theme, {}, async (p) => { await open(p, "Connect"); });
}
await b.close();
console.log(errors.length ? errors.join(String.fromCharCode(10)) : "no errors");
