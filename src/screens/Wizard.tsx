import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ExternalLink, FolderOpen, Search, Upload, X, Loader2, CircleAlert } from "lucide-react";
import { useApp } from "../state";
import { pc } from "../data/servers";
import { api, api3, DEMO, errText, fmtBytes, reserves, runJob, type CreatePreview, type JobProgress, type VersionInfo, type ApiError, type TemplateCheckRow } from "../api";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { usePc } from "../App";
import { glyphPng, loadIconImage, type LoadedImage } from "../icons/iconPng";
import { IconEditor } from "../components/IconEditor";
import { softwareOptions, templates } from "../data/content";
import { ICON_CATS, serverIcons, ServerIcon } from "../icons/serverIcons";
import { CopyBtn, LaterTag, Note, Term, Tip, Tone } from "../components/ui";
import { DropZone, Stepper } from "../components/widgets";
import type { Software } from "../data/types";

const JOIN_METHODS = [
  ["tunnel", "Tunnel via playit.gg", "Recommended", "Works on almost any home internet. No router settings. You sign in to playit.gg in your browser once."],
  ["lan", "Same Wi-Fi only", "", "Friends in your house. Nothing to set up."],
  ["direct", "Direct public IP", "Advanced", "Needs router port forwarding. Shows your home IP to friends."],
  ["domain", "Your own domain", "Advanced", "e.g. play.example.com. You need a domain you already own."],
] as const;
/** Plain-English note for the Review step's port row. */
function portNote(port: number, list: { name: string; javaPort: number }[]) {
  const base = "Ports are free to use and cost nothing; each server on this PC needs its own.";
  if (port === 25565) return `${base} 25565 is Minecraft’s usual port, so friends can type just the address.`;
  const owner = list.find((x) => x.javaPort === 25565);
  const why = owner ? `25565, Minecraft’s usual port, is used by your server “${owner.name}”.` : "25565, Minecraft’s usual port, is in use by another program on this PC.";
  return `${base} ${why} Friends add :${port} to the end of the address, for example localhost:${port}.`;
}
const joinLabel = (v: string) => JOIN_METHODS.find((m) => m[0] === v)?.[1] ?? v;
const stepNames = ["Who’s playing", "Template", "Name & icon", "Software", "Memory & players", "How friends join", "Minecraft EULA", "Review"];

