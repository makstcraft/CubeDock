import { describe, expect, it } from "vitest";
import { parseSeed } from "../seed";

describe("world seed from the server", () => {
  it("reads the newest Seed: [...] answer", () => {
    expect(parseSeed([{ msg: "Seed: [123]" }, { msg: "Done (2.1s)!" }, { msg: "Seed: [-4172144997902289642]" }])).toBe("-4172144997902289642");
  });
  it("reads Paper's coloured answer (ANSI codes around the number)", () => {
    expect(parseSeed([{ msg: "System chat: Seed: [\u001b[38;5;10m12345\u001b[0m]" }])).toBe("12345");
  });
  it("never guesses", () => {
    expect(parseSeed([{ msg: "level-seed=42" }, { msg: "Unknown command seed" }])).toBeNull();
    expect(parseSeed([])).toBeNull();
  });
});
