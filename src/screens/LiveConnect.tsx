// How friends join (Phase 4, slice A): This PC, same network, and over the internet with the
// public IPv4. Tunnel and custom domain stay disabled and say why until they are built.
// Nothing here changes the firewall, router or DNS.
import { useEffect, useState } from "react";
import { Eye, EyeOff, Globe, Laptop, Link2, Loader2, RefreshCw, Router, Wifi } from "lucide-react";
import { apiConnect, errText, type ConnectInfo, type PublicIp } from "../api";
import { Address, CopyBtn, Explain, Note, Tone, maskIps } from "../components/ui";
import type { Server } from "../data/types";

type Method = "pc" | "lan" | "direct" | "tunnel" | "domain";
type Pick = "lan" | "direct";

export function inviteText(o: { name: string; addr: string; version: string; software: string; required: string[]; unknown: string[]; loader: boolean }) {
  const mods = o.required.length
    ? `Mods you need: ${o.software} for Minecraft ${o.version}, plus ${o.required.join(", ")}.`
    : o.loader ? `Mods: none needed on your side (the server uses ${o.software}).` : "No mods needed.";
  return [
    `Join my Minecraft server "${o.name}"!`,
    `Address: ${o.addr}`,
    `Version: Minecraft Java ${o.version}`,
    mods,
    o.unknown.length ? `Might also be needed (ask me): ${o.unknown.join(", ")}.` : "",
    "It's only online while my PC is on.",
  ].filter(Boolean).join("\n");
}