export function Wizard() {
  const { go, setServers, servers, demo, toast, draft, setDraft, refresh } = useApp();
  const [step, setStepRaw] = useState(draft?.step ?? 0);
  const [dir, setDir] = useState<"fwd" | "back">("fwd");
  const setStep = (n: number) => { setDir(n >= step ? "fwd" : "back"); setStepRaw(n); };
  const [who, setWho] = useState("friends");
  const [count, setCount] = useState(5);
  const [extras, setExtras] = useState<"none" | "plugins" | "mods">("plugins");
  const [bedrock, setBedrock] = useState(false);
  const [tpl, setTpl] = useState(draft?.tpl ?? "survival");
  const [name, setName] = useState(draft?.name ?? "My Survival World");
  // World seed: blank means Minecraft picks a random one when the world is first made.
  const [seed, setSeed] = useState("");
  const seedErr = seed.length > 64 ? "A seed can be up to 64 characters." : /[\r\n]/.test(seed) ? "A seed is one line." : "";
  const [icon, setIcon] = useState(draft?.icon ?? "oak");
  const [custom, setCustom] = useState<string | undefined>();
  const [q, setQ] = useState("");
  const [sw, setSw] = useState<Software>("Paper");
  const [ver, setVer] = useState(DEMO ? "1.21.4" : "");
  const [showAdv, setShowAdv] = useState(false);
  const [ram, setRam] = useState(6);
  const [maxP, setMaxP] = useState(10);
  const [method, setMethod] = useState(DEMO ? "tunnel" : "lan");
  const [viewJoin, setViewJoin] = useState(method);
  const [customPng, setCustomPng] = useState<Uint8Array | null>(null);
  const [iconOrig, setIconOrig] = useState<LoadedImage | null>(null);
  const [editing, setEditing] = useState<LoadedImage | null>(null);
  const [iconCat, setIconCat] = useState<string>("all");
  const [versions, setVersions] = useState<VersionInfo[] | null>(null);
  const [verErr, setVerErr] = useState("");
  const [preview, setPreview] = useState<CreatePreview | null>(null);
  const [previewErr, setPreviewErr] = useState("");
  const P = usePc();
  const [eula, setEula] = useState(false);
  const [installing, setInstalling] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const t = templates.find((x) => x.id === tpl)!;
  // Every listed software can be set up for real from Phase 3 on.
  const swLive = (x: string) => DEMO || softwareOptions.some((o) => o.name === x);
  const [customJar, setCustomJar] = useState<string | null>(null);
  const [checks, setChecks] = useState<TemplateCheckRow[] | null>(null);
  const [checkErr, setCheckErr] = useState("");
  const [optIn, setOptIn] = useState<Record<string, boolean>>({});
  const isCustom = sw === "Custom JAR";

  // Real version list for the chosen software (Mojang manifest / PaperMC Fill v3).
  useEffect(() => {
    if (DEMO || sw === "Custom JAR") return;
    let alive = true;
    setVersions(null); setVerErr("");
    api.listVersions(sw).then((v) => {
      if (!alive) return;
      setVersions(v);
      setVer((cur) => v.some((x) => x.id === cur) ? cur : (v.find((x) => x.latest) ?? v[0])?.id ?? "");
    }).catch((e) => alive && setVerErr(errText(e)));
    return () => { alive = false; };
  }, [sw]);
  // Real values for the review step: Java needed, free port and folder.
  useEffect(() => {
    if (DEMO || step !== 7 || (isCustom ? !customJar : !ver)) return;
    let alive = true;
    setPreview(null); setPreviewErr("");
    api.previewCreate(sw, isCustom ? "custom" : ver, name, isCustom ? customJar : null).then((p) => alive && setPreview(p)).catch((e) => alive && setPreviewErr(errText(e)));
    return () => { alive = false; };
  }, [step, sw, ver, name, customJar, isCustom]);
  // Live compatibility check of the template's plugins/mods for the chosen software + version.
  useEffect(() => {
    if (DEMO || step !== 7 || isCustom || !ver || t.extras.length === 0) { setChecks(null); return; }
    let alive = true;
    setChecks(null); setCheckErr("");
    api3.templateCheck(tpl, sw, ver).then((c) => alive && setChecks(c)).catch((e) => alive && setCheckErr(errText(e)));
    return () => { alive = false; };
  }, [step, tpl, sw, ver, isCustom, t.extras.length]);
  const extrasToInstall = (checks ?? []).filter((c) => c.status === "ok" && c.slug && (!c.optional || optIn[c.name])).map((c) => c.slug!);

  const pickTemplate = (id: string) => {
    const nt = templates.find((x) => x.id === id)!;
    setTpl(id); setSw(swLive(nt.software) ? nt.software : "Paper"); setRam(Math.min(nt.ramGb, maxRam)); setIcon(nt.iconId);
    setName(id === "blank" ? "New Server" : nt.name.replace(" with Friends", ""));
    if (DEMO) { if (nt.software === "NeoForge") setVer("1.21.1"); else setVer("1.21.4"); }
  };

  const recommendedSw: Software = extras === "mods" ? "NeoForge" : extras === "plugins" ? "Paper" : "Vanilla";
  const maxRam = DEMO ? 16 : Math.max(1, Math.min(32, P.totalGb - reserves(P.totalGb).windowsGb));
  const recRam = Math.min(maxRam, 10, Math.max(3, Math.ceil(count / 3) + (extras === "mods" ? 5 : 3)));
  const nextPort = DEMO ? 25565 + servers.length : preview?.port;
  const canNext = (step !== 2 || !seedErr) && (step !== 6 || eula) && (DEMO || step !== 3 || (isCustom ? !!customJar : !!ver && swLive(sw)));

  if (installing && !DEMO) return <RealInstall name={name} icon={icon} custom={custom} sw={sw} ver={isCustom ? "" : ver} onBack={() => setInstalling(false)}
    makeReq={async () => ({
      name, iconId: icon, customIcon: !!customPng, iconPng: Array.from(customPng ?? await glyphPng(icon)), iconOriginal: customPng && iconOrig ? Array.from(iconOrig.bytes) : null,
      software: sw, version: isCustom ? "custom" : ver, ramMb: ram * 1024, maxPlayers: maxP, joinMethod: method, template: tpl,
      // Template settings are applied by the backend (templates.rs); these are extra choices only.
      settings: seed.trim() ? [["level-seed", seed.trim()]] : [], eulaAccepted: eula, firstStart: true, customJar: isCustom ? customJar : null, extras: extrasToInstall,
    })}
    onDone={async (id, startNow) => { setDraft(null); await refresh(); go({ name: "server", id, tab: "overview" }); if (startNow) api.start(id).catch((e) => toast(errText(e), "bad")); }} />;
  if (installing) return <Install name={name} icon={icon} sw={sw} ver={ver} fail={demo.installFail} onDone={(startNow) => {
    setDraft(null);
    setServers((s) => [...s, { id: `new-${s.length}`, name, iconId: icon, status: "stopped", software: sw, version: ver, playersOnline: 0, playersMax: maxP, ramGb: ram, javaPort: nextPort ?? 25565, bedrock: bedrock ? "compatible" : "off", motd: name, javaVersion: "Java 21 (bundled)", folder: `C:\\Users\\you\\ServerInstance\\${name.toLowerCase().replace(/\W+/g, "-")}` }]);
    toast(`${name} is installed and ready to start`);
    const newId = `new-${servers.length}`;
    go({ name: "server", id: newId, tab: "overview" });
    if (startNow) setTimeout(() => { setServers((all) => all.map((x) => x.id === newId ? { ...x, status: "starting" } : x)); setTimeout(() => setServers((all) => all.map((x) => x.id === newId ? { ...x, status: "running" } : x)), 1800); }, 50);
  }} onBack={() => setInstalling(false)} />;

  const icons = serverIcons.filter((i) => (iconCat === "all" || i.cat === iconCat) && (i.label + " " + i.tags + " " + i.cat).toLowerCase().includes(q.toLowerCase()));

  return (
    <div style={{ display: "grid", gridTemplateColumns: "210px minmax(0,1fr) 300px", height: "100%", minHeight: 0 }}>
      <aside style={{ borderRight: "1px solid var(--line)", padding: "18px 10px", overflow: "auto" }}>
        <div className="row" style={{ padding: "0 8px 12px" }}><button className="btn ghost sm" onClick={() => { if (step > 0) { setDraft({ step, name, tpl, icon }); toast("Setup saved as a draft. Resume it from All servers.", "info"); } go({ name: "home" }); }}><X size={13} />{step > 0 ? "Save and exit" : "Cancel"}</button></div>
        <p className="eyebrow" style={{ padding: "0 10px 6px" }}>Create server</p>
        <ol className="steps">
          {stepNames.map((n, i) => (
            <li key={n} className={i < step ? "done" : ""}>
              <button aria-current={i === step ? "step" : undefined} onClick={() => i <= step && setStep(i)} disabled={i > step} style={{ opacity: i > step ? .55 : 1 }}>
                <span className="n">{i < step ? <Check size={11} /> : i + 1}</span>{n}
              </button>
            </li>
          ))}
        </ol>
      </aside>

      <div className="scroll"><div key={step} className={`page stack-16 step-in ${dir}`} style={{ maxWidth: 860 }}>
        <div className="stack" style={{ gap: 6 }}>
          <div className="spread"><p className="faint small">Step {step + 1} of {stepNames.length}</p><p className="faint small">{step === 0 ? "About 2 minutes" : `${step} done · ${stepNames.length - step} to go`}</p></div>
          <div className="progress" role="progressbar" aria-label="Setup steps" aria-valuemin={0} aria-valuemax={stepNames.length} aria-valuenow={step + 1}><span style={{ ["--p" as string]: (step + 1) / stepNames.length }} /></div>
          <h1>{stepNames[step]}</h1>
        </div>

        {step === 0 && <div className="stack-16">
          <div className="stack"><h3>Who is this for?</h3>
            <div className="grid3">{[["friends", "Me and friends", "A private group you know."], ["family", "Family / kids", "Safe settings, whitelist on."], ["public", "Anyone", "Open to strangers. Needs moderation."]].map(([v, l, d]) => (
              <button key={v} className="choice" aria-pressed={who === v} onClick={() => setWho(v)}><strong>{l}</strong><span className="muted small">{d}</span></button>))}</div>
            {who === "public" && <Note tone="warn">Public servers attract griefers. We’ll keep account checks on and suggest a protection plugin.</Note>}
          </div>
          <label className="field"><span>About how many people at once? <b className="num">{count}</b></span>
            <input type="range" min={1} max={40} value={count} onChange={(e) => setCount(+e.target.value)} /></label>
          <div className="stack"><h3>Do you want extras?</h3>
            <div className="grid3">
              <button className="choice" aria-pressed={extras === "none"} onClick={() => setExtras("none")}><strong>No, plain Minecraft</strong><span className="muted small">Nothing to install for friends.</span></button>
              <button className="choice" aria-pressed={extras === "plugins"} onClick={() => setExtras("plugins")}><strong>Plugins</strong><span className="muted small">Server-only add-ons like homes, protection, minigames. Friends install nothing.</span></button>
              <button className="choice" aria-pressed={extras === "mods"} onClick={() => setExtras("mods")}><strong>Mods</strong><span className="muted small">New blocks and machines. <b>Friends must install the same mods.</b></span></button>
            </div>
          </div>
          <div className="box spread">
            <div><b>Happy with recommended choices?</b><div className="small muted">We pick the template, software, memory and joining method from your answers above. You still read the EULA and review everything.</div></div>
            <button className="btn primary" onClick={() => { const id = extras === "mods" ? "modded" : extras === "none" ? "blank" : "survival"; pickTemplate(id); setSw(recommendedSw); setRam(recRam); setMaxP(Math.max(count, 2)); setMethod(DEMO ? "tunnel" : "lan"); setStep(6); }}>Use recommended<ArrowRight size={14} /></button>
          </div>
          <label className="check"><input type="checkbox" checked={bedrock} disabled={!DEMO} onChange={(e) => setBedrock(e.target.checked)} />
            <span><strong>Friends on phones, consoles or Windows Bedrock edition will join</strong> {!DEMO && <LaterTag />}<br /><span className="muted small">We’ll add Geyser and check it works with your choices. Not available for most mod setups.</span></span></label>
        </div>}

        {step === 1 && <div className="stack-16">
          {DEMO ? <Note tone="info">Template contents below are <b>sample data</b>. The real app checks current plugin and mod versions before offering them.</Note>
            : <Note tone="info">A template sets the game settings under <b>Applied now</b> and installs its plugins or mods from Modrinth. On the review step we check each one against your exact software and Minecraft version, and tell you before anything is created if one has no compatible version.</Note>}
          <div className="grid2">
            {templates.map((x) => (
              <button key={x.id} className="choice" aria-pressed={tpl === x.id} disabled={!DEMO && !swLive(x.software)} onClick={() => pickTemplate(x.id)}>
                <div className="row"><ServerIcon id={x.iconId} size={32} /><div><strong>{x.name} {!DEMO && !swLive(x.software) && <LaterTag />}</strong><div className="small muted">{x.forWhat}</div></div></div>
              </button>
            ))}
            <button className="choice" aria-pressed={false} onClick={() => { pickTemplate("blank"); setStep(3); }}><strong>Custom</strong><span className="small muted">Skip templates and choose everything yourself.</span></button>
          </div>
          <div className="panel">
            <div className="panel-h"><h3>{t.name}: what it sets up</h3><span className="tag">editable in later steps</span></div>
            <div className="panel-b grid2">
              <dl className="kv">
                <dt>Software</dt><dd>{t.software} <span className="faint small">— {t.softwareWhy}</span></dd>
                <dt>Memory</dt><dd className="num">about {t.ramGb} GB</dd>
                <dt>Bedrock</dt><dd>{t.bedrock === "works" ? <Tone tone="ok">Works</Tone> : t.bedrock === "partial" ? <Tone tone="warn">Works, some features limited</Tone> : <Tone tone="idle">Not supported</Tone>}</dd>
                <dt>Friends need</dt><dd>{!DEMO && t.id === "modded" ? "The same loader and Minecraft version, plus every mod marked “Friends must install this too” on the review step." : t.friendsNeed}</dd>
                {DEMO ? t.settings.map((s) => <Fragment key={s.key}><dt>{s.key}</dt><dd>{s.value}</dd></Fragment>)
                  : <><dt>Applied now</dt><dd>{liveSettings(tpl).length ? liveSettings(tpl).map(([k, v]) => <div key={k} className="mono small">{k}={v}</div>) : "Minecraft defaults"}</dd>
                    {t.settings.filter((x) => !LIVE_LABELS.includes(x.key)).map((s) => <Fragment key={s.key}><dt>{s.key}</dt><dd className="faint">{s.value} <LaterTag /></dd></Fragment>)}</>}
              </dl>
              <div className="stack">
                <p className="eyebrow">Included {t.software === "NeoForge" ? "mods" : "plugins"} {DEMO && "(sample)"}</p>
                {t.extras.length === 0 && <p className="muted">None.</p>}
                {t.extras.map((e) => <div key={e.name}><b>{e.name}</b><div className="small muted">{e.why}</div></div>)}
                {t.manualSetup && <Note tone="warn" title="Needs manual setup">{t.manualSetup}</Note>}
                {tpl === "modded" && (DEMO ? <Note tone="warn" title="Friends must install these too">☐ NeoForge 21.1 loader &nbsp; ☐ Create &nbsp; ☐ FerriteCore. We’ll put this checklist in the invite.</Note>
                  : <Note tone="warn" title="Friends must install these too">Players need the same loader and the mods marked “Friends need it”. The review step lists them for your version.</Note>)}
              </div>
            </div>
          </div>
        </div>}

        {step === 2 && <div className="stack-16">
          <label className="field" style={{ maxWidth: 420 }}><span>Server name</span><input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={() => setName(name.trim().replace(/\s+/g, " ") || "New Server")} /><span className="hint">Only you see this name in the app. Friends see the server list message.</span></label>
          <div className="stack">
            <div className="spread" style={{ flexWrap: "wrap" }}><h3>Icon</h3>
              <div className="row wrap">
                <div className="addr" style={{ background: "var(--raised)", paddingLeft: 8 }}><Search size={13} /><input aria-label="Search icons" placeholder="Search icons…" value={q} onChange={(e) => setQ(e.target.value)} style={{ border: 0, background: "none", outline: "none", height: 24, width: 160 }} /></div>
                <select className="input" style={{ width: "auto", height: 28 }} aria-label="Icon category" value={iconCat} onChange={(e) => setIconCat(e.target.value)}><option value="all">All icons ({serverIcons.length})</option>{ICON_CATS.map((c) => <option key={c} value={c}>{c}</option>)}</select>
                <button className="btn sm" onClick={() => fileRef.current?.click()}><Upload size={13} />Upload image</button>
                {!DEMO && iconOrig && customPng && <button className="btn sm" onClick={() => setEditing(iconOrig)}>Adjust</button>}
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/bmp" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
                  if (DEMO) { setCustom(URL.createObjectURL(f)); return; }
                  try { setEditing(await loadIconImage(f)); }
                  catch (er) { toast(er instanceof Error ? er.message : "That picture couldn’t be read.", "bad"); } }} />
              </div>
            </div>
            <div className="icongrid" role="group" aria-label="Icons">
              {icons.map((i) => <button key={i.id} className="iconcell" aria-pressed={!custom && icon === i.id} onClick={() => { setIcon(i.id); setCustom(undefined); setCustomPng(null); }}><ServerIcon id={i.id} size={36} />{i.label}</button>)}
              {icons.length === 0 && <p className="faint">No icons match “{q}”{iconCat !== "all" ? ` in ${iconCat}` : ""}.</p>}
            </div>
            {custom && <p className="small muted">{DEMO ? "Custom image will be resized to 64×64 pixels, as Minecraft requires." : "Your picture is made into the 64×64 PNG Minecraft requires. The original is kept in the server’s folder."}</p>}
            {editing && <IconEditor img={editing} name={name} onCancel={() => setEditing(null)} onDone={(png, url) => { setCustomPng(png); setCustom(url); setIconOrig(editing); setEditing(null); }} />}
          </div>
          <div className="field" style={{ maxWidth: 520 }}>
            <label htmlFor="wz-seed" style={{ fontWeight: 500 }}>World seed (optional)</label>
            <div className="row"><input id="wz-seed" className="input mono" style={{ flex: 1 }} value={seed} maxLength={80} spellCheck={false} autoComplete="off" aria-describedby="wz-seed-hint" aria-invalid={!!seedErr} onChange={(e) => setSeed(e.target.value)} />
              {seed.trim() && <CopyBtn text={seed.trim()} label="Copy seed" small={false} />}</div>
            <span id="wz-seed-hint" className={`small ${seedErr ? "tone-bad" : "muted"}`}>{seedErr ? `▲ ${seedErr}` : "Leave blank for a random world. The same seed and Minecraft version make the same terrain. The real seed is shown after the world is created."}</span>
          </div>
          <div className="stack"><p className="eyebrow">How it looks in Minecraft’s server list</p>
            <div className="mcpreview"><ServerIcon id={icon} custom={custom} size={48} style={{ background: "#1a1a1a" }} /><div style={{ flex: 1 }}><div className="spread"><span>{name || "New Server"}</span><span style={{ color: "#a8a8a8" }}>0/{maxP}</span></div><div className="motd">A Minecraft Server</div></div></div>
          </div>
        </div>}

        {step === 3 && <div className="stack-16">
          <Tip id="wizard-software">Not sure? Paper runs plugins and is faster than plain Vanilla. Pick Fabric, Forge or NeoForge only if you want mods that friends also install.</Tip>
          <Note tone="ok" title={`Recommended: ${recommendedSw}`}>{recommendedSw === "Paper" ? "Runs Bukkit plugins and handles more players than Vanilla with the same gameplay." : recommendedSw === "NeoForge" ? "Most popular content mods for 1.21.1 are built for NeoForge." : "Exactly the game Mojang ships, with no add-ons."}</Note>
          <div className="panel" role="radiogroup" aria-label="Server software"><table className="t"><tbody>
            {softwareOptions.filter((o) => showAdv || !o.advanced).map((o) => (
              <tr key={o.name} className={swLive(o.name) ? "clickable" : undefined} onClick={() => swLive(o.name) && setSw(o.name as Software)} >
                <td style={{ width: 28 }}><input type="radio" name="sw" checked={sw === o.name} disabled={!swLive(o.name)} onChange={() => setSw(o.name as Software)} aria-label={o.name} /></td>
                <td style={{ width: 130 }}><b>{o.name}</b> {o.name === recommendedSw && <span className="tag accent">Recommended</span>} {!swLive(o.name) && <LaterTag />}</td>
                <td style={{ width: 90 }}><span className="tag">{o.kind}</span></td>
                <td className="muted">{o.desc} {o.advanced && <span className="tag warn">Advanced</span>}</td>
              </tr>))}
          </tbody></table></div>
          <button className="btn ghost sm" style={{ justifySelf: "start" }} onClick={() => setShowAdv(!showAdv)}>{showAdv ? "Hide" : "Show"} advanced options (Folia, Spigot, CraftBukkit, Quilt, Velocity, custom JAR)</button>
          {(sw === "Spigot" || sw === "CraftBukkit") && <Note tone="info">{sw} can’t be downloaded ready-made. We’ll build it on your PC with <Term tip="Official tool that compiles Spigot/CraftBukkit from source. Takes 5–10 minutes.">BuildTools</Term>. Paper is a faster alternative that runs the same plugins.</Note>}
          {sw === "Custom JAR" && (DEMO ? <DropZone accept=".jar" label="Drop a server .jar here" onFiles={(n) => toast(`${n[0]} selected as the server file (mockup)`, "info")} />
            : <div className="box stack">
                <div className="row"><button className="btn" onClick={async () => {
                  const f = await openDialog({ multiple: false, directory: false, filters: [{ name: "Server .jar", extensions: ["jar"] }] });
                  if (typeof f === "string") setCustomJar(f);
                }}><FolderOpen size={14} />Choose .jar file…</button>{customJar && <span className="mono small">{customJar}</span>}</div>
                <span className="small muted">We copy the file into the new server’s folder and check that Java can start it. Only use server files from a source you trust: the app can’t check where it came from.</span>
              </div>)}
          {sw === "Velocity" && !DEMO && <Note tone="info">Velocity is a proxy: it links game servers behind one address but has no world of its own. After setup, list your game servers in <span className="mono">velocity.toml</span> (Files tab).</Note>}
          {!isCustom && <label className="field" style={{ maxWidth: 260 }}><span>{sw === "Velocity" ? "Velocity version" : "Minecraft version"}</span>
            {DEMO ? <select className="input" value={ver} onChange={(e) => setVer(e.target.value)}>{["1.21.4", "1.21.3", "1.21.1", "1.20.6", "1.20.4", "1.19.4"].map((v) => <option key={v}>{v}</option>)}</select>
              : verErr ? <span className="small tone-bad" role="alert">▲ Couldn’t load versions: {verErr}</span>
              : !versions ? <div className="skeleton" style={{ height: 30 }} aria-label="Loading versions" />
              : <select className="input" value={ver} onChange={(e) => setVer(e.target.value)}>{versions.map((v) => <option key={v.id} value={v.id}>{v.id}{v.latest ? " (latest)" : ""}</option>)}</select>}
            <span className="hint">{sw === "Velocity" ? "Players can use any recent Minecraft version; your game servers decide." : <>Friends must play this exact version{sw === "Paper" && DEMO ? " (or newer, with ViaVersion)" : ""}.</>}{!DEMO && ` ${SOURCE[sw] ?? ""}`}</span></label>}
        </div>}

        {step === 4 && <div className="stack-16">
          <Tip id="wizard-memory">More memory helps big worlds and many mods, but too much leaves your PC short. The recommended value fits most groups of friends.</Tip>
          <label className="field"><span>Memory for this server: <b className="num">{ram} GB</b> {ram !== recRam ? <button className="btn sm" onClick={() => setRam(recRam)}>Use recommended ({recRam} GB)</button> : <span className="tag accent">Recommended</span>}</span>
            <input type="range" min={1} max={maxRam} value={Math.min(ram, maxRam)} onChange={(e) => setRam(+e.target.value)} />
            <span className="hint">Your PC has {DEMO ? pc.totalRamGb : P.totalGb} GB. We keep {DEMO ? pc.windowsReserveGb : reserves(P.totalGb).windowsGb} GB for Windows and {DEMO ? pc.gameReserveGb : P.gameGb} GB if you also play on this PC. Recommended is based on {count} players with {extras === "none" ? "no extras" : extras}.</span></label>
          {ram > 12 && <Note tone="warn">More than 12 GB rarely helps and can cause longer pauses. Only go higher for big mod packs.</Note>}
          {ram < 3 && extras === "mods" && <Note tone="bad">Mod packs usually crash with less than 4 GB.</Note>}
          <div className="field"><span style={{ fontWeight: 500 }}>Player limit</span><Stepper value={maxP} onChange={setMaxP} min={1} max={100} label="Player limit" unit="players at once" /><span className="hint">1–100. Type a number or use − and +.</span></div>
        </div>}

        {step === 5 && <div className="stack-16">
          <p className="muted">{DEMO ? "You can change or add methods later in the server’s Connect tab." : "In this version, players on this PC and your home network can join. Tunnels, public IP and domains arrive in a later version."}</p>
          <div className="grid2">{JOIN_METHODS.map(([v, l, tg, d]) => {
            const soon = !DEMO && v !== "lan";
            return <button key={v} className="choice" aria-pressed={DEMO ? method === v : viewJoin === v} aria-describedby={soon ? "join-soon" : undefined} onClick={() => { setViewJoin(v); if (!soon) setMethod(v); }}><div className="row"><strong>{l}</strong>{tg && <span className={`tag ${tg === "Recommended" ? "accent" : ""}`}>{tg}</span>}{soon && <span className="tag">Not available yet</span>}</div><span className="small muted">{d}</span></button>;
          })}</div>
          {!DEMO && viewJoin !== "lan" && <div id="join-soon" className="note" role="status"><div><b>{joinLabel(viewJoin)} is not available yet.</b> It arrives with the connecting-players update, which sets it up and checks it works. Your server uses <b>Same Wi-Fi only</b> for now: players on this PC and your home network can join. You can switch later.</div></div>}
          {!DEMO && viewJoin === "lan" && <div className="note" role="status"><div><b>Same Wi-Fi only.</b> Players on this PC join with the address shown after setup. Friends on your home network use this PC’s network address with the same port.</div></div>}
        </div>}

        {step === 6 && <div className="stack-16">
          <p>Mojang requires everyone who runs a Minecraft server to agree to the Minecraft End User License Agreement (EULA). It covers, for example, that you can’t sell gameplay advantages.</p>
          <a href="https://aka.ms/MinecraftEULA" target="_blank" rel="noreferrer" className="row" style={{ gap: 4 }} onClick={(e) => { e.preventDefault(); if (!DEMO) api.openLink("eula").catch((er) => toast(errText(er), "bad")); }} title={DEMO ? "In the mockup this link does not open" : "Opens in your web browser"}>Read the Minecraft EULA <ExternalLink size={13} /></a>
          <label className="check box"><input type="checkbox" checked={eula} onChange={(e) => setEula(e.target.checked)} /><span><strong>I have read and agree to the Minecraft EULA</strong><br /><span className="muted small">We write <code className="mono">eula=true</code> to this server’s eula.txt only after you tick this.</span></span></label>
          {!eula && <p className="small faint">Tick “I agree” to continue. A Minecraft server can’t run until the EULA is accepted.</p>}
        </div>}

        {step === 7 && <div className="panel"><div className="panel-b">
          <dl className="kv">
            <dt>Name</dt><dd className="row"><ServerIcon id={icon} custom={custom} size={20} />{name}</dd>
            <dt>Template</dt><dd>{t.name}</dd>
            <dt>Software</dt><dd>{sw} {isCustom ? "" : ver}{!DEMO && preview?.buildLabel ? <span className="faint small"> · {preview.buildLabel}</span> : null}</dd>
            <dt>Java</dt><dd>{DEMO ? "Java 21 — downloaded automatically" : preview ? `Java ${preview.javaMajor} ${preview.javaJdk ? "development kit (JDK, needed by BuildTools)" : ""} (Eclipse Temurin) — ${preview.javaInstalled ? "already on this PC" : "downloaded automatically"}` : previewErr ? <span className="tone-bad">▲ {previewErr}</span> : "Checking…"}</dd>
            {!DEMO && t.extras.length > 0 && !isCustom && <><dt>{crate(sw)}</dt><dd>
              {checkErr ? <span className="tone-bad">▲ Couldn’t check Modrinth: {checkErr}. The server can still be created without them.</span>
                : !checks ? "Checking compatible versions on Modrinth…"
                : <div className="stack" style={{ gap: 6 }}>
                  {checks.map((c) => <div key={c.name}>
                    {c.status === "ok" ? (c.optional
                      ? <label className="check"><input type="checkbox" checked={!!optIn[c.name]} onChange={(e) => setOptIn({ ...optIn, [c.name]: e.target.checked })} /><span><b>{c.name}</b> {c.version} <span className="faint small">(optional)</span></span></label>
                      : <span><Tone tone="ok">Will install</Tone> <b>{c.name}</b> {c.version}</span>)
                      : <span><Tone tone={c.optional ? "idle" : "warn"}>{c.status === "wrong-software" ? "Not for this software" : c.status === "none" ? "No compatible version" : "Couldn’t check"}</Tone> <b>{c.name}</b> <span className="small muted">— skipped. {c.detail}</span></span>}
                    {c.deps.length > 0 && <div className="small faint">Also installs: {c.deps.join(", ")}</div>}
                    {c.friendsNeed && <div className="small tone-warn">Friends must install this too.</div>}
                  </div>)}
                </div>}
            </dd></>}
            <dt>World seed</dt><dd>{seed.trim() ? <span className="mono">{seed.trim()}</span> : "Random (shown after the world is created)"}</dd>
            <dt>Memory / players</dt><dd className="num">{ram} GB · up to {maxP}</dd>
            <dt>Port</dt><dd><span className="mono">{nextPort ?? "…"}</span> <span className="faint">(next unused port)</span>{nextPort != null && <div className="small muted">{portNote(nextPort, servers)}</div>}</dd>
            <dt>Bedrock</dt><dd>{bedrock ? `On — port ${19132 + 1}` : "Off"}</dd>
            {!DEMO && preview?.downloadBytes ? <><dt>Download</dt><dd>{fmtBytes(preview.downloadBytes)}{preview.build ? ` · build ${preview.build}` : ""}{preview.javaInstalled ? "" : " plus Java"}</dd></> : null}
            <dt>Friends join by</dt><dd>{joinLabel(method)}</dd>
            {!DEMO && liveSettings(tpl).some(([k, v]) => k === "white-list" && v === "true") && <><dt>Whitelist</dt><dd>On. Add yourself and your friends in the Players tab before joining.</dd></>}
            <dt>EULA</dt><dd><Tone tone="ok">Agreed</Tone></dd>
            <dt>Folder</dt><dd className="mono small">{DEMO ? <>C:\Users\you\ServerInstance\{name.toLowerCase().replace(/\W+/g, "-")}</> : preview?.folder ?? "…"}</dd>
          </dl>
        </div></div>}

        <div className="spread" style={{ borderTop: "1px solid var(--line)", paddingTop: 14 }}>
          <button className="btn" disabled={step === 0} onClick={() => setStep(step - 1)}><ArrowLeft size={14} />Back</button>
          {step < 7 ? <button className="btn primary" disabled={!canNext} onClick={() => setStep(step + 1)}>Next: {stepNames[step + 1].toLowerCase()}<ArrowRight size={14} /></button>
            : <button className="btn primary" disabled={!DEMO && (!preview || !eula)} onClick={() => setInstalling(true)}>Create server</button>}
        </div>
      </div></div>

      <aside style={{ borderLeft: "1px solid var(--line)", padding: 18, overflow: "auto", background: "var(--sunk)" }} className="stack-12">
        <p className="eyebrow">What this creates</p>
        <div className="row"><ServerIcon id={icon} custom={custom} size={40} /><div><b>{name}</b><div className="small faint">{sw} {isCustom ? "" : ver}</div></div></div>
        <dl className="kv small">
          <dt>Template</dt><dd>{t.name}</dd>
          <dt>Players</dt><dd>{count} expected, max {maxP}</dd>
          <dt>Memory</dt><dd>{ram} GB</dd>
          <dt>Extras</dt><dd>{extras}</dd>
          <dt>Bedrock</dt><dd>{bedrock ? "yes" : "no"}</dd>
          <dt>Joining</dt><dd>{joinLabel(method)}</dd>
        </dl>
        <p className="small faint">Nothing is downloaded until you press Create server on the last step.</p>
      </aside>
    </div>
  );
}

