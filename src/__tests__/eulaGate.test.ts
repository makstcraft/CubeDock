import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { cmd: string; args: unknown }[] = [];
let eulaOk = false;
let javaOk = true;
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: vi.fn(async (cmd: string, args: unknown) => {
    calls.push({ cmd, args });
    if (cmd === "start_server" && !eulaOk) throw { kind: "eula_needed", message: "needs EULA" };
    if (cmd === "start_server" && !javaOk) throw { kind: "java_missing", message: "Java 25 is missing" };
    if (cmd === "java_repair") { javaOk = true; return "job"; }
    if (cmd === "start_server") return undefined;
    if (cmd === "eula_accept") { eulaOk = true; return undefined; }
    throw { kind: "invalid", message: "other" };
  }),
}));

const { api, apiEula, apiJava, errText, setEulaGate, setJavaGate, Silent } = await import("../api");

beforeEach(() => { calls.length = 0; eulaOk = false; javaOk = true; setEulaGate(null); setJavaGate(null); });

describe("start offers to download missing Java", () => {
  it("cancel downloads nothing and starts nothing", async () => {
    eulaOk = true; javaOk = false;
    setJavaGate(async () => false);
    const e = await api.start("s1").catch((x) => x);
    expect(e).toBeInstanceOf(Silent);
    expect(calls.map((c) => c.cmd)).toEqual(["start_server"]);
  });
  it("after the download it starts", async () => {
    eulaOk = true; javaOk = false;
    let msg = "";
    setJavaGate(async (id, m) => { msg = m; await apiJava.repair(id); return true; });
    await api.start("s1");
    expect(msg).toBe("Java 25 is missing");
    expect(calls.map((c) => c.cmd)).toEqual(["start_server", "java_repair", "start_server"]);
  });
  it("EULA first, then Java, each asked once", async () => {
    javaOk = false;
    setEulaGate(async (id) => { await apiEula.accept(id, true); return true; });
    setJavaGate(async (id) => { await apiJava.repair(id); return true; });
    await api.start("s1");
    expect(calls.map((c) => c.cmd)).toEqual(["start_server", "eula_accept", "start_server", "java_repair", "start_server"]);
  });
  it("still failing after a repair is shown, not asked again", async () => {
    eulaOk = true; javaOk = false;
    const gate = vi.fn(async () => true); // claims success without repairing
    setJavaGate(gate);
    const e = await api.start("s1").catch((x) => x);
    expect(errText(e)).toBe("Java 25 is missing");
    expect(gate).toHaveBeenCalledTimes(1);
  });
});

describe("start asks for the EULA", () => {
  it("cancel starts nothing and accepts nothing", async () => {
    setEulaGate(async () => false);
    const e = await api.start("s1").catch((x) => x);
    expect(e).toBeInstanceOf(Silent);
    expect(errText(e)).toBe("");
    expect(calls.map((c) => c.cmd)).toEqual(["start_server"]);
  });

  it("starts only after the dialog's own accept", async () => {
    setEulaGate(async (id) => { await apiEula.accept(id, true); return true; });
    await api.start("s1");
    expect(calls.map((c) => c.cmd)).toEqual(["start_server", "eula_accept", "start_server"]);
    expect(calls[1].args).toEqual({ id: "s1", agreed: true });
  });

  it("no dialog mounted: the error is shown, not swallowed", async () => {
    const e = await api.start("s1").catch((x) => x);
    expect(errText(e)).toBe("needs EULA");
  });

  it("an accepted server starts without asking", async () => {
    eulaOk = true;
    const gate = vi.fn(async () => true);
    setEulaGate(gate);
    await api.start("s1");
    expect(gate).not.toHaveBeenCalled();
  });
});
