import { describe, expect, it } from "vitest";
import { runs, silences, summarise } from "./PregenGraph";

const s = (t: number, rate: number | null = 5) => ({ t, pct: t / 10, chunks: t, rate });

describe("pre-generation graph runs", () => {
  it("keeps steady reports in one line", () => {
    expect(runs([s(0), s(2), s(4), s(6)], [], "rate")).toHaveLength(1);
  });
  it("breaks at long silences and at pauses, never bridging them", () => {
    const r = runs([s(0), s(2), s(4), s(200), s(202)], [], "rate");
    expect(r.map((x) => x.length)).toEqual([3, 2]);
    const p = runs([s(0), s(2), s(4), s(6)], [{ t: 3, kind: "paused" }], "pct");
    expect(p.map((x) => x.length)).toEqual([2, 2]);
  });
  it("leaves out reports without a speed instead of inventing one", () => {
    const r = runs([s(0), s(2, null), s(4)], [], "rate");
    expect(r.flat().map((x) => x.t)).toEqual([0, 4]);
    expect(r).toHaveLength(2);
  });
});

describe("pre-generation graph gaps and summary (Phase 3D)", () => {
  it("shades only real silences, including one that runs up to now", () => {
    expect(silences([s(0), s(2), s(4), s(200), s(202)], null)).toEqual([[4, 200]]);
    expect(silences([s(0), s(2), s(4)], 300)).toEqual([[4, 300]]);
    expect(silences([s(0), s(2), s(4)], 6)).toEqual([]);
  });
  it("summarises in words, saying when reports have stopped", () => {
    const t = summarise([s(0), s(2), s(4)], [], 300, true);
    expect(t).toContain("3 progress reports");
    expect(t).toContain("No report for");
    expect(summarise([], [], 0, false)).toBe("No progress reports yet.");
  });
});
