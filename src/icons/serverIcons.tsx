// Original server icon library: 8x8 pixel glyphs drawn for this app.
// No Mojang textures or artwork. Each char maps to a palette slot; "." is transparent.
import type { CSSProperties } from "react";
import { moreIcons, type IconCat } from "./moreIcons";

interface IconDef { id: string; label: string; tags: string; pal: Record<string, string>; rows: string[]; cat?: IconCat }

const I = (id: string, label: string, tags: string, pal: Record<string, string>, rows: string[]): IconDef => ({ id, label, tags, pal, rows });

const baseIcons: IconDef[] = [
  I("oak", "Tree", "nature survival forest", { a: "#4f9a4a", b: "#2f6b33", c: "#7a5230" }, ["..aaaa..", ".aabaaa.", "aaaaabaa", "abaaaaaa", ".aaabaa.", "...cc...", "...cc...", "..cccc.."]),
  I("brick", "Bricks", "creative build", { a: "#b8573e", b: "#7e3626", c: "#d9c4a8" }, ["aaacaaac", "bbbcbbbc", "cccccccc", "acaaacaa", "bcbbbcbb", "cccccccc", "aaacaaac", "bbbcbbbc"]),
  I("gear", "Gear", "modded tech machine", { a: "#9aa3ad", b: "#5d656e" }, ["...aa...", ".a.aa.a.", "..aaaa..", "aaabbaaa", "aaabbaaa", "..aaaa..", ".a.aa.a.", "...aa..."]),
  I("sword", "Sword", "minigames pvp arena", { a: "#cfd6dd", b: "#8a6a3a", c: "#6d7680" }, [".......a", "......aa", ".....aa.", "....aa..", "c..aa...", ".caa....", "..bc....", ".b..c..."]),
  I("stone", "Stone", "blank default", { a: "#8b9097", b: "#6b7077", c: "#a5aab0" }, ["aaaaaaaa", "abaacaaa", "aaaaaaba", "acaabaaa", "aaaaaaca", "abaaaaaa", "aaacaaba", "aaaaaaaa"]),
  I("pick", "Pickaxe", "mining survival", { a: "#9fd3d0", b: "#7a5230" }, [".aaaaaa.", "a..bb..a", "...bb...", "...bb...", "...bb...", "...bb...", "...bb...", "...bb..."]),
  I("crystal", "Crystal", "gem rare", { a: "#6fc7d6", b: "#3b8ea0", c: "#c9f1f6" }, ["...aa...", "..acaa..", ".aacaab.", "aacaaabb", "aaaaabbb", ".aaabbb.", "..abbb..", "...bb..."]),
  I("flame", "Flame", "nether fire hot", { a: "#e8695c", b: "#e0b14a", c: "#f6e3a1" }, ["...a....", "..aa.a..", "..aaaa..", ".aabaaa.", ".abbbaa.", "aabccbaa", "aabccbba", ".aabbaa."]),
  I("wave", "Wave", "ocean water island", { a: "#4c8fc4", b: "#2c5e8a", c: "#d8ecf7" }, ["........", "..cc....", ".caac...", "caaaacc.", "aaaaaaac", "abaaabaa", "bbabbbab", "bbbbbbbb"]),
  I("peak", "Mountain", "hills adventure", { a: "#8b9097", b: "#5d656e", c: "#eeeeee" }, ["........", "...c....", "..cac...", "..aaa.c.", ".aaaaaca", ".abaaaaa", "aabbaaba", "bbbbbbbb"]),
  I("moon", "Moon", "night calm", { a: "#e7e0c4", b: "#b8b090" }, ["..aaaa..", ".aaa....", "aaa.....", "aab.....", "aab.....", "aaa.....", ".aaa....", "..aaaa.."]),
  I("sun", "Sun", "day bright", { a: "#e0b14a", b: "#f6e3a1" }, ["a..a..a.", ".a.a.a..", "..aaa...", "aaabaaa.", "..aaa...", ".a.a.a..", "a..a..a.", "........"]),
  I("heart", "Heart", "friends family", { a: "#e8695c", b: "#b3261e", c: "#f6b1a8" }, [".aa..aa.", "acaaaaaa", "aaaaaaab", "aaaaaaab", ".aaaaab.", "..aaab..", "...ab...", "........"]),
  I("castle", "Castle", "roleplay kingdom", { a: "#a5aab0", b: "#6b7077", c: "#3d434a" }, ["a.a..a.a", "aaa..aaa", "aaaaaaaa", "abaaaaba", "aaaccaaa", "aaaccaaa", "aaaccaaa", "bbbbbbbb"]),
  I("rocket", "Rocket", "space speed", { a: "#e8e6e1", b: "#e8695c", c: "#6fa8d6" }, ["...aa...", "..aaaa..", "..acca..", "..aaaa..", "..aaaa..", ".baaaab.", "b.b..b.b", "...bb..."]),
  I("mush", "Mushroom", "forest cozy", { a: "#c7463a", b: "#f2e9dc", c: "#d9c4a8" }, ["..aaaa..", ".abaaba.", "aaaaaaaa", "abaaaaba", "...cc...", "...cc...", "..cccc..", "........"]),
  I("cactus", "Cactus", "desert dry", { a: "#5a9a4a", b: "#3d6e33", c: "#e3cf96" }, ["...aa...", "...ab...", "a..aa..a", "ab.ab.ab", "aaaaaaaa", "...aa...", "...ab...", "cccccccc"]),
  I("snow", "Snowflake", "winter ice", { a: "#c9e6f2", b: "#7fb6cf" }, ["...a....", ".a.a.a..", "..aaa...", "aaabaaa.", "..aaa...", ".a.a.a..", "...a....", "........"]),
  I("chest", "Chest", "loot storage", { a: "#a8743f", b: "#6e4a24", c: "#e0b14a" }, ["........", "aaaaaaaa", "abbbbbba", "aaaccaaa", "abbccbba", "abbbbbba", "aaaaaaaa", "........"]),
  I("key", "Key", "private locked", { a: "#e0b14a", b: "#8a6100" }, [".aaa....", "a...a...", "a...aaaa", "a...a.ab", ".aaa..a.", "........", "........", "........"]),
  I("shield", "Shield", "safe protected", { a: "#6fa8d6", b: "#22629a", c: "#e8e6e1" }, ["aaaaaaaa", "aaacaaaa", "aaccaaab", "accccaab", ".aacaabb", ".aaaabb.", "..aabb..", "...bb..."]),
  I("flag", "Flag", "capture team", { a: "#e8695c", b: "#8b9097" }, ["baaaaa..", "baaaaaa.", "baaaaa..", "baaaa...", "b.......", "b.......", "b.......", "bb......"]),
  I("bow", "Bow", "hunt range", { a: "#a8743f", b: "#e8e6e1" }, ["..aa....", ".a.b....", "a..b....", "a..bbbbb", "a..b....", ".a.b....", "..aa....", "........"]),
  I("potion", "Potion", "magic brew", { a: "#c9e6f2", b: "#b05ad0", c: "#e5b8f2" }, ["...aa...", "...aa...", "..a..a..", ".abbbba.", "abcbbbba", "abbbbbba", ".abbbba.", "..aaaa.."]),
  I("anchor", "Anchor", "harbour sea", { a: "#9aa3ad", b: "#5d656e" }, ["...aa...", "..a..a..", "...aa...", "aaaaaaaa", "...aa...", "a..aa..a", ".a.aa.a.", "..abba.."]),
  I("leaf", "Leaf", "eco farm", { a: "#6db35b", b: "#3d6e33" }, [".....aaa", "...aaaab", "..aaabaa", ".aaabaaa", ".aabaaa.", ".abaaa..", "b.aa....", "........"]),
  I("wheat", "Wheat", "farm village", { a: "#e0c26a", b: "#a8873a" }, ["a.a.a...", ".aaa....", "a.b.a...", ".aba....", "..b.....", "..b.....", "..b.....", "..b....."]),
  I("cube", "Cube", "block build", { a: "#d9874a", b: "#a8551d", c: "#f0b78a" }, ["...cc...", ".cccccc.", "cccccccc", "aaacbbbb", "aaaabbbb", "aaaabbbb", ".aaabbb.", "...ab..."]),
  I("tnt", "Barrel", "chaos boom", { a: "#c7463a", b: "#f2e9dc", c: "#3d434a" }, ["...c....", "..c.....", "aaaaaaaa", "abbbbbba", "abcbcbba", "abbbbbba", "aaaaaaaa", "aaaaaaaa"]),
  I("ghost", "Ghost", "spooky halloween", { a: "#e8e6e1", b: "#3d434a" }, ["..aaaa..", ".aaaaaa.", "aabaabaa", "aaaaaaaa", "aaaaaaaa", "aaaaaaaa", "aa.aa.aa", "a..a..a."]),
  I("crown", "Crown", "vip royal", { a: "#e0b14a", b: "#e8695c" }, ["........", "a..a..a.", "aa.a.aa.", "aaaaaaa.", "abaabaa.", "aaaaaaa.", "........", "........"]),
  I("portal", "Portal", "dimension travel", { a: "#3d434a", b: "#b05ad0", c: "#e5b8f2" }, ["aaaaaaaa", "abbbbbba", "abcbbbba", "abbbcbba", "abcbbbba", "abbbbcba", "abbbbbba", "aaaaaaaa"]),
  I("fish", "Fish", "relax lake", { a: "#e0a24a", b: "#a86a1d" }, ["........", "...aaa..", "b.aaaaa.", "bbaaa.aa", "bbaaaaaa", "b.aaaaa.", "...aaa..", "........"]),
  I("clock", "Clock", "time redstone", { a: "#e0b14a", b: "#3d434a" }, ["..aaaa..", ".a....a.", "a...b..a", "a...b..a", "a..bb..a", "a......a", ".a....a.", "..aaaa.."]),
];

