// Headless check of the Server list message editor with a fake backend (not the real app).
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
const src = readFileSync("scripts/shots-live.mjs", "utf8");
const bridge = src.slice(src.indexOf("const bridge = ") + 15, src.indexOf("\nconst browser")).trim().replace(/;$/, "");
const b = await chromium.launch({ channel: "msedge", headless: true });
for (const mini of [false, true]) {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  p.on("pageerror", (e) => console.log("E", e.message));
  await p.addInitScript({ content: "(" + bridge + ")()" });
  await p.addInitScript((m) => { window.__mini = m; }, mini);
  await p.goto("http://localhost:5180"); await p.waitForTimeout(800);
  await p.click(".slot:has-text('Weekend Survival')"); await p.click(".tab:has-text('Server settings')");
  await p.click("button:has-text('Server list message')"); await p.waitForTimeout(400);
  const before = await p.locator("button.primary").first().isDisabled();
  await p.fill("input[aria-describedby='motd-help'] >> nth=0", "**Welcome** friends");
  await p.click("button.primary:has-text('save')");
  await p.waitForTimeout(1200);
  const res = await p.evaluate(() => ({ file: window.__motdFile, mini: window.__miniSaved, calls: window.__calls.filter((c) => c.startsWith("motd") || c.startsWith("props_save")) }));
  const status = await p.locator("[role=status]").allTextContents();
  console.log(JSON.stringify({ mini, saveDisabledBeforeEdit: before, ...res, status: status.filter(Boolean) }));
  await p.close();
}
await b.close();
