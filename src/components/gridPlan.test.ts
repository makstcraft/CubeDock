import { describe, expect, it } from "vitest";
import { SAFETY_MARGIN, regionPlan, regionStates } from "./gridPlan";

describe("pre-generation grid", () => {
  it("covers every chunk of the square exactly once, centre region first", () => {
    for (const [cx, cz, r] of [[0, 0, 16], [0, 0, 800], [-1000, 2500, 3000], [17, -9, 100]]) {
      const p = regionPlan(cx, cz, r);
      expect(p.regions.reduce((a, g) => a + g.total, 0)).toBe(p.total);
      expect(new Set(p.regions.map((g) => `${g.rx},${g.rz}`)).size).toBe(p.regions.length);
      expect([p.regions[0].rx, p.regions[0].rz]).toEqual([(Math.trunc(cx) >> 4) >> 5, (Math.trunc(cz) >> 4) >> 5]);
    }
  });
  it("matches Chunky's ring order around the centre region", () => {
    const p = regionPlan(0, 0, 1000); // 63 chunks either side: regions -2..1
    expect(p.regions.slice(0, 9).map((g) => [g.rx, g.rz])).toEqual([[0, 0], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1]]);
  });
  it("never marks a region done before the processed count passes it plus the margin", () => {
    const p = regionPlan(0, 0, 800);
    const first = p.regions[0];
    expect(regionStates(p, first.total, false).get("0,0")).toBe("partly");
    expect(regionStates(p, first.total + SAFETY_MARGIN - 1, false).get("0,0")).toBe("partly");
    expect(regionStates(p, first.total + SAFETY_MARGIN, false).get("0,0")).toBe("done");
    expect(regionStates(p, 0, false).get("0,0")).toBe("todo");
    expect([...regionStates(p, 0, true).values()].every((s) => s === "done")).toBe(true);
  });
});
