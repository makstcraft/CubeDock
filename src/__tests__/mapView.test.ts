import { describe, expect, it } from "vitest";
import { parseCoords, toScreen, toWorld, visibleRegions, zoomAt, type View } from "../mapView";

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