function Install({ name, icon, sw, ver, fail, onDone, onBack }: { name: string; icon: string; sw: Software; ver: string; fail: boolean; onDone: (startNow: boolean) => void; onBack: () => void }) {
  const steps = [
    "Checking disk space and folder",
    "Downloading Java 21 runtime",
    ...(sw === "Spigot" || sw === "CraftBukkit" ? ["Building with BuildTools (5–10 min)"] : [`Downloading ${sw} ${ver}`]),
    "Verifying file checksum",
    "Writing eula.txt and settings",
    "Installing plugins (sample)",
    "First start: generating world",
  ];
  const [i, setI] = useState(0);
  const failAt = 3;
  useEffect(() => {
    if (fail && i === failAt) return;
    if (i >= steps.length) return;
    const tm = setTimeout(() => setI(i + 1), i === 2 ? 1400 : 700);
    return () => clearTimeout(tm);
  }, [i, fail, steps.length]);
  const failed = fail && i === failAt;
  const done = i >= steps.length;
  return (
    <div className="scroll"><div className="page stack-16" style={{ maxWidth: 680, margin: "0 auto", paddingTop: 48 }}>
      <div className="row"><span className={done ? "sig-land plate ok" : "plate"}><ServerIcon id={icon} size={48} /></span><div><h1>{done ? `${name} is ready` : failed ? "Setup stopped" : `Setting up ${name}`}</h1><p className="muted">{sw} {ver}</p></div></div>
      <div className="progress" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={Math.min(i, steps.length)}><span style={{ ["--p" as string]: Math.min(i, steps.length) / steps.length, background: failed ? "var(--bad)" : undefined }} /></div>
      <ol className="steps" aria-live="polite">
        {steps.map((s, k) => (
          <li key={s} className="row" style={{ padding: "6px 4px", gap: 10 }}>
            {k < i ? <Check size={15} className="tone-ok pop" /> : k === i && failed ? <CircleAlert size={15} className="tone-bad" /> : k === i ? <Loader2 size={15} className="spin tone-info" /> : <span style={{ width: 15, height: 15, border: "1px solid var(--line-strong)" }} />}
            <span style={{ color: k > i ? "var(--text-3)" : undefined }}>{s}</span>
            {k === 2 && k === i && !failed && <span className="faint small mono num">48.2 / 51.0 MB</span>}
          </li>
        ))}
      </ol>
      {failed && <Note tone="bad" title="The downloaded file didn’t match its checksum">
        <div className="stack"><span>This usually means the download was interrupted or changed on the way. Nothing was installed, and your other servers are untouched.</span>
          <span className="mono small">expected sha256 9f2c…a41e, got 0b77…13d0</span>
          <div className="row"><button className="btn sm primary" onClick={() => setI(failAt - 1)}>Try again</button><button className="btn sm" onClick={onBack}>Back to review</button></div></div></Note>}
      {done && <><Note tone="ok" title="Done">Your server is installed and stopped. Start it from the next screen, then share the address from Connect.</Note>
        <div className="row"><button className="btn primary" onClick={() => onDone(true)}>Start {name}</button><button className="btn" onClick={() => onDone(false)}>Open without starting</button></div>
        <p className="small muted">Next you’ll get an address to share in the Connect tab.</p></>}
    </div></div>
  );
}

