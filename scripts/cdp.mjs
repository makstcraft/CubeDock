// Drive the REAL desktop app (dev build) through WebView2's remote debugging port.
// Start the app with: WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 npm run app:dev
// Usage: node scripts/cdp.mjs <file.js>   — the file's body runs with `page` (Playwright Page) in scope
// and its return value is printed as JSON. Screenshots go wherever the snippet writes them.
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const page = browser.contexts()[0].pages().find((p) => !p.url().startsWith("devtools")) ?? browser.contexts()[0].pages()[0];
const body = readFileSync(process.argv[2], "utf8");
const fn = new (Object.getPrototypeOf(async function () {}).constructor)("page", body);
try {
  const r = await fn(page);
  console.log(JSON.stringify(r ?? null, null, 1));
} catch (e) {
  console.error("ERR", e.message);
  process.exitCode = 1;
} finally {
  // Only disconnect: never close the real app.
  await browser.close().catch(() => {});
}
