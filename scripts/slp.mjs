// Server List Ping: asks a Minecraft Java server what its entry in the multiplayer server list
// shows (the same handshake + status request the game client sends). Read-only, localhost only.
// Usage: node scripts/slp.mjs [port=25565]
import net from "node:net";

const port = Number(process.argv[2] ?? 25565);
const host = "127.0.0.1";
const varint = (n) => { const b = []; do { let x = n & 0x7f; n >>>= 7; if (n) x |= 0x80; b.push(x); } while (n); return Buffer.from(b); };
const pkt = (id, ...parts) => { const body = Buffer.concat([varint(id), ...parts]); return Buffer.concat([varint(body.length), body]); };
const str = (s) => { const b = Buffer.from(s, "utf8"); return Buffer.concat([varint(b.length), b]); };
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };

const sock = net.connect(port, host, () => {
  sock.write(pkt(0x00, varint(767), str(host), u16(port), varint(1)));
  sock.write(pkt(0x00));
});
let buf = Buffer.alloc(0);
const readVar = (b, o) => { let n = 0, s = 0, x; do { if (o >= b.length) return null; x = b[o++]; n |= (x & 0x7f) << s; s += 7; } while (x & 0x80); return [n, o]; };
sock.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  const a = readVar(buf, 0); if (!a) return;
  const [len, o1] = a; if (buf.length < o1 + len) return;
  const [, o2] = readVar(buf, o1); const [slen, o3] = readVar(buf, o2);
  const json = JSON.parse(buf.subarray(o3, o3 + slen).toString("utf8"));
  console.log(JSON.stringify({ version: json.version, players: json.players, description: json.description }, null, 1));
  sock.end();
});
sock.on("error", (e) => { console.error("ERR", e.message); process.exitCode = 1; });
const tm = setTimeout(() => { console.error("ERR timeout"); process.exit(1); }, 8000);
sock.on("close", () => clearTimeout(tm));
