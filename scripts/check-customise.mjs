import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
const src = readFileSync("scripts/shots-live.mjs","utf8");
const bridge = src.slice(src.indexOf("const bridge = ") + 15, src.indexOf("\nconst browser")).trim().replace(/;$/,"");
const b = await chromium.launch({ channel: "msedge", headless: true });
for (const theme of ["dark", "light"]) {
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
p.on("pageerror", e => console.log("E", e.message));
await p.addInitScript({ content: "(" + bridge + ")()" });
await p.addInitScript((t) => { window.__theme = t; }, theme);
await p.goto("http://localhost:5180"); await p.waitForTimeout(800);
// HOME
await p.click("button:has-text('Customise')");
await p.screenshot({ path: `shots-ui/after/home-customise-${theme}-1440.png` });
await p.focus("[aria-label^='Move Tip,']"); await p.keyboard.press("Space"); await p.keyboard.press("ArrowDown"); await p.keyboard.press("ArrowDown"); await p.keyboard.press("Space");
const say1 = await p.locator(".sr-only[role=status]").first().textContent();
await p.click("[aria-label='Show Notes about ports and sleep']");
await p.check("[aria-label='Pin Creative Build']");
await p.click("button:has-text('Compact')");
await p.click("button:has-text('Save layout')");
const railOrder = await p.locator(".slot .nm").allTextContents();
await p.reload(); await p.waitForTimeout(800);
const notesShown = await p.locator("text=Each server gets its own port").count();
const railAfter = await p.locator(".slot .nm").allTextContents();
const compact = await p.locator(".home.compact").count();
console.log(theme, "home:", JSON.stringify({ say1, railOrder, railAfter, notesShownAfterReload: notesShown, compact }));
await p.screenshot({ path: `shots-ui/after/home-saved-${theme}-1440.png` });
// Cancel restores
await p.click("button:has-text('Customise')"); await p.click("button:has-text('Comfortable')"); await p.click("button:has-text('Cancel')");
console.log(theme, "cancel keeps compact:", await p.locator(".home.compact").count());
// OVERVIEW
await p.click(".slot:has-text('Weekend Survival')"); await p.waitForTimeout(500);
await p.click("button:has-text('Customise')");
await p.click("[aria-label='Move Console up']");
await p.click("[aria-label='Show Health: TPS, memory, CPU, players, disk']");
const lockedToggles = await p.locator("[aria-label='Show Updates'], [aria-label='Show Auto-sleep']").count();
await p.screenshot({ path: `shots-ui/after/overview-customise-${theme}-1440.png` });
await p.click("button:has-text('Copy layout to other servers')");
await p.check("label:has-text('Creative Build') input"); await p.click(".modal button:has-text('Copy layout')");
await p.click("button:has-text('Save layout')");
await p.reload(); await p.waitForTimeout(700); await p.click(".slot:has-text('Weekend Survival')"); await p.waitForTimeout(500);
const healthShown = await p.locator(".health").count();
await p.click(".slot:has-text('Creative Build')"); await p.waitForTimeout(500);
const copiedHealth = await p.locator(".health").count();
console.log(theme, "overview:", JSON.stringify({ lockedToggles, healthShownAfterReload: healthShown, copiedHealthOnOther: copiedHealth }));
await p.setViewportSize({ width: 760, height: 1000 }); await p.click("button:has-text('Customise')");
await p.screenshot({ path: `shots-ui/after/overview-customise-${theme}-760.png` });
console.log(theme, "overflow at 760:", await p.evaluate(() => document.querySelector(".main .scroll")?.scrollWidth > document.querySelector(".main .scroll")?.clientWidth));
await ctx.close(); }
await b.close();
