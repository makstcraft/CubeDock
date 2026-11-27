import { describe, expect, it } from "vitest";
import { fromLegacy, fromMini, parse, toLegacy, toMini, legacyProblems } from "../motd";

describe("MOTD editor", () => {
  it("parses markdown-style bold and italic", () => {
    expect(parse("Hi **big** *slanted*")).toEqual([{ text: "Hi " }, { text: "big", b: true }, { text: " " }, { text: "slanted", i: true }]);
  });
  it("makes MiniMessage and escapes typed tags", () => {
    expect(toMini(parse("{gold|**Welcome**} <red>"))).toBe("<color:gold><bold>Welcome</bold></color> \\<red>");
    expect(toMini(parse("{#ff0000>#0000ff|Rainbow}"))).toBe("<gradient:#FF0000:#0000FF>Rainbow</gradient>");
  });
  it("makes legacy codes and refuses gradients and hex", () => {
    expect(toLegacy(parse("{green|__Hello__} there"))).toBe("§a§nHello§r there");
    expect(legacyProblems(parse("{#123456|x}")).length).toBe(1);
    expect(() => toLegacy(parse("{red>blue|x}"))).toThrow();
  });
  it("imports legacy MOTDs and reports losses", () => {
    const r = fromLegacy("§6§lGold bold§r plain\n§kmagic");
    expect(r.lines[0]).toBe("{gold|**Gold bold**} plain");
    expect(r.lost).toContain("scrambled (§k) text");
    expect(toLegacy(parse(r.lines[0]))).toBe("§6§lGold bold§r plain");
  });
  it("imports MiniMessage and reports unknown tags", () => {
    const r = fromMini("<gradient:blue:red>Grad</gradient> <bold>B</bold> <rainbow>x");
    expect(r.text).toBe("{blue>red|Grad} **B** x");
    expect(r.lost).toContain("<rainbow>");
    expect(fromMini("a \\<b> c").text).toBe("a <b> c");
  });
  it("keeps marker characters in text as text", () => {
    const r = fromLegacy("2*3 {x}");
    expect(parse(r.lines[0]).map((s) => s.text).join("")).toBe("2∗3 ｛x｝");
  });
});
