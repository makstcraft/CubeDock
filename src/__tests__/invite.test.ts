import { describe, expect, it } from "vitest";
import { inviteText } from "../screens/LiveConnect";
import { maskIps } from "../components/ui";

const base = { name: "Survival", addr: "192.168.1.20:25566", version: "1.21.1", software: "Paper", required: [], unknown: [], loader: false };

describe("maskIps", () => {
  it("hides every IPv4 but keeps the port", () => {
    expect(maskIps("203.0.113.42:25566")).toBe("•••.•••.•••.•••:25566");
    expect(maskIps("a 1.2.3.4 b 10.0.0.1")).not.toMatch(/\d\.\d/);
    expect(maskIps("localhost:25565")).toBe("localhost:25565");
  });
});

describe("invite text", () => {
  it("has the address, version and no mods for plugin servers", () => {
    const t = inviteText(base);
    expect(t).toContain("Address: 192.168.1.20:25566");
    expect(t).toContain("Minecraft Java 1.21.1");
    expect(t).toContain("No mods needed.");
    expect(t).not.toContain("Might also");
  });
  it("lists client-required mods with the loader", () => {
    const t = inviteText({ ...base, software: "Fabric", loader: true, required: ["Create"], unknown: ["SomeLocal"] });
    expect(t).toContain("Mods you need: Fabric for Minecraft 1.21.1, plus Create.");
    expect(t).toContain("Might also be needed (ask me): SomeLocal.");
  });
  it("says no client mods when the loader's mods are server-only", () => {
    expect(inviteText({ ...base, software: "Fabric", loader: true })).toContain("none needed on your side");
  });
});