export function LiveConnect({ s }: { s: Server }) {
  const [info, setInfo] = useState<ConnectInfo | null>(null);
  const [err, setErr] = useState("");
  const [m, setM] = useState<Method>("pc");
  const [pub, setPub] = useState<PublicIp | null>(null);
  const [pubBusy, setPubBusy] = useState(false);
  const [pubErr, setPubErr] = useState("");
  const [pick, setPick] = useState<Pick>("lan");
  const [forwarded, setForwarded] = useState(false);
  const [revealInvite, setRevealInvite] = useState(false);

  const load = () => { setErr(""); apiConnect.info(s.id).then(setInfo, (e) => setErr(errText(e))); };
  useEffect(load, [s.id, s.status]);
  const findPublic = (refresh: boolean) => {
    setPubBusy(true); setPubErr("");
    apiConnect.publicIp(refresh).then(setPub, (e) => setPubErr(errText(e))).finally(() => setPubBusy(false));
  };

  if (err) return <Note tone="bad" title="Couldn't read this server's connection details"><div className="stack"><span>{err}</span><button className="btn sm" style={{ justifySelf: "start" }} onClick={load}>Try again</button></div></Note>;
  if (!info) return <div className="row" role="status"><Loader2 size={14} className="spin" />Reading connection details…</div>;

  const running = s.status === "running";
  const lanAddr = info.lan.ip ? `${info.lan.ip}:${info.port}` : null;
  const pubAddr = pub ? `${pub.ip}:${info.port}` : null;
  const lanOk = !!lanAddr && !info.bindProblem;
  const stopped = <Tone tone="idle">Server stopped</Tone>;
  const soon = <span className="tag">Not available yet</span>;

  const methods: { id: Method; label: string; sub: string; icon: typeof Laptop; status: JSX.Element; off?: string }[] = [
    { id: "pc", label: "This PC", sub: "You, playing on this computer", icon: Laptop, status: running ? <Tone tone="ok">Working</Tone> : stopped },
    { id: "lan", label: "Same Wi-Fi", sub: "People on your home network", icon: Wifi, status: !lanOk ? <Tone tone="bad">Problem found</Tone> : running ? <Tone tone="info">Ready, not tested</Tone> : stopped },
    { id: "direct", label: "Over the internet (public IP)", sub: "Advanced · needs port forwarding on your router", icon: Router, status: <Tone tone="warn">Needs router setup</Tone> },
    { id: "tunnel", label: "Tunnel (playit.gg)", sub: "Coming in a later update", icon: Link2, status: soon, off: "Tunnels need the playit.gg agent and account linking, which CubeDock doesn't set up yet." },
    { id: "domain", label: "Custom domain", sub: "Coming in a later update", icon: Globe, status: soon, off: "Domain records and DNS checks aren't built yet." },
  ];

  const isPublic = pick === "direct" && !!pubAddr && forwarded;
  const inviteAddr = isPublic ? pubAddr : lanAddr;
  const invite = inviteAddr ? inviteText({ name: s.name, addr: inviteAddr, version: info.version, software: info.software, required: info.modsRequired, unknown: info.modsUnknown, loader: info.modLoader }) : "";

  return (
    <div className="split">
      <div className="stack-16">
        <div><h2>How friends join</h2><Explain><p className="muted">Pick how your friends are connected to you. CubeDock never changes your firewall, router or DNS without asking first.</p></Explain></div>
        <div className="panel" role="radiogroup" aria-label="How friends join">
          <table className="t"><tbody>
            {methods.map((x) => (
              <tr key={x.id} className={`method ${x.off ? "" : "clickable"} ${m === x.id ? "is-on" : ""}`} onClick={() => !x.off && setM(x.id)}>
                <td style={{ width: 34 }}><x.icon size={16} className={m === x.id ? "" : "faint"} aria-hidden /></td>
                <td><button className="btn ghost sm" role="radio" aria-checked={m === x.id} disabled={!!x.off} aria-describedby={x.off ? `why-${x.id}` : undefined} title={x.off}
                  style={{ padding: 0, height: "auto", fontWeight: 600, color: "var(--text)" }} onClick={() => setM(x.id)}>{x.label}</button>
                  <div className="small faint">{x.sub}</div>{x.off && <div id={`why-${x.id}`} className="small muted">{x.off}</div>}</td>
                <td>{x.status}</td>
              </tr>
            ))}
          </tbody></table>
        </div>

        {m === "pc" && <Section title="This PC" explain="Use this when you play Minecraft on the same computer that runs the server.">
          <p>In Minecraft: <b>Multiplayer</b> → <b>Add Server</b>, then use this address:</p>
          <Address value={`localhost:${info.port}`} />
          {!running && <p className="small muted">Start the server first. The address works while it runs.</p>}
        </Section>}

        {m === "lan" && <Section title="Same Wi-Fi or home network" explain="Anyone connected to the same router as this PC can use this. It doesn't work over the internet.">
          {lanAddr ? <Address value={lanAddr} /> : <p className="muted">Not available: {info.lan.note}</p>}
          {lanAddr && info.lan.note && <Note tone="warn">{info.lan.note}</Note>}
          {info.bindProblem && <Note tone="bad" title="Other devices can't join yet">{info.bindProblem}</Note>}
          <Note tone="info" title="If friends can't connect">The first time the server started, Windows may have asked whether to allow Java on networks. If that was cancelled, Windows Firewall blocks other devices. CubeDock can't add a firewall rule yet; that comes in a later update.</Note>
          <p className="small muted">This address can change when your router restarts. CubeDock shows the current one each time you open this page.</p>
        </Section>}

        {m === "direct" && <Section title="Over the internet (public IP)" explain="Friends connect straight to your home internet address. Your router must forward this server's port to this PC.">
          <Note tone="warn" title="This shares your home IP address">Anyone with it can see roughly where you are and could try to attack your connection. Share it only with people you trust. It's hidden on screen; Copy copies the real address.</Note>
          {!pub && <div className="stack">
            <p>To find your public address, CubeDock asks <b>ipify.org</b>, a free service that tells a computer its own internet address. It's kept in memory only, never saved.</p>
            <button className="btn primary sm" style={{ justifySelf: "start" }} disabled={pubBusy} onClick={() => findPublic(false)}>{pubBusy ? <Loader2 size={13} className="spin" /> : <Router size={13} />}Find my public address</button>
          </div>}
          {pubErr && <Note tone="bad" title="Couldn't find your public address">{pubErr}</Note>}
          {pub && pubAddr && <div className="stack-12">
            <div className="stack" style={{ gap: 4 }}><b>Public address</b><Address value={pubAddr} masked /></div>
            <p className="small muted" role="status">Found by {pub.service} at {new Date(pub.checkedAt).toLocaleTimeString()}. <button className="btn ghost sm" disabled={pubBusy} onClick={() => findPublic(true)}><RefreshCw size={12} />Check again</button></p>
            <p className="small muted">Each server on this PC uses the same public IP with its own port. This one uses port <b className="mono">{info.port}</b>.</p>
            <Note tone="info" title="Your home IP can change">Most internet providers change it now and then. When it changes, the address you shared stops working; check here and send the new one.</Note>
            <Note tone="warn" title="Not reachable until your router forwards the port">Set your router to forward <b className="mono">TCP {info.port}</b> to this PC{info.lan.ip ? <> (<span className="mono">{info.lan.ip}</span>)</> : null}. CubeDock can't open router ports or check from outside yet; that comes in a later update. Ask a friend to try joining after you set it up.</Note>
          </div>}
        </Section>}
      </div>

      <aside className="panel" style={{ position: "sticky", top: 0, alignSelf: "start" }}>
        <div className="panel-h"><h3>Invite card</h3></div>
        <div className="panel-b stack-12">
          <label className="field"><span>Address to share</span>
            <select className="input" value={pick} onChange={(e) => setPick(e.target.value as Pick)}>
              <option value="lan">Same Wi-Fi</option>
              <option value="direct" disabled={!pub}>Over the internet{pub ? "" : " (find your public address first)"}</option>
            </select></label>
          {pick === "direct" && pub && <label className="row small"><input type="checkbox" checked={forwarded} onChange={(e) => setForwarded(e.target.checked)} />I've forwarded port {info.port} on my router</label>}
          {pick === "direct" && pub && !forwarded && <p className="small muted">The invite uses the Same Wi-Fi address until you've set up port forwarding.</p>}
          {invite ? <>
            <pre className="code" style={{ maxHeight: 260, whiteSpace: "pre-wrap" }} aria-label="Invite text">{isPublic && !revealInvite && pub ? invite.split(pub.ip).join(maskIps(pub.ip)) : invite}</pre>
            <div className="row wrap"><CopyBtn text={invite} label="Copy invite" small={false} />
              {isPublic && <button className="btn ghost sm" aria-pressed={revealInvite} onClick={() => setRevealInvite(!revealInvite)}>{revealInvite ? <EyeOff size={13} /> : <Eye size={13} />}{revealInvite ? "Hide address" : "Reveal address"}</button>}</div>
          </> : <p className="muted">No address to share yet: {info.bindProblem ?? info.lan.note}</p>}
          <p className="small faint">Bedrock players (phones, consoles) can't join yet.</p>
        </div>
      </aside>
    </div>
  );
}

function Section({ title, explain, children }: { title: string; explain: string; children: React.ReactNode }) {
  return <section className="panel"><div className="panel-h"><h3>{title}</h3></div><div className="panel-b stack-12"><Explain><p className="muted">{explain}</p></Explain>{children}</div></section>;
}
