import { describe, expect, it } from "vitest";
import { ago, enderGrid, itemLabel, marksIn, parseCoords, playerMarks, sortInventory, toScreen, toWorld, visibleRegions, zoomAt, type View } from "../mapView";

describe("inventory view", () => {
  const it_ = (slot: string, id: string, count = 1) => ({ slot, id, count, hasExtraData: false });
  it("names items plainly", () => {
    expect(itemLabel("minecraft:diamond_sword")).toBe("Diamond sword");
    expect(itemLabel("create:brass_ingot")).toBe("Brass ingot (create)");
  });
  it("places old numbered slots and new equipment, keeps anything unexpected", () => {
    const old = sortInventory([it_("0", "minecraft:torch", 16), it_("103", "minecraft:iron_helmet"), it_("-106", "minecraft:shield"), it_("20", "minecraft:dirt"), it_("150", "mod:odd")], []);
    expect(old.gear.map((g) => g.item?.id ?? null)).toEqual(["minecraft:iron_helmet", null, null, null, "minecraft:shield"]);
    expect(old.hotbar[0]?.count).toBe(16);
    expect(old.main[11]?.id).toBe("minecraft:dirt");
    expect(old.other.map((o) => o.id)).toEqual(["mod:odd"]);
    const neu = sortInventory([], [it_("feet", "minecraft:gold_boots"), it_("body", "minecraft:wolf_armor")]);
    expect(neu.gear[3].item?.id).toBe("minecraft:gold_boots");
    expect(neu.other.map((o) => o.slot)).toEqual(["body"]);
    expect(enderGrid([it_("26", "minecraft:diamond")])[26]?.id).toBe("minecraft:diamond");
  });
});

describe("players on the map", () => {
  const now = 1_000_000;
  const m = playerMarks(
    [{ name: "Zed", pos: [1.7, 64, -2.2], dim: "minecraft:overworld", atMs: now - 2000 },
     { name: "Amy", pos: null, dim: null, atMs: 0 },
     { name: "Old", pos: [5, 5, 5], dim: "minecraft:overworld", atMs: now - 60_000 }],
    [{ uuid: "11111111-aaaa", name: null, pos: [10, 70, 10], dim: "minecraft:the_nether", lastSeen: 50, lastSeenSource: "file" }],
    now);
  it("orders online first, keeps unknown positions unknown, flags stale", () => {
    expect(m.map((x) => x.name)).toEqual(["Amy", "Old", "Zed", "Unknown player (11111111)"]);
    expect(m[0].x).toBeNull();
    expect(m.find((x) => x.name === "Zed")).toMatchObject({ x: 1, z: -3, stale: false, online: true });
    expect(m.find((x) => x.name === "Old")!.stale).toBe(true);
    expect(m[0].stale).toBe(true);
  });
  it("draws only players in the shown dimension with a known position", () => {
    expect(marksIn(m, "overworld").map((x) => x.name)).toEqual(["Old", "Zed"]);
    expect(marksIn(m, "nether").map((x) => x.lastSeenSource)).toEqual(["file"]);
  });
  it("says how long ago", () => {
    expect(ago(5000)).toBe("5 s ago");
    expect(ago(3 * 3600_000)).toBe("3 h ago");
    expect(ago(5 * 86400_000)).toBe("5 days ago");
  });
});

describe("map view", () => {
  const v: View = { cx: 0, cz: 0, zoom: 3 }; // 1 px per block
  it("converts screen and world both ways", () => {
    expect(toWorld(v, 800, 600, 400, 300)).toEqual({ x: 0, z: 0 });
    expect(toWorld(v, 800, 600, 0, 0)).toEqual({ x: -400, z: -300 });
    expect(toScreen(v, 800, 600, 100, -50)).toEqual({ sx: 500, sy: 250 });
  });
  it("zooms around the pointer and stops at the limits", () => {
    const z = zoomAt(v, 800, 600, 1, 600, 300); // block x=200 under pointer
    expect(z.zoom).toBe(4);
    expect(toWorld(z, 800, 600, 600, 300).x).toBe(200);
    expect(zoomAt({ ...v, zoom: 6 }, 800, 600, 1)).toEqual({ ...v, zoom: 6 });
  });
  it("lists overlapping regions, centre first", () => {
    const r = visibleRegions({ cx: 0, cz: 0, zoom: 3 }, 800, 600);
    expect(r).toHaveLength(4);
    expect(r).toContainEqual([-1, -1]);
    expect(r).toContainEqual([0, 0]);
  });
  it("reads typed coordinates leniently, rejects nonsense", () => {
    expect(parseCoords("100, -200")).toEqual({ x: 100, z: -200 });
    expect(parseCoords("x 12.7 z -3.2")).toEqual({ x: 12, z: -4 });
    expect(parseCoords("10 64 -20")).toEqual({ x: 10, z: -20 });
    expect(parseCoords("hello")).toBeNull();
    expect(parseCoords("1 2 3 4")).toBeNull();
    expect(parseCoords("99999999 0")).toBeNull();
  });
});