export function ImportServer() {
  const { go, toast } = useApp();
  const [picked, setPicked] = useState(false);
  return (
    <div className="scroll"><div className="page stack-16" style={{ maxWidth: 760 }}>
      <h1>Import an existing server</h1>
      <p className="muted">Point us to a folder that already has a Minecraft server in it. We copy nothing until you confirm, and we never change the original folder.</p>
      {!picked ? <DropZone accept=".zip" label="Drop a server folder or .zip here" hint="Or choose a folder. We copy it; the original is never changed." onFiles={() => setPicked(true)}><button className="btn" onClick={() => setPicked(true)}><FolderOpen size={14} />Choose folder…</button></DropZone> : (
        <div className="panel"><div className="panel-h"><span className="mono small">D:\old-pc\mc-server</span><button className="btn ghost sm" onClick={() => setPicked(false)}>Choose another folder</button></div>
          <div className="panel-b stack-12">
            <dl className="kv">
              <dt>Detected</dt><dd>Paper 1.20.4 <Tone tone="ok">recognised</Tone></dd>
              <dt>World</dt><dd>world, world_nether, world_the_end (1.8 GB)</dd>
              <dt>Plugins</dt><dd>12 found · 2 have no 1.20.4 build listed</dd>
              <dt>EULA</dt><dd><Tone tone="warn">Not accepted in this folder — you’ll be asked</Tone></dd>
              <dt>Port</dt><dd className="mono">25565 is taken by Weekend Survival → will use 25569</dd>
            </dl>
            <Note tone="info">Archives are checked for unsafe paths before extracting.</Note>
            <div className="row"><button className="btn primary" onClick={() => { toast("Server imported as a copy. Your original folder is unchanged (mockup)"); go({ name: "home" }); }}>Import as a copy</button><button className="btn" onClick={() => go({ name: "home" })}>Cancel</button></div>
          </div></div>)}
    </div></div>
  );
}