const baseCat: Record<string, IconCat> = {
  oak: "Nature", leaf: "Nature", mush: "Nature", cactus: "Nature", wheat: "Food", fish: "Animals",
  brick: "Building", stone: "Building", cube: "Building", castle: "Places", chest: "Building",
  sword: "Tools & combat", pick: "Tools & combat", bow: "Tools & combat", shield: "Tools & combat", tnt: "Tools & combat", gear: "Tools & combat", clock: "Tools & combat",
  crystal: "Magic", potion: "Magic", portal: "Magic", ghost: "Magic",
  flame: "Places", wave: "Places", peak: "Places", anchor: "Places", rocket: "Weather & sky",
  moon: "Weather & sky", sun: "Weather & sky", snow: "Weather & sky",
  heart: "Symbols", key: "Symbols", flag: "Games", crown: "Games",
};
export const ICON_CATS: IconCat[] = ["Nature", "Building", "Tools & combat", "Magic", "Places", "Animals", "Food", "Weather & sky", "Symbols", "Games"];
export const serverIcons: (IconDef & { cat: IconCat })[] = [
  ...baseIcons.map((i) => ({ ...i, cat: baseCat[i.id] ?? "Symbols" })),
  ...moreIcons,
];

export const iconById = (id: string) => serverIcons.find((i) => i.id === id) ?? serverIcons[4];

export function ServerIcon({ id, size = 32, custom, style }: { id: string; size?: number; custom?: string; style?: CSSProperties }) {
  if (custom) return <img src={custom} width={size} height={size} alt="" style={{ imageRendering: "pixelated", borderRadius: 2, ...style }} />;
  const def = iconById(id);
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden="true" style={{ background: "var(--icon-bg)", borderRadius: 2, flex: "none", ...style }}>
      {def.rows.flatMap((row, y) => row.split("").map((ch, x) => (ch === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={def.pal[ch]} />)))}
    </svg>
  );
}
