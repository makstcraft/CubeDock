// Visual check: clicks through every flow and saves screenshots.
// Usage: npm run dev (in another terminal), then: node scripts/shots.mjs [outDir]
// Uses the Microsoft Edge already installed on Windows (no browser download).
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const out = process.argv[2] ?? "shots";
mkdirSync(out, { recursive: true });
const sizes = [[1100, 700], [1440, 900], [1920, 1080]];
const themes = ["dark", "light"];
const errors = [];

const browser = await chromium.launch({ channel: "msedge" });
for (const [w, h] of sizes) for (const theme of themes) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on("console", (m) => m.type() === "error" && errors.push(`${w}x${h} ${theme}: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`${w}x${h} ${theme}: ${e.message}`));
  await page.goto("http://localhost:5180");
  const tag = `${w}-${theme}`;
  let n = 0;
  const shot = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: `${out}/${tag}-${String(++n).padStart(2, "0")}-${name}.png` }); };
  const demo = async (label) => { await page.click("text=⚙ Demo states"); await page.click(`.demo-panel button:text-is("${label}")`); await page.click("text=⚙ Demo states"); };
  const tab = (t) => page.click(`.tab:has-text("${t}")`);

  if (theme === "light") await demo("light");
  await shot("home");
  await demo("first launch"); await shot("first-launch"); await demo("first launch");

  await page.click(".page >> text=Create server");
  for (let i = 0; i < 7; i++) {
    await shot(`wizard-${i + 1}`);
    if (i === 6) await page.check(".check input");
    await page.click("button:has-text(\"Next:\")");
  }
  await shot("wizard-8-review");
  await page.click("button:text-is('Create server')");
  await page.waitForTimeout(1500); await shot("install-progress");
  await page.waitForTimeout(5000); await shot("install-done");

  await page.click(".slot:has-text('Weekend Survival')"); await shot("overview");
  await tab("Connect"); await shot("connect-tunnel");
  await page.click("text=Link playit.gg account"); await page.waitForTimeout(2600); await shot("connect-tunnel-linked");
  await page.click("button:text-is('Direct public IP')"); await shot("connect-direct");
  await demo("CGNAT"); await shot("connect-cgnat"); await demo("CGNAT");
  await page.click("button:text-is('Custom domain')"); await shot("connect-domain");
  await tab("Bedrock players"); await shot("bedrock-running");
  await tab("Plugins & mods"); await shot("mods-installed");
  await page.click("text=Browse Modrinth"); await shot("mods-browse");
  await tab("Players"); await shot("players");
  await tab("Settings"); await shot("config");
  await page.click("text=create-common.toml"); await shot("config-unknown");
  await tab("Files"); await page.click("td:has-text('server.properties')"); await shot("files");
  await tab("Backups"); await shot("backups");
  await page.click("button:has-text('Restore') >> nth=0"); await shot("restore-confirm"); await page.click(".modal >> text=Cancel");
  await tab("Performance"); await shot("performance");

  await page.click(".slot:has-text('Create Mod Pack')"); await shot("crashed-overview");
  await tab("Bedrock players"); await shot("bedrock-unsupported");
  await page.click(".slot:has-text('Build Plot')"); await tab("Bedrock players"); await shot("bedrock-compatible");

  await page.click(".navbtn:has-text('Fix a problem')"); await shot("fix-pick");
  await page.click("text=Run a full check"); await page.waitForTimeout(700); await shot("fix-running");
  await page.waitForTimeout(3500); await shot("fix-results");
  await page.click("text=Switch to Java 21…"); await shot("fix-preview");
  await page.click(".modal >> text=Back up and apply"); await shot("fix-applied");

  await page.click(".navbtn:has-text('Import a server')"); await page.click("text=Choose folder…"); await shot("import");
  await page.click(".navbtn:has-text('Settings')"); await shot("settings");
  await demo("RAM overload"); await page.click(".navbtn:has-text('All servers')");
  await page.click("tr:has-text('Arena Nights') >> text=Review update"); await page.click(".slot:has-text('Build Plot')");
  await page.click(".server-head >> text=Stop"); await page.waitForTimeout(1800); await page.click(".server-head >> text=Start"); await shot("overload-warning");
  await page.close();
}
await browser.close();
console.log(errors.length ? errors.join("\n") : "No console errors.");