/** server.properties values each template sets. Display only: the backend applies the same
 *  list from src-tauri/src/templates.rs (keep the two in step). */
const LIVE_LABELS = ["Difficulty", "Game mode", "PvP", "View distance", "Mob spawning", "Max players", "Whitelist", "Backups", "Spawn protection", "Max tick time", "Loader", "Starting point"];
export function liveSettings(tpl: string): [string, string][] {
  switch (tpl) {
    case "survival": return [["gamemode", "survival"], ["difficulty", "normal"], ["pvp", "true"], ["view-distance", "10"], ["white-list", "true"], ["enforce-whitelist", "true"]];
    case "creative": return [["gamemode", "creative"], ["force-gamemode", "true"], ["difficulty", "peaceful"], ["spawn-monsters", "false"]];
    case "modded": return [["max-tick-time", "-1"]];
    case "minigames": return [["gamemode", "adventure"], ["force-gamemode", "true"], ["spawn-protection", "16"]];
    default: return [];
  }
}

const crate = (sw: string) => ["Fabric", "Quilt", "Forge", "NeoForge"].includes(sw) ? "Mods" : "Plugins";

/** Where each software comes from (shown under the version list). */
const SOURCE: Record<string, string> = {
  Vanilla: "From Mojang.", Paper: "From PaperMC (stable builds only).", Folia: "From PaperMC (stable builds only).", Velocity: "From PaperMC (recommended builds only).",
  Purpur: "From PurpurMC.", Fabric: "Official Fabric installer, with Mojang’s server.", Quilt: "Official Quilt installer, with Mojang’s server.",
  Forge: "Official Forge installer (recommended build where there is one). Minecraft 1.17 and newer.", NeoForge: "Official NeoForge installer.",
  Spigot: "Built on your PC with SpigotMC’s BuildTools.", CraftBukkit: "Built on your PC with SpigotMC’s BuildTools.",
};

