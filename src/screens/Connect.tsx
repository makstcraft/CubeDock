import { useEffect, useState } from "react";
import { ExternalLink, Globe, Home, Laptop, Link2, Loader2, Router, ShieldAlert, Wifi } from "lucide-react";
import { useApp } from "../state";
import { pc } from "../data/servers";
import { Address, CopyBtn, Note, Term, Tone, useTicker } from "../components/ui";
import type { Server } from "../data/types";

type Method = "pc" | "lan" | "direct" | "domain" | "tunnel";

export function ConnectTab({ s }: { s: Server }) {
  const { demo, confirm, toast, go } = useApp();
  const [m, setM] = useState<Method>("tunnel");
  const [tunnel, setTunnel] = useState<"none" | "linking" | "linked">("none");
  const [upnp, setUpnp] = useState<"idle" | "trying" | "failed" | "ok">("idle");
  const [fw, setFw] = useState(false);
  const [domain, setDomain] = useState("play.example.com");
  const [invitePick, setInviteAddr] = useState<string | null>(null);
  const bedrockOn = s.bedrock === "running" && s.bedrockPort;
  // Tesler: choose the best address that actually works, unless the user picked one.
  const inviteAddr = invitePick ?? (tunnel === "linked" ? "tunnel" : demo.domainState === "working" ? "domain" : upnp === "ok" ? "direct" : "lan");
  const tunnelAddr = `${s.id}-sam.gl.joinmc.link`;
  const publicAddr = `${pc.publicIp}:${s.javaPort}`;
  const domainClean = domain.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/:].*$/, "").replace(/\.$/, "");
  const domainOk = /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(domainClean);
  const sub = domainClean.split(".")[0];
  const root = domainClean.split(".").slice(1).join(".");

  const methods: { id: Method; label: string; icon: typeof Home; status: JSX.Element; sub: string }[] = [
    { id: "pc", label: "This PC", icon: Laptop, sub: "Only you, playing here", status: s.status === "running" ? <Tone tone="ok">Working</Tone> : <Tone tone="idle">Server stopped</Tone> },
    { id: "lan", label: "Same Wi-Fi", icon: Wifi, sub: "People in your home", status: s.status === "running" ? <Tone tone="ok">Reachable on LAN</Tone> : <Tone tone="idle">Server stopped</Tone> },
    { id: "tunnel", label: "Tunnel (playit.gg) · Recommended", icon: Link2, sub: "Friends anywhere. No router setup.", status: tunnel === "linked" ? <Tone tone="ok">Connected</Tone> : <Tone tone="idle">Not set up</Tone> },
    { id: "direct", label: "Direct public IP", icon: Router, sub: "Advanced · needs router setup", status: demo.cgnat ? <Tone tone="bad">Won’t work (CGNAT)</Tone> : upnp === "ok" ? <Tone tone="ok">Port open</Tone> : <Tone tone="warn">Needs port forwarding</Tone> },
    { id: "domain", label: "Custom domain", icon: Globe, sub: "Advanced · your own domain", status: <DomainTone state={demo.domainState} /> },
  ];

  const invite = [
    `Join my Minecraft server "${s.name}"!`,
    `Address: ${inviteAddr === "tunnel" ? tunnelAddr : inviteAddr === "domain" ? domainClean : inviteAddr === "direct" ? publicAddr : `${pc.localIp}:${s.javaPort}`}`,
    `Version: Minecraft Java ${s.version}`,
    s.software === "NeoForge" ? "Mods needed: NeoForge 21.1, Create, Ponder (install the pack I sent)" : "No mods needed.",
    bedrockOn ? `Bedrock (phone/console): ${inviteAddr === "tunnel" ? "bedrock-" + tunnelAddr : pc.publicIp}  port ${s.bedrockPort}` : "",
    "It’s only online while my PC is on.",
  ].filter(Boolean).join("\n");

  return (
    <div className="split">
      <div className="stack-16">
        <div className="panel">
          <table className="t">
            <tbody>
              {methods.map((x) => (
                <tr key={x.id} className={`clickable method ${m === x.id ? "is-on" : ""}`} onClick={() => setM(x.id)}>
                  <td style={{ width: 34 }}><x.icon size={16} className={m === x.id ? "" : "faint"} /></td>
                  <td><button className="btn ghost sm" style={{ padding: 0, height: "auto", fontWeight: 600, color: "var(--text)" }} aria-pressed={m === x.id} onClick={() => setM(x.id)}>{x.label}</button><div className="small faint">{x.sub}</div></td>
                  <td>{x.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {m === "pc" && <Section title="This PC" explain="Use this when you play Minecraft on the same computer that runs the server.">
          <Address value={`localhost:${s.javaPort}`} />
        </Section>}

        {m === "lan" && <Section title="Same Wi-Fi or home network" explain="Anyone connected to your home router can use this. It doesn’t work over the internet.">
          <Address value={`${pc.localIp}:${s.javaPort}`} />
          {!fw ? <Note tone="warn" title="Windows Firewall may block this"><div className="stack"><span>Windows asks before letting other devices reach a program. We can add a rule just for port {s.javaPort} (TCP).</span>
            <button className="btn sm" style={{ justifySelf: "start" }} onClick={() => confirm({ title: "Add a Windows Firewall rule?", action: "Add rule", body: <div className="stack"><p>Allow incoming connections on <b className="mono">TCP {s.javaPort}</b> for <b>{s.name}</b> on private networks only.</p><p className="muted small">Windows will show an admin prompt. We remove this rule if you delete the server.</p></div>, onConfirm: () => { setFw(true); toast(`Firewall rule added for TCP ${s.javaPort} (mockup)`); } })}>Add firewall rule…</button></div></Note>
            : <Tone tone="ok">Firewall rule "CubeDock – {s.name}" added</Tone>}
        </Section>}

        {m === "tunnel" && <Section title="Tunnel with playit.gg" explain="playit.gg is a free service that gives you a public address and passes players through to your PC. No router settings, and your home IP stays hidden.">
          {tunnel === "none" && <ol className="stack" style={{ margin: 0, paddingLeft: 18 }}>
            <li>We open playit.gg in your browser. Sign in or create a free account.</li>
            <li>Approve "CubeDock" to create tunnels for you.</li>
            <li>Come back here — the address appears automatically.</li>
            <li style={{ listStyle: "none", marginTop: 6 }}><button className="btn primary" onClick={() => { setTunnel("linking"); setTimeout(() => setTunnel("linked"), 2200); }}><ExternalLink size={13} />Link playit.gg account</button></li>
          </ol>}
          {tunnel === "linking" && <div className="row"><Loader2 size={15} className="spin tone-info" />Waiting for you to approve in the browser… <button className="btn ghost sm" onClick={() => setTunnel("none")}>Cancel</button></div>}
          {tunnel === "linked" && <div className="stack-12">
            <Field label="Java address" status={<Tone tone="ok">Tunnel online</Tone>}><Address value={tunnelAddr} /></Field>
            {bedrockOn && <Field label="Bedrock address (separate UDP tunnel)" status={<Tone tone="ok">Tunnel online</Tone>}><Address value={`bedrock-${tunnelAddr}`} /><span className="mono small">port {s.bedrockPort}</span></Field>}
            <Note tone="info">Want your own domain on a tunnel? playit.gg lists external domain support under its paid <b>Premium</b> plan. It isn’t free, and you set it up on playit.gg.</Note>
            <button className="btn danger sm" style={{ justifySelf: "start" }} onClick={() => confirm({ title: "Remove tunnel?", danger: true, action: "Remove tunnel", body: <p>Friends using <span className="mono">{tunnelAddr}</span> will no longer be able to join. You can create a new one later, but the address will change.</p>, onConfirm: () => setTunnel("none") })}>Remove tunnel</button>
          </div>}
        </Section>}

        {m === "direct" && <Section title="Direct public IP" explain="Friends connect straight to your home internet address. Your router must send that port to this PC (port forwarding).">
          {demo.cgnat && <Note tone="bad" title="Your internet provider shares one public IP between many homes (CGNAT)"><div className="stack"><span>Your router’s outside address (100.72.14.9) is different from your real public IP ({pc.publicIp.replace(/\.\d+\.\d+$/, ".•••.••")}). Port forwarding can’t work with this setup.</span><button className="btn sm primary" style={{ justifySelf: "start" }} onClick={() => setM("tunnel")}>Use a tunnel instead</button></div></Note>}
          <Note tone="warn" title="This shares your home IP address"><span>Anyone with it can see roughly where you are and could try to attack your connection. Share it only with people you trust. It’s hidden on screen; Copy still copies the real address.</span></Note>
          <Field label="Public address" status={upnp === "ok" ? <Tone tone="ok">Open</Tone> : <Tone tone="warn">Not reachable yet</Tone>}><Address value={publicAddr} masked /></Field>
          <p className="small muted">Your other servers share this IP with different ports, e.g. Build Plot uses …:25566.</p>
          <div className="box stack-12">
            <h3>Step 1 · Open port {s.javaPort} on your router</h3>
            {upnp === "idle" && <div className="stack"><p className="muted">We can ask your router to do it automatically using <Term tip="Universal Plug and Play: lets programs ask the router to open a port. Many routers support it; some have it off.">UPnP</Term>. We only try after you agree.</p>
              <div className="row"><button className="btn primary sm" onClick={() => confirm({ title: "Ask your router to open a port?", action: "Try UPnP", body: <p>We’ll request <b className="mono">TCP {s.javaPort} → {pc.localIp}:{s.javaPort}</b>{bedrockOn ? <> and <b className="mono">UDP {s.bedrockPort}</b></> : null}. We remove it when you stop hosting or delete the server.</p>, onConfirm: () => { setUpnp("trying"); setTimeout(() => setUpnp(demo.cgnat ? "failed" : "failed"), 1600); } })}>Try automatically (UPnP)</button>
                <button className="btn sm" onClick={() => setUpnp("failed")}>Show manual steps</button></div></div>}
            {upnp === "trying" && <div className="row"><Loader2 size={14} className="spin tone-info" />Asking router…</div>}
            {(upnp === "failed") && <div className="stack">
              <Note tone="warn">Your router didn’t accept the request (UPnP is probably turned off). Follow the manual steps below.</Note>
              <ol style={{ margin: 0, paddingLeft: 18 }} className="stack">
                <li>Open your router page: <span className="addr"><code>http://192.168.1.1</code><CopyBtn text="http://192.168.1.1" /></span></li>
                <li>Sign in (the password is often on a sticker on the router).</li>
                <li>Find <b>Port forwarding</b> (sometimes "Virtual server" or "NAT").</li>
                <li>Add a rule with these values (copy each one):
                  <div className="row wrap" style={{ marginTop: 6 }}><span className="faint">Protocol</span><b>TCP</b><span className="faint">Port</span><span className="addr"><code>{s.javaPort}</code><CopyBtn text={String(s.javaPort)} /></span><span className="faint">This PC</span><span className="addr"><code>{pc.localIp}</code><CopyBtn text={pc.localIp} /></span></div>{bedrockOn && <> Add a second rule for <b>UDP {s.bedrockPort}</b>.</>}</li>
                <li>Save, then press Test below.</li>
              </ol>
              <div className="row"><button className="btn sm" onClick={() => setUpnp("ok")}>Test port {s.javaPort}</button></div>
            </div>}
            {upnp === "ok" && <Note tone="ok">Router reports port {s.javaPort} is forwarded to this PC. <b>Outside check: could not check</b> — no external checker connected. Ask a friend to try.</Note>}
            <h3>Step 2 · Windows Firewall</h3>
            {fw ? <Tone tone="ok">Rule added for TCP {s.javaPort}</Tone> : <button className="btn sm" style={{ justifySelf: "start" }} onClick={() => confirm({ title: "Add a Windows Firewall rule?", action: "Add rule", body: <p>Allow incoming <b className="mono">TCP {s.javaPort}</b> for {s.name}. Windows will ask for admin permission.</p>, onConfirm: () => setFw(true) })}>Add firewall rule…</button>}
          </div>
          <Note tone="info" title="Your home IP can change">Most providers change it now and then, and the address you shared stops working. A <Term tip="A free service that gives you a name (like sam.ddns.net) that always points to your current home IP.">dynamic DNS</Term> name or a tunnel avoids this.</Note>
        </Section>}

        {m === "domain" && <Section title="Custom domain" explain="Use a domain you already own, like play.example.com. You add the records below at the company where you bought it. We don’t buy domains or log into your DNS account.">
          <label className="field" style={{ maxWidth: 360 }}><span>Domain or subdomain</span><input className="input mono" value={domain} onChange={(e) => setDomain(e.target.value)} aria-invalid={!domainOk} aria-describedby="domain-help" />
            {domainOk ? (domainClean !== domain ? <span className="hint" id="domain-help">We’ll use <b className="mono">{domainClean}</b></span> : <span className="hint" id="domain-help">Paste a link or type it; we tidy it up.</span>)
              : <span className="hint tone-bad" id="domain-help" role="alert">▲ That doesn’t look like a domain. Try something like play.example.com.</span>}</label>
          <Field label="Status" status={<DomainTone state={demo.domainState} />}>
            {demo.domainState === "wrong target" && <span className="small">The A record points to 198.51.100.7, not your IP.</span>}
            {demo.domainState === "wrong port" && <span className="small">The SRV record says port 25565, but this server uses {s.javaPort}.</span>}
            {demo.domainState === "waiting for DNS" && <span className="small faint">Changes can take a few minutes to a few hours.</span>}
          </Field>
          <div className="panel" style={{ overflowX: "auto" }}><table className="t mono" style={{ fontSize: 12 }}>
            <thead><tr><th>Type</th><th>Name</th><th>Value</th><th /></tr></thead>
            <tbody>
              <tr><td>A</td><td>{sub}</td><td>{pc.publicIp}</td><td><CopyBtn text={`${sub} A ${pc.publicIp}`} /></td></tr>
              {s.javaPort !== 25565 && <tr><td>SRV</td><td>_minecraft._tcp.{sub}</td><td>0 5 {s.javaPort} {domain}.</td><td><CopyBtn text={`_minecraft._tcp.${sub} SRV 0 5 ${s.javaPort} ${domain}.`} /></td></tr>}
            </tbody>
          </table></div>
          <p className="small muted">{s.javaPort !== 25565 ? <>Because this server isn’t on the default port 25565, the <b>SRV</b> record lets friends type just <span className="mono">{domain}</span> without the port.</> : "Default port — no SRV record needed."}</p>
          <p className="small muted">More servers on one domain? Use a subdomain each, e.g. <span className="mono">build.{root}</span> → SRV to port 25566.</p>
          {bedrockOn && <Note tone="info" title="Bedrock players">Bedrock ignores the SRV record. They enter server <span className="mono">{domain}</span> and port <span className="mono">{s.bedrockPort}</span> separately.</Note>}
          <Note tone="warn">This still uses port forwarding and reveals your home IP to anyone who looks up the domain.</Note>
        </Section>}

        <div className="row small faint"><ShieldAlert size={13} />Closing or deleting this server will offer to remove firewall and router rules the app created.</div>
      </div>

      <aside className="panel" style={{ position: "sticky", top: 0 }}>
        <div className="panel-h"><h3>Invite card</h3></div>
        <div className="panel-b stack-12">
          <label className="field"><span>Address to share</span>
            <select className="input" value={inviteAddr} onChange={(e) => setInviteAddr(e.target.value)}>
              <option value="tunnel">Tunnel (playit.gg){tunnel !== "linked" ? " — not set up" : ""}</option><option value="lan">Same Wi-Fi</option><option value="direct">Direct IP</option><option value="domain">Custom domain</option>
            </select></label>
          {inviteAddr === "tunnel" && tunnel !== "linked" && <Note tone="warn">Tunnel isn’t set up yet. <button className="btn ghost sm" onClick={() => setM("tunnel")}>Set up tunnel</button></Note>}
          <pre className="code" style={{ maxHeight: 260 }}>{invite}</pre>
          <div className="row"><CopyBtn text={invite} label="Copy invite" small={false} /><button className="btn ghost sm" onClick={() => go({ name: "fix", id: s.id })}>Diagnose joining problems</button></div>
        </div>
      </aside>
    </div>
  );
}

function DomainTone({ state }: { state: string }) {
  if (state === "working") return <Tone tone="ok">Working</Tone>;
  if (state === "waiting for DNS") return <Tone tone="info">Waiting for DNS</Tone>;
  if (state === "not set up") return <Tone tone="idle">Not set up</Tone>;
  return <Tone tone="bad">{state === "wrong target" ? "Points to wrong IP" : "Wrong port"}</Tone>;
}

function Section({ title, explain, children }: { title: string; explain: string; children: React.ReactNode }) {
  return <section className="panel"><div className="panel-h"><h2>{title}</h2></div><div className="panel-b stack-12"><p className="muted">{explain}</p>{children}</div></section>;
}
function Field({ label, status, children }: { label: string; status: React.ReactNode; children: React.ReactNode }) {
  return <div className="stack" style={{ gap: 4 }}><div className="row"><b>{label}</b>{status}</div><div className="row wrap">{children}</div></div>;
}

export function BedrockTab({ s }: { s: Server }) {
  const { demo, toast, setServers } = useApp();
  const base = demo.bedrockCase !== "auto" ? demo.bedrockCase : s.software === "NeoForge" || s.software === "Forge" ? "unsupported" : s.bedrock;
  const [phase, setPhase] = useState<"idle" | "installing" | "done">(s.bedrock === "running" ? "done" : "idle");
  const n = useTicker(phase === "installing", 600, 4);
  useEffect(() => {
    if (phase !== "installing" || n < 4) return;
    setPhase("done");
    setServers((all) => all.map((x) => x.id === s.id ? { ...x, bedrock: "running", bedrockPort: x.bedrockPort ?? 19133 } : x));
    toast(`Bedrock players can now join on port ${s.bedrockPort ?? 19133} (mockup)`);
  }, [phase, n]);
  const state = phase === "installing" ? "installing" : phase === "done" && demo.bedrockCase !== "failed" ? "running" : base === "off" ? "compatible" : base;

  return (
    <div className="split">
      <div className="stack-16">
        <section className="panel"><div className="panel-h"><h2>Add Bedrock players</h2><BedrockTone st={state} /></div>
          <div className="panel-b stack-12">
            <p><b>Geyser</b> translates between Bedrock (phones, consoles, Windows Bedrock) and your Java server so they can play together.</p>
            <p><b>Floodgate</b> lets Bedrock players join with their Microsoft account, without also owning Java Edition.</p>
            <p className="eyebrow">Compatibility check (before anything is installed)</p>
            <table className="t"><tbody>
              <tr><td>Server software</td><td>{s.software} {s.version}</td><td>{state === "unsupported" ? <Tone tone="bad">No Geyser build</Tone> : <Tone tone="ok">Geyser-Spigot plugin</Tone>}</td></tr>
              <tr><td>Game version</td><td>{s.version}</td><td>{state === "needs-extra" ? <Tone tone="warn">Needs ViaVersion</Tone> : state === "unsupported" ? <Tone tone="bad">Mod build only supports 1.21.4+</Tone> : <Tone tone="ok">Supported by current Geyser</Tone>}</td></tr>
              <tr><td>Floodgate</td><td>—</td><td>{state === "unsupported" ? <Tone tone="idle">n/a</Tone> : <Tone tone="ok">Available</Tone>}</td></tr>
              <tr><td>Bedrock port</td><td className="mono">UDP {s.bedrockPort ?? 19133}</td><td><Tone tone="ok">Free</Tone></td></tr>
            </tbody></table>
            <p className="small faint">Sample result. The real app reads current GeyserMC docs and download data, not a built-in table.</p>

            {state === "unsupported" && <Note tone="bad" title="Bedrock players can’t join this server">
              <div className="stack"><span>{s.software} {s.version} with these mods has no matching Geyser build. Also, Bedrock players can’t install Java mods, so mods your friends need on their own game (like Create) won’t work for them.</span>
                <span>Options: make a separate Paper server for Bedrock friends, or use a <Term tip="Geyser running as its own program in front of the server. Advanced.">standalone Geyser</Term> proxy (advanced, guided steps).</span></div></Note>}
            {state === "needs-extra" && <Note tone="warn" title="Needs one extra plugin">Geyser supports newer game versions than this server. We’ll also install <b>ViaVersion</b> so they can connect. <span className="faint">(sample)</span></Note>}
            {state === "failed" && <Note tone="bad" title="Geyser failed to start"><span className="mono small">[Geyser] Unable to bind to 0.0.0.0:19133 — address already in use</span><br />Another program is using the Bedrock port. Open Fix a problem to choose a new port.</Note>}
            {(state === "compatible" || state === "needs-extra") && <button className="btn primary" style={{ justifySelf: "start" }} onClick={() => setPhase("installing")}>Add Bedrock players{state === "needs-extra" ? " (+ ViaVersion)" : ""}</button>}
            {state === "installing" && <div className="stack">{["Downloading Geyser", "Downloading Floodgate", "Choosing Bedrock port 19133", "Restarting server"].map((t, i) => <div key={t} className="row">{i < n ? <span className="tone-ok">✓</span> : i === n ? <Loader2 size={13} className="spin tone-info" /> : <span className="faint">·</span>}{t}</div>)}</div>}
          </div>
        </section>
        {state === "running" && <section className="panel"><div className="panel-h"><h2>How Bedrock friends join</h2></div>
          <div className="panel-b stack-12">
            <div className="row wrap"><b>Server address</b><Address value={pc.publicIp} masked /><b>Port</b><Address value={String(s.bedrockPort ?? 19133)} /></div>
            <ol style={{ margin: 0, paddingLeft: 18 }} className="stack">
              <li>Open Minecraft (Bedrock) → <b>Play</b> → <b>Servers</b> tab.</li>
              <li>Scroll down and press <b>Add Server</b>.</li>
              <li>Enter the address and port above, then <b>Save domain</b> and join.</li>
            </ol>
            <Note tone="info">Bedrock uses its own port (UDP) and needs its own router rule or tunnel — see Connect. Xbox, PlayStation and Switch can’t add custom servers directly and need an extra workaround app; we link a guide.</Note>
          </div></section>}
      </div>
      <aside className="panel"><div className="panel-h"><h3>States</h3></div><div className="panel-b stack small">
        {(["off", "compatible", "needs-extra", "unsupported", "installing", "running", "failed"] as const).map((x) => <div key={x} className="row" style={{ opacity: x === state ? 1 : .55 }}><BedrockTone st={x} />{x === state && <span className="faint">← now</span>}</div>)}
        {import.meta.env.DEV && <p className="faint">Use "Demo states" to switch cases.</p>}
      </div></aside>
    </div>
  );
}

function BedrockTone({ st }: { st: string }) {
  const m: Record<string, ["ok" | "warn" | "bad" | "info" | "idle", string]> = { off: ["idle", "Off"], compatible: ["ok", "Compatible"], "needs-extra": ["warn", "Needs an extra component"], unsupported: ["bad", "Unsupported"], installing: ["info", "Installing"], running: ["ok", "Running"], failed: ["bad", "Failed"] };
  const [t, l] = m[st] ?? m.off;
  return <Tone tone={t}>{l}</Tone>;
}
