// Build the companion /stats plugin (companion-plugin/) into src-tauri/resources/.
// Needs a JDK 17+ (set SI_JDK to its folder, or the app's own Temurin JDK in .testdata is used).
// Compile-time API jars come from SpigotMC's and Maven Central's official repositories and are
// checked against their published sha1. Nothing is installed system-wide.
//   node scripts/build-companion.mjs
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, copyFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = join(root, ".testdata", "companion-build");
const deps = join(work, "deps");
const UA = { "User-Agent": "ServerInstance-dev-build (companion plugin)" };
const CENTRAL = "https://repo1.maven.org/maven2";
// The plain Bukkit API (Spigot's), which Paper and its forks also provide at runtime.
const SPIGOT = "https://hub.spigotmc.org/nexus/content/repositories/snapshots";
const DEPS = [
  `${SPIGOT}/org/spigotmc/spigot-api/1.20.4-R0.1-SNAPSHOT/spigot-api-1.20.4-R0.1-20240423.152506-123.jar`,
  `${CENTRAL}/org/jetbrains/annotations/24.0.1/annotations-24.0.1.jar`,
  `${CENTRAL}/net/md-5/bungeecord-chat/1.20-R0.1/bungeecord-chat-1.20-R0.1.jar`,
  `${CENTRAL}/com/google/guava/guava/32.1.2-jre/guava-32.1.2-jre.jar`,
];

const sha = (algo, b) => createHash(algo).update(b).digest("hex");

async function fetchDep(url) {
  const f = join(deps, url.split("/").pop());
  const want = (await (await fetch(url + ".sha1", { headers: UA })).text()).trim().split(/\s/)[0];
  if (existsSync(f) && sha("sha1", readFileSync(f)) === want) return f;
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`download failed: ${url} (${r.status})`);
  const b = Buffer.from(await r.arrayBuffer());
  if (sha("sha1", b) !== want) throw new Error(`sha1 mismatch: ${url}`);
  writeFileSync(f, b);
  return f;
}

function findJdk() {
  if (process.env.SI_JDK) return process.env.SI_JDK;
  const rt = join(root, ".testdata", "app", "runtimes");
  for (const d of readdirSync(rt).filter((d) => d.endsWith("-jdk")).sort().reverse()) {
    for (const inner of readdirSync(join(rt, d))) {
      if (existsSync(join(rt, d, inner, "bin", "javac.exe"))) return join(rt, d, inner);
    }
  }
  throw new Error("No JDK found: set SI_JDK.");
}

mkdirSync(deps, { recursive: true });
const cp = [];
for (const u of DEPS) cp.push(await fetchDep(u));
const jdk = findJdk();
const classes = join(work, "classes");
rmSync(classes, { recursive: true, force: true });
mkdirSync(classes, { recursive: true });
const srcDir = join(root, "companion-plugin", "src");
const sources = [];
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith(".java")) sources.push(p); } };
walk(srcDir);
execFileSync(join(jdk, "bin", "javac.exe"), ["--release", "17", "-Xlint:all", "-Xlint:-options", "-XDaddTypeAnnotationsToSymbol=false", "-cp", cp.join(";"), "-d", classes, ...sources], { stdio: "inherit" });
for (const n of readdirSync(join(root, "companion-plugin", "resources"))) copyFileSync(join(root, "companion-plugin", "resources", n), join(classes, n));
const outDir = join(root, "src-tauri", "resources");
mkdirSync(outDir, { recursive: true });
const out = join(outDir, "ServerInstanceStats.jar");
rmSync(out, { force: true });
// --date makes the jar byte-for-byte reproducible.
execFileSync(join(jdk, "bin", "jar.exe"), ["--create", "--date=2026-01-01T00:00:00Z", "--file", out, "-C", classes, "."], { stdio: "inherit" });
const h = sha("sha256", readFileSync(out));
writeFileSync(out + ".sha256", h + "\n");
console.log(`built ${out}\nsha256 ${h}`);
