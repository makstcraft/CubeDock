// Regression test (Phase 3D, found in the real app): a save made a backup of the whole server
// first, which took ~55 s for a 200 MB world in the dev build, while the screen showed only
// "Saving…". The status line must show real backup progress and the elapsed time.
import { describe, expect, it } from "vitest";
import { saveLine } from "../components/SaveProgress";

describe("save status line", () => {
  it("shows plain Saving… before any progress, then elapsed time", () => {
    expect(saveLine(null, 0)).toBe("Saving…");
    expect(saveLine(null, 12)).toBe("Saving… (12 s)");
  });
  it("shows the real bytes of the backup", () => {
    const l = saveLine({ id: "a", step: "Copying files", done: 45e6, total: 210e6, finished: false }, 20);
    expect(l).toContain("45 MB of 210 MB (21%)");
    expect(l).toContain("(20 s)");
  });
  it("explains the world save step of a running server", () => {
    expect(saveLine({ id: "a", step: "Saving the world", done: 0, total: 0, finished: false }, 1)).toMatch(/saving the world/);
  });
});
