import { ExternalLink } from "lucide-react";
import { api, DEMO, errText } from "../api";
import { useApp } from "../state";

const REPO = "https://github.com/makstcraft/CubeDock";
const LINKS: { label: string; href: string }[] = [
  { label: "Licence (MIT)", href: `${REPO}/blob/main/LICENSE` },
  { label: "Third-party licences", href: `${REPO}/blob/main/THIRD-PARTY-NOTICES.md` },
  { label: "Privacy", href: `${REPO}/blob/main/PRIVACY.md` },
  { label: "Disclaimer and terms", href: `${REPO}/blob/main/DISCLAIMER.md` },
  { label: "Source code", href: REPO },
  { label: "Report a problem", href: `${REPO}/issues` },
];

/** Settings → About CubeDock: version, the "not official" disclaimer, a privacy summary and licence links. */
export function AboutPanel({ version, dev }: { version?: string; dev?: boolean }) {
  const { toast } = useApp();
  const open = (href: string) => { if (DEMO) return; api.openProjectLink(href).catch((e) => toast(errText(e), "bad")); };
  return (
    <section className="panel" aria-labelledby="about-h"><div className="panel-h"><h3 id="about-h">About CubeDock</h3></div>
      <div style={{ padding: "12px 14px" }} className="stack">
        <div><b>CubeDock {version ?? ""}</b>{dev && <span className="small muted"> · development build</span>}
          <div className="small muted">Free and open source under the MIT License. Provided as is, with no warranty. Back up worlds you care about.</div></div>
        <p className="small" style={{ fontWeight: 600, letterSpacing: ".01em" }}>NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.</p>
        <div>
          <b className="small">Privacy</b>
          <ul className="small muted" style={{ margin: "4px 0 0", paddingLeft: 20, maxWidth: "70ch" }}>
            <li>No account, no analytics, no tracking. Your worlds, seeds, backups, logs and players’ data stay on this PC.</li>
            <li>CubeDock contacts GitHub to check for updates, and Mojang, Adoptium, server software sites and Modrinth only to download what you ask for.</li>
            <li>Your public IP is looked up at ipify.org only when you click to find it on Connect, and is never saved.</li>
          </ul>
        </div>
        <nav aria-label="CubeDock documents" className="row" style={{ flexWrap: "wrap", gap: "4px 16px" }}>
          {LINKS.map((l) => <a key={l.href} className="small" href={l.href} title={DEMO ? "In the mockup this link does not open" : "Opens in your web browser"}
            onClick={(e) => { e.preventDefault(); open(l.href); }} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            {l.label}<ExternalLink size={12} aria-hidden /><span className="sr-only"> (opens in your web browser)</span></a>)}
        </nav>
      </div>
    </section>
  );
}
