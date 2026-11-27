import { describe, expect, it } from "vitest";
import { groupCommands } from "../components/RolesPanel";
import { warningsFor } from "../components/AllServers";
import type { Server } from "../data/types";

describe("roles command groups", () => {
  const cat = [
    { name: "kick", node: "k", desc: "", dangerous: false }, { name: "op", node: "o", desc: "", dangerous: true },
    { name: "teleport", node: "t", desc: "", dangerous: false }, { name: "fancy", node: "f", desc: "", dangerous: false },
  ];
  it("groups by purpose and always lists commands that get around limits apart", () => {
    const g = groupCommands(cat);
    expect(g.map(([n]) => n)).toEqual(["Moderation", "Moving and watching", "Other", "Can get around limits"]);
    expect(g[g.length - 1][1].map((c) => c.name)).toEqual(["op"]);
    expect(g.flatMap(([, l]) => l)).toHaveLength(cat.length);
  });
});

describe("all-servers warnings", () => {
  const s = (x: Partial<Server>) => ({ id: "a", name: "A", status: "running", ramGb: 4, ramMb: 4096, playersOnline: 0, ...x }) as Server;
  it("uses only real readings and links each warning to a tab", () => {
    expect(warningsFor(s({}), undefined)).toEqual([]);
    expect(warningsFor(s({ status: "crashed" }), undefined)[0]).toEqual({ text: "Crashed", tab: "overview" });
    expect(warningsFor(s({}), { m: null, t: { supported: true, tps: 12.3, mspt: 80, history: [] } })[0].text).toBe("Lagging (TPS 12.3)");
    expect(warningsFor(s({}), { m: { ramMb: 4000, cpuPct: 1, cpuThreads: 8, diskBytes: 1, diskFreeBytes: 1e9 }, t: null }).map((w) => w.text)).toEqual(["Disk almost full"]);
  });
});

import { resultText } from "../components/AllServers";
describe("Start all / Stop all result line follows the real state", () => {
  const r = { id: "a", name: "A", ok: true, text: "" };
  it("updates when the server has really stopped or started", () => {
    expect(resultText(r, false, "stopping")).toBe("saving and stopping");
    expect(resultText(r, false, "stopped")).toBe("stopped");
    expect(resultText(r, true, "running")).toBe("running");
    expect(resultText(r, true, "crashed")).toMatch(/crashed/);
    expect(resultText({ ...r, ok: false, text: "Port in use" }, true, "stopped")).toBe("Port in use");
  });
});
