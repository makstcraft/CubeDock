import { describe, expect, it } from "vitest";
import { fmtBytes, reserves, uptime } from "../api";

describe("memory reserves", () => {
  it("uses the design's 6 + 4 GB on 16 GB or more", () => expect(reserves(32)).toEqual({ windowsGb: 6, gameGb: 4 }));
  it("scales down on small PCs", () => {
    const r = reserves(8);
    expect(r.windowsGb + r.gameGb).toBeLessThan(8);
    expect(r.windowsGb).toBeGreaterThanOrEqual(2);
  });
});

describe("formatting", () => {
  it("bytes", () => {
    expect(fmtBytes(51_437_498)).toBe("51 MB");
    expect(fmtBytes(1_200_000_000)).toBe("1.2 GB");
  });
  it("uptime", () => {
    const now = 1_000_000_000_000;
    expect(uptime(null, now)).toBeUndefined();
    expect(uptime(now / 1000 - 5 * 60, now)).toBe("5 min");
    expect(uptime(now / 1000 - 134 * 60, now)).toBe("2 h 14 min");
  });
});
