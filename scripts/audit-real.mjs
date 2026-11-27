// Real-app control audit (Phase 3D, item C). Drives the REAL dev app over CDP (see scripts/cdp.mjs)
// and presses every visible control on each screen of a throwaway server, one at a time, then
// records what really happened: a dialog, a menu, a toast, a navigation, changed text, an error,
// or nothing. Controls that could destroy or start things are NOT pressed here (listed as
// "skipped: risky"); they are tested by hand on throwaway servers.
// Usage: node scripts/audit-real.mjs "<server name>" > out.json
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";
const OUT = process.argv[3] ?? "audit-real.json";
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;

const SERVER = process.argv[2] ?? "Clone Test";
const RISKY = /delete|remove|reset to default|restore|force|kill|stop|start|restart|quit|uninstall|wipe|reset world|new world|regenerate|update|install|apply|ban|kick|op\b|deop|pardon|send|close$|minimi|maximi|back up and|create|import|move to recycle|cancel import|pre-generate|run|accept|clean up|choose folder|browse|add a \.jar|change folder|show folder|open folder|open in|explorer|read the minecraft eula|copy layout/i;

const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const page = browser.contexts()[0].pages()[0];
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
page.on("pageerror", (e) => errors.push("pageerror: " + e.message.slice(0, 200)));

const routes = [
  ["Home", async () => { await page.getByRole("button", { name: "All servers", exact: true }).click(); }],
  ["Settings", async () => { await page.getByRole("button", { name: "Settings", exact: true }).click(); }],
  ["Fix a problem", async () => { await page.getByRole("button", { name: "Fix a problem", exact: true }).click(); }],
];
for (const tab of ["Overview", "Connect", "Bedrock players", "Plugins & mods", "Players", "Server settings", "Files", "Worlds", "Backups", "Performance"]) {
  routes.push([`${SERVER} › ${tab}`, async () => {
    await page.getByRole("button", { name: new RegExp(SERVER) }).first().click();
    await page.getByRole("button", { name: tab, exact: true }).first().click();
  }]);
}

const snap = () => page.evaluate(() => ({
  text: (document.querySelector("main")?.innerText ?? "").length + ":" + (document.querySelector("main")?.innerText ?? "").slice(0, 4000),
  dialog: document.querySelectorAll("[role=dialog],[role=menu]").length,
  toast: [...document.querySelectorAll(".toast")].map((t) => t.innerText).join(" | "),
  focus: document.activeElement?.outerHTML.slice(0, 80) ?? "",
}));

const controls = () => page.evaluate(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  return [...document.querySelectorAll("main button, main a[href], main [role=switch], main input[type=checkbox], main select, main summary, main [role=tab]")]
    .filter(vis).map((e, i) => {
      e.setAttribute("data-audit", String(i));
      const name = (e.getAttribute("aria-label") || e.innerText || e.title || e.value || "").trim().replace(/\s+/g, " ").slice(0, 60);
      return { i, tag: e.tagName.toLowerCase(), role: e.getAttribute("role"), name, disabled: !!e.disabled || e.getAttribute("aria-disabled") === "true", why: e.title || "" };
    });
});

const out = [];
for (const [route, go] of routes) {
  if (ONLY && !ONLY.test(route)) continue;
  await go(); await page.waitForTimeout(1500);
  const list = await controls();
  for (const c of list) {
    const row = { route, control: c.name || `(${c.tag} without a name)`, tag: c.tag };
    if (!c.name) row.note = "NO ACCESSIBLE NAME";
    if (c.disabled) { row.result = "disabled"; row.reason = c.why; out.push(row); continue; }
    if (RISKY.test(c.name)) { row.result = "skipped: risky (tested by hand)"; out.push(row); continue; }
    if (c.tag === "select") { row.result = "select (value changes tested in settings checks)"; out.push(row); continue; }
    await go(); await page.waitForTimeout(700);
    await controls();
    const el = page.locator(`[data-audit="${c.i}"]`);
    if (!(await el.count())) { row.result = "gone after reload of screen"; out.push(row); continue; }
    const before = await snap(); const e0 = errors.length; const url0 = page.url();
    try { await el.first().click({ timeout: 3000 }); } catch (e) { row.result = "click failed: " + e.message.split("\n")[0].slice(0, 80); out.push(row); continue; }
    await page.waitForTimeout(900);
    const after = await snap();
    const what = [];
    if (after.dialog > before.dialog) what.push("opened dialog/menu");
    if (after.toast && after.toast !== before.toast) what.push("toast: " + after.toast.slice(0, 80));
    if (page.url() !== url0) what.push("navigated");
    if (after.text !== before.text) what.push("content changed");
    if (errors.length > e0) what.push("ERROR: " + errors.slice(e0).join(" / "));
    row.result = what.length ? what.join("; ") : "NOTHING VISIBLE HAPPENED";
    out.push(row);
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(200);
  }
  writeFileSync(OUT, JSON.stringify(out, null, 1)); // saved per screen
}
console.log(`${out.length} controls → ${OUT}`);
await browser.close().catch(() => {});