const isChecksum = (e: ApiError | null) => e?.kind === "checksum";

/** Real setup screen: runs the backend job and shows its actual steps, bytes and errors. */
function RealInstall({ name, icon, custom, sw, ver, makeReq, onDone, onBack }: {
  name: string; icon: string; custom?: string; sw: Software; ver: string;
  makeReq: () => Promise<import("../api").CreateRequest>; onDone: (id: string, startNow: boolean) => void; onBack: () => void;
}) {
  const [job, setJob] = useState<string | null>(null);
  const [prog, setProg] = useState<JobProgress | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [doneId, setDoneId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const jobRef = useRef<string | null>(null);

  const [cancelling, setCancelling] = useState(false);
  useEffect(() => {
    let alive = true;
    jobRef.current = null; setJob(null); setCancelling(false);
    setErr(null); setProg(null); setDoneId(null);
    (async () => {
      try {
        // runJob buffers events that arrive before the job id is known, so a fast finish or cancel is never missed.
        const id = await runJob(async () => api.createServer(await makeReq()), (p) => { if (alive) setProg(p); }, (jid) => { if (alive) { jobRef.current = jid; setJob(jid); } });
        if (alive && id) setDoneId(id);
      } catch (e) { if (alive) setErr(e as ApiError); }
      finally { if (alive) { setJob(null); setCancelling(false); } }
    })();
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const steps = prog?.steps ?? ["Preparing"];
  const i = doneId ? steps.length : prog?.step ?? 0;
  const frac = prog?.total && prog.done != null ? Math.min(1, prog.done / prog.total) : 0;
  const failed = !!err;
  const done = !!doneId;
  const cancelled = err?.kind === "cancelled";
  return (
    <div className="scroll"><div className="page stack-16" style={{ maxWidth: 680, margin: "0 auto", paddingTop: 48 }}>
      <div className="row"><span className={done ? "sig-land plate ok" : "plate"}><ServerIcon id={icon} custom={custom} size={48} /></span><div><h1>{done ? `${name} is ready` : failed ? "Setup stopped" : `Setting up ${name}`}</h1><p className="muted">{sw} {ver}</p></div></div>
      <div className="progress" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={Math.min(i, steps.length)}><span style={{ ["--p" as string]: Math.min(steps.length, i + (done ? 0 : frac)) / steps.length, background: failed ? "var(--bad)" : undefined }} /></div>
      <ol className="steps" aria-live="polite">
        {steps.map((s, k) => (
          <li key={s} className="row" style={{ padding: "6px 4px", gap: 10 }}>
            {k < i ? <Check size={15} className="tone-ok pop" /> : k === i && failed ? <CircleAlert size={15} className="tone-bad" /> : k === i && job ? <Loader2 size={15} className="spin tone-info" /> : <span style={{ width: 15, height: 15, border: "1px solid var(--line-strong)" }} />}
            <span style={{ color: k > i ? "var(--text-3)" : undefined }}>{s}</span>
            {k === i && !failed && !done && prog?.done != null && <span className="faint small mono num">{prog.note === "Unpacking" ? `${prog.done} / ${prog.total} files` : prog.total ? `${(prog.done / 1e6).toFixed(1)} / ${(prog.total / 1e6).toFixed(1)} MB` : `${(prog.done / 1e6).toFixed(1)} MB`}</span>}
          </li>
        ))}
      </ol>
      {prog?.note && prog.note !== "Unpacking" && !done && !failed && <p className="small muted">{prog.note}</p>}
      {!done && !failed && job && <div className="row"><button className="btn" disabled={cancelling} aria-busy={cancelling} onClick={() => { setCancelling(true); api.cancelJob(job).then((ok) => { if (!ok) setCancelling(false); }).catch(() => setCancelling(false)); }}>{cancelling ? <><Loader2 size={13} className="spin" />Cancelling…</> : "Cancel setup"}</button><span className="small faint" role="status">{cancelling ? "Stopping the current step and removing this server’s folder. Don’t close the app." : "Cancelling removes this server’s folder. Downloaded Java stays for next time."}</span></div>}
      {failed && <Note tone={cancelled ? "info" : "bad"} title={cancelled ? "Setup cancelled" : isChecksum(err) ? "The downloaded file didn’t match its checksum" : "Setup couldn’t finish"}>
        <div className="stack"><span>{cancelled ? "Nothing was kept for this server." : isChecksum(err) ? "This usually means the download was interrupted or changed on the way. Nothing was installed, and your other servers are untouched." : `${err?.message} Nothing was kept for this server, and your other servers are untouched.`}</span>
          {isChecksum(err) && <span className="mono small">{err?.message}</span>}
          <div className="row"><button className="btn sm primary" onClick={() => setAttempt(attempt + 1)}>Try again</button><button className="btn sm" onClick={onBack}>Back to review</button></div></div></Note>}
      {done && <><Note tone="ok" title="Done">Your server is installed, its world is generated, and it’s stopped. Start it now or from the next screen.</Note>
        <div className="row"><button className="btn primary" onClick={() => onDone(doneId!, true)}>Start {name}</button><button className="btn" onClick={() => onDone(doneId!, false)}>Open without starting</button></div>
        <p className="small muted">Players on this PC join with the address on the next screen.</p></>}
    </div></div>
  );
}
