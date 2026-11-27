import { describe, expect, it } from "vitest";
import { defaults, move, normalise, orderServers, setHidden, type SectionDef } from "../layout";

const defs: SectionDef[] = [
  { id: "alerts", label: "Alerts", locked: true },
  { id: "health", label: "Health" },
  { id: "console", label: "Console", defaultSize: "full" },
];

describe("customisable layouts", () => {
  it("drops unknown sections, keeps order, adds new ones at their default place", () => {
    const saved = [{ id: "console", hidden: false, size: "half" }, { id: "gone", hidden: false, size: "full" }, { id: "alerts", hidden: false, size: "full" }];
    expect(normalise(saved, defs).map((s) => s.id)).toEqual(["console", "health", "alerts"]);
    expect(normalise("garbage", defs)).toEqual(defaults(defs));
  });
  it("never hides a locked section (errors and safety warnings stay visible)", () => {
    expect(normalise([{ id: "alerts", hidden: true, size: "full" }], defs)[0].hidden).toBe(false);
    expect(setHidden(defaults(defs), "alerts", true, defs)[0].hidden).toBe(false);
    expect(setHidden(defaults(defs), "health", true, defs)[1].hidden).toBe(true);
  });
  it("moves within bounds", () => {
    expect(move([1, 2, 3], 0, 2)).toEqual([2, 3, 1]);
    expect(move([1, 2, 3], 2, -5)).toEqual([3, 1, 2]);
    expect(move([1, 2, 3], 1, 1)).toEqual([1, 2, 3]);
  });
  it("orders servers: pinned first, then saved order, then new ones", () => {
    const s = ["a", "b", "c", "d"].map((id) => ({ id }));
    expect(orderServers(s, ["c", "a"], ["d"]).map((x) => x.id)).toEqual(["d", "c", "a", "b"]);
  });
});
