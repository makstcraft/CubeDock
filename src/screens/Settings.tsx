import { useEffect, useState } from "react";
import { StoragePanel } from "../components/StoragePanel";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, DEMO, errText, type AppInfo, type RuntimeDto } from "../api";
import { usePc } from "../App";
import { useApp } from "../state";
import { pc } from "../data/servers";
import { LaterTag, Seg, Toggle } from "../components/ui";
import { AppUpdatePanel } from "../components/AppUpdate";

export function Settings() {
  const { theme, setTheme, gameReserve, setGameReserve, toast, motion: motionSaved, setMotion: saveMotion, settings, saveSettings, confirm } = useApp();
  const P = usePc();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [rts, setRts] = useState<RuntimeDto[] | null>(null);
  const loadRts = () => api.runtimes().then(setRts).catch((e) => toast(errText(e), "bad"));
  useEffect(() => { if (DEMO) return; api.appInfo().then(setInfo).catch(() => {}); loadRts(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.serversDir]);
  const [startup, setStartup] = useState(false);
  const [checker, setChecker] = useState(false);
  const [updates, setUpdates] = useState(true);
  const [motionDemo, setMotionDemo] = useState<"system" | "reduce">("system");
  const motion = DEMO ? motionDemo : motionSaved;
  const setMotion = (v: "system" | "reduce") => { if (DEMO) { setMotionDemo(v); document.documentElement.dataset.motion = v; } else saveMotion(v); };
  const Row = ({ title, help, children }: { title: string; help: string; children: React.ReactNode }) => (
    <div className="spread" style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}><div><b>{title}</b><div className="small muted">{help}</div></div><div style={{ flex: "none" }}>{children}</div></div>
  );
  return (
    <div className="scroll"><div className="page stack-16" style={{ maxWidth: 820 }}>
      <h1>Settings</h1>
      <section className="panel"><div className="panel-h"><h3>Appearance</h3></div>
        <Row title="Theme" help="Dark is easier on the eyes in a dim room."><Seg label="Theme" value={theme} onChange={setTheme} options={[{ v: "dark", l: "Dark" }, { v: "light", l: "Light" }]} /></Row>
        <Row title="Motion" help="Follows Windows' 'Show animations' setting by default."><Seg label="Motion" value={motion} onChange={setMotion} options={[{ v: "system", l: "Follow Windows" }, { v: "reduce", l: "Reduce" }]} /></Row>
      </section>
      {!DEMO && settings && <section className="panel"><div className="panel-h"><h3>Help</h3></div>
        <Row title="Noob mode" help="Shows short tips around the app that explain what things do. Close any tip you don’t need."><Toggle on={settings.noobMode} onChange={(b) => saveSettings({ noobMode: b }).catch((e) => toast(errText(e), "bad"))} label="Noob mode" /></Row>
        <Row title="Closing the window while servers run" help="Keep running in the tray keeps servers up with the window closed. Quit always stops servers safely first."><select className="input" style={{ width: 220 }} aria-label="When closing the window" value={settings.closeAction} onChange={(e) => saveSettings({ closeAction: e.target.value as "ask" | "tray" | "quit" }).catch((er) => toast(errText(er), "bad"))}><option value="ask">Ask every time</option><option value="tray">Keep running in the tray</option><option value="quit">Stop servers safely and quit</option></select></Row>
        <Row title="Show closed tips again" help={settings.dismissedTips.length ? `${settings.dismissedTips.length} tip${settings.dismissedTips.length === 1 ? "" : "s"} closed.` : "No tips closed."}><button className="btn sm" disabled={!settings.dismissedTips.length} onClick={() => saveSettings({ dismissedTips: [] }).then(() => toast("Tips will show again")).catch((e) => toast(errText(e), "bad"))}>Reset tips</button></Row>
      </section>}
      {!DEMO && <StoragePanel />}
      <section className="panel"><div className="panel-h"><h3>This PC</h3></div>
        <Row title="Keep memory for playing Minecraft here" help={`Reserves ${DEMO ? pc.gameReserveGb : P.gameGb} GB so your own game stays smooth while hosting.`}><Toggle on={gameReserve} onChange={setGameReserve} label="Reserve game memory" /></Row>
        {DEMO && <Row title="Start CubeDock when Windows starts" help="Servers still only start if you set them to."><Toggle on={startup} onChange={setStartup} label="Start with Windows" /></Row>}
        {DEMO ? <Row title="Server folder" help="C:\Users\you\ServerInstance"><button className="btn sm" onClick={() => toast("Folder picker would open here (mockup)", "info")}>Change…</button></Row>
          : <Row title="Server folder" help={`${info?.serversDir ?? "…"} · New servers go here. Existing servers stay where they are.`}><button className="btn sm" onClick={async () => {
              try { const d = await openDialog({ directory: true, multiple: false, title: "Choose a folder for new servers" }); if (typeof d === "string") { await saveSettings({ serversDir: d }); toast("New servers will be created in that folder"); } }
              catch (e) { toast(errText(e), "bad"); } }}>Change…</button></Row>}
      </section>
      <section className="panel"><div className="panel-h"><h3>Network</h3></div>
        {DEMO ? <>
        <Row title="Outside connection checker" help="Uses an external service to test if your server is reachable from the internet. Sends only your public IP and port."><Toggle on={checker} onChange={setChecker} label="Outside checker" /></Row>
        <Row title="playit.gg account" help="Not linked."><button className="btn sm">Link playit.gg account</button></Row>
        <Row title="Remove rules this app created" help="Firewall rules and UPnP mappings for all servers."><button className="btn danger sm" onClick={() => toast("No firewall or router rules to remove (mockup)", "info")}>Review rules…</button></Row>
        </> : <>
        <Row title="Outside connection checker" help="Uses an external service to test if your server is reachable from the internet. Not set up yet."><span className="row"><LaterTag /><Toggle on={false} disabled onChange={() => {}} label="Outside checker (not available yet)" /></span></Row>
        <Row title="playit.gg account" help="Not linked."><button className="btn sm" disabled>Link playit.gg account <LaterTag /></button></Row>
        <Row title="Remove rules this app created" help="This version creates no firewall or router rules."><button className="btn danger sm" disabled>Review rules… <LaterTag /></button></Row>
        </>}
      </section>
      <section className="panel"><div className="panel-h"><h3>Updates & Java</h3></div>
        {DEMO ? <Row title="Check for app and server updates" help="Never installs without asking."><Toggle on={updates} onChange={setUpdates} label="Check updates" /></Row>
          : <>{info && <AppUpdatePanel version={info.version} dev={info.dev} />}
            <Row title="Check for server updates" help="Never installs without asking. Automatic checks for server software arrive in a later version; each server's Update button works now."><span className="row"><LaterTag /><Toggle on={false} disabled onChange={() => {}} label="Check server updates (not available yet)" /></span></Row></>}
        {DEMO ? <Row title="Java runtimes" help="Java 21 (2 servers), Java 17 (1 server). Installed and chosen automatically."><button className="btn sm">Manage Java versions</button></Row>
          : <div style={{ padding: "12px 14px" }} className="stack">
              <div><b>Java runtimes</b><div className="small muted">Eclipse Temurin, downloaded and chosen automatically. Private to this app; your system Java is never changed.</div></div>
              {rts === null ? <div className="skeleton" style={{ height: 30 }} /> : rts.length === 0 ? <p className="small faint">None yet. Java is downloaded when you create a server.</p> :
                <table className="t"><tbody>{rts.map((r) => <tr key={r.id}><td><b>Java {r.major}</b> <span className="faint small mono">{r.release}</span></td><td className="small muted">{r.usedBy.length ? `Used by ${r.usedBy.join(", ")}` : "Not used"}</td>
                  <td style={{ textAlign: "right" }}>{r.usedBy.length > 0 && <span className="small muted" style={{ marginRight: 8 }}>In use, can’t remove</span>}<button className="btn ghost sm" disabled={r.usedBy.length > 0} aria-label={`Remove Java ${r.major}${r.usedBy.length ? " (in use by a server)" : ""}`} onClick={() => confirm({ title: `Remove Java ${r.major}?`, action: "Remove", danger: true, body: <p>It’s deleted from this app’s folder. It will be downloaded again if a new server needs it.</p>, onConfirm: () => api.removeRuntime(r.id).then(loadRts).catch((e) => toast(errText(e), "bad")) })}>Remove</button></td></tr>)}</tbody></table>}
            </div>}
      </section>
      <p className="small faint">{DEMO ? "CubeDock · mockup build · sample data only. Nothing here downloads or runs real servers." : `CubeDock ${info?.version ?? ""}${info?.dev ? " · development build (test data folder)" : ""}`}</p>
    </div></div>
  );
}
