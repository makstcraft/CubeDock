// 57 more original 8×8 glyphs drawn for CubeDock (Phase 3A). No Mojang artwork.
// Same format as serverIcons.tsx: one char per pixel, "." is transparent.
export type IconCat = "Nature" | "Building" | "Tools & combat" | "Magic" | "Places" | "Animals" | "Food" | "Weather & sky" | "Symbols" | "Games";

export interface RawIcon { id: string; label: string; tags: string; cat: IconCat; pal: Record<string, string>; rows: string[] }

const R = (id: string, label: string, cat: IconCat, tags: string, pal: Record<string, string>, rows: string[]): RawIcon => ({ id, label, cat, tags, pal, rows });

export const moreIcons: RawIcon[] = [
  // Nature
  R("pine", "Pine tree", "Nature", "forest taiga evergreen", { a: "#3f7d4a", b: "#2a5733", c: "#6e4a2a" }, ["...a....", "..aaa...", ".aabaa..", "..aaa...", ".aaaaa..", "aabaaba.", "...c....", "...c...."]),
  R("flower", "Flower", "Nature", "garden spring pretty", { a: "#e86fa8", b: "#f6e3a1", c: "#4f9a4a" }, [".a.a....", "aaaaa...", ".aba....", "aaaaa...", ".a.a....", "..c..c..", "..c.cc..", "..cc...."]),
  R("tulip", "Tulip", "Nature", "garden spring", { a: "#e8695c", b: "#b3261e", c: "#4f9a4a" }, ["..a.a...", "..aaa...", "..aba...", "..aaa...", "...c....", ".c.c....", "..cc....", "...c...."]),
  R("vine", "Vines", "Nature", "jungle overgrown", { a: "#5a9a4a", b: "#3d6e33" }, ["aaaaaaaa", "a.ab.a.a", "a..a.b.a", "b..a...a", "a..b...b", "...a...a", "...a....", "...b...."]),
  R("shroom2", "Blue mushroom", "Nature", "cave glow fungus", { a: "#4c8fc4", b: "#c9e6f2", c: "#d9c4a8" }, ["..aaaa..", ".abaaba.", "aaaaaaaa", "........", "...cc...", "...cc...", "..cccc..", "........"]),
  R("rock", "Boulder", "Nature", "stone hill rough", { a: "#8b9097", b: "#5d656e", c: "#a5aab0" }, ["........", "...aaa..", "..acaaa.", ".aaaaaba", ".acaabba", "aaaabbbb", "abbbbbbb", "........"]),
  R("sapling", "Sapling", "Nature", "grow new start", { a: "#6db35b", b: "#7a5230", c: "#a8743f" }, ["........", "..a.a...", "...a.a..", "..aaa...", "...b....", "...b....", "cccccccc", "cbcccbcc"]),
  // Building
  R("planks", "Planks", "Building", "wood floor build", { a: "#b98a53", b: "#8a6236", c: "#d2a874" }, ["aaaaaaaa", "accaaaca", "bbbbbbbb", "aaaacaaa", "acaaaaaa", "bbbbbbbb", "aaaaaaca", "aacaaaaa"]),
  R("glass", "Window", "Building", "glass pane house", { a: "#9aa3ad", b: "#c9e6f2", c: "#e8f6fb" }, ["aaaaaaaa", "abbcabba", "abcbabba", "aaaaaaaa", "abbbabba", "abbbabca", "abbbabba", "aaaaaaaa"]),
  R("tiles", "Tiles", "Building", "floor checker pattern", { a: "#e8e6e1", b: "#3d434a" }, ["aaaabbbb", "aaaabbbb", "aaaabbbb", "aaaabbbb", "bbbbaaaa", "bbbbaaaa", "bbbbaaaa", "bbbbaaaa"]),
  R("house", "House", "Building", "home village cozy", { a: "#c7463a", b: "#d9c4a8", c: "#7a5230", d: "#6fa8d6" }, ["...aa...", "..aaaa..", ".aaaaaa.", "aaaaaaaa", ".bbbbbb.", ".bdbbcb.", ".bbbbcb.", ".bbbbcb."]),
  R("tower", "Tower", "Building", "lookout tall", { a: "#a5aab0", b: "#6b7077", c: "#3d434a" }, ["a.a.a...", "aaaaa...", ".aca....", ".aaa....", ".aba....", ".aca....", ".aaa....", "bbbbb..."]),
  R("bridge", "Bridge", "Building", "river road", { a: "#a8743f", b: "#6e4a24", c: "#4c8fc4" }, ["........", "b......b", "baaaaaab", "aaaaaaaa", "b......b", "b.cccc.b", "cccccccc", "cccccccc"]),
  R("crane", "Crane", "Building", "construction build work", { a: "#e0b14a", b: "#3d434a" }, ["aaaaaaaa", ".a.....b", ".a.....b", ".a....bb", ".a......", ".a......", ".a......", "aaa....."]),
  // Tools & combat
  R("axe", "Axe", "Tools & combat", "wood chop lumber", { a: "#cfd6dd", b: "#8a6a3a" }, ["..aaa...", ".aaab...", ".aa.b...", "....b...", "....b...", "....b...", "....b...", "....b..."]),
  R("shovel", "Shovel", "Tools & combat", "dig build", { a: "#cfd6dd", b: "#8a6a3a" }, ["...aa...", "..aaaa..", "..aaaa..", "...aa...", "...b....", "...b....", "...b....", "..bbb..."]),
  R("hammer", "Hammer", "Tools & combat", "build craft forge", { a: "#9aa3ad", b: "#8a6a3a" }, [".aaaaa..", ".aaaaa..", "...b....", "...b....", "...b....", "...b....", "...b....", "...b...."]),
  R("anvil", "Anvil", "Tools & combat", "smith forge repair", { a: "#5d656e", b: "#3d434a" }, ["........", "aaaaaaa.", ".aaaaaaa", "..aaa...", "..bab...", ".aaaaa..", "aaaaaaa.", "........"]),
  R("helmet", "Helmet", "Tools & combat", "armor knight", { a: "#cfd6dd", b: "#6d7680" }, ["..aaaa..", ".aaaaaa.", "aaaaaaaa", "ab....ba", "ab....ba", "a......a", "........", "........"]),
  R("trident", "Trident", "Tools & combat", "sea spear", { a: "#6fc7d6", b: "#3b8ea0" }, ["a.a.a...", "a.a.a...", "aaaaa...", "..a.....", "..b.....", "..b.....", "..b.....", "..b....."]),
  R("target", "Target", "Tools & combat", "aim practice range", { a: "#e8695c", b: "#e8e6e1" }, ["..aaaa..", ".abbbba.", "abaaaaba", "abaabaa.", "abaabaa.", "abaaaaba", ".abbbba.", "..aaaa.."]),
  // Magic
  R("wand", "Wand", "Magic", "spell wizard", { a: "#e0b14a", b: "#6e4a24", c: "#f6e3a1" }, ["......c.", ".....aca", "......c.", ".....b..", "....b...", "...b....", "..b.....", ".b......"]),
  R("book", "Spell book", "Magic", "enchant library read", { a: "#7b4fb0", b: "#e8e6e1", c: "#e0b14a" }, ["aaaaaaa.", "abbbbba.", "abccbba.", "abbbbba.", "abbcbba.", "abbbbba.", "aaaaaaa.", "........"]),
  R("orb", "Orb", "Magic", "magic sphere glow", { a: "#b05ad0", b: "#e5b8f2", c: "#5b2a73" }, ["..aaaa..", ".abbaaa.", "abbaaaaa", "abaaaaac", "aaaaaacc", "aaaaaccc", ".aaccc..", "..ccc..."]),
  R("rune", "Rune stone", "Magic", "ancient symbol", { a: "#6b7077", b: "#6fc7d6" }, [".aaaaaa.", "aaabaaaa", "aaabaaaa", "abbbbbaa", "aaabaaba", "aaabbbba", "aaaaaaaa", ".aaaaaa."]),
  R("star", "Star", "Magic", "wish favourite", { a: "#e0b14a", b: "#f6e3a1" }, ["...a....", "...a....", "aaabaaa.", ".aabaa..", "..aaa...", ".aa.aa..", ".a...a..", "........"]),
  R("dragon", "Dragon", "Magic", "boss fantasy", { a: "#4f9a4a", b: "#2f6b33", c: "#e8695c" }, ["a....a..", "aa..aa..", ".aaaa...", ".acaa..b", "..aaaabb", "..aaaab.", ".aa..aa.", ".b....b."]),
  // Places
  R("island", "Island", "Places", "sea survival tropical", { a: "#4c8fc4", b: "#e3cf96", c: "#4f9a4a", d: "#7a5230" }, ["...cc...", "..cccc..", "....d...", "....d...", "..bbbb..", ".bbbbbb.", "aaaaaaaa", "aaaaaaaa"]),
  R("cave", "Cave", "Places", "mine underground dark", { a: "#6b7077", b: "#1f2226" }, ["aaaaaaaa", "aaaaaaaa", "aaabbaaa", "aabbbbaa", "abbbbbba", "abbbbbba", "abbbbbba", "aaaaaaaa"]),
  R("volcano", "Volcano", "Places", "lava hot mountain", { a: "#6b7077", b: "#e8695c", c: "#e0b14a" }, ["..c.c...", "...b....", "..bab...", "..aaa...", ".aabaa..", ".aaaaa..", "aaaaaba.", "aaaaaaaa"]),
  R("village", "Village", "Places", "town houses", { a: "#c7463a", b: "#d9c4a8", c: "#a8743f" }, ["........", ".a....a.", "aaa..aaa", "bbb..bbb", "bcb..bcb", "........", "cccccccc", "........"]),
  R("tent", "Tent", "Places", "camp outdoor", { a: "#4f9a4a", b: "#2f6b33", c: "#7a5230" }, ["...c....", "...a....", "..aab...", ".aaabb..", ".aa.bb..", "aa...bb.", "cccccccc", "........"]),
  R("lighthouse", "Lighthouse", "Places", "coast harbour", { a: "#e8e6e1", b: "#e8695c", c: "#e0b14a" }, ["...c....", "..ccc...", "..aaa...", "..bbb...", "..aaa...", "..bbb...", ".aaaaa..", "........"]),
  // Animals
  R("cat", "Cat", "Animals", "pet cute", { a: "#e0a24a", b: "#3d434a" }, ["a....a..", "aa..aa..", "aaaaaa..", "abaaba..", "aaaaaa..", ".aaaa...", ".aaaa..a", ".a..a.a."]),
  R("dog", "Dog", "Animals", "pet friend", { a: "#a8743f", b: "#3d434a", c: "#6e4a24" }, ["cc..cc..", "caaaac..", ".abaab..", ".aaaaa..", "..aba...", ".aaaaa..", ".aaaaa.a", ".a...aa."]),
  R("bird", "Bird", "Animals", "fly sky", { a: "#6fa8d6", b: "#e0b14a", c: "#3d434a" }, ["........", "..aaa...", ".aacab..", "aaaaa...", ".aaaa...", "aaaa....", "..b.b...", "........"]),
  R("bee", "Bee", "Animals", "honey garden", { a: "#e0b14a", b: "#3d434a", c: "#c9e6f2" }, ["..c..c..", "...cc...", ".abab...", "aababa..", ".abab...", "........", "........", "........"]),
  R("turtle", "Turtle", "Animals", "slow sea", { a: "#4f9a4a", b: "#2f6b33", c: "#9fd18f" }, ["........", "..aaaa..", ".abaaba.", "aaaaaaac", ".abaaba.", "..aaaa..", ".c....c.", "........"]),
  R("paw", "Paw print", "Animals", "pets animals", { a: "#a8743f" }, ["a.a.....", "a.a.a...", "....a...", ".aaa....", "aaaaa...", "aaaaa...", ".aaa....", "........"]),
  // Food
  R("apple", "Apple", "Food", "fruit health", { a: "#e8695c", b: "#b3261e", c: "#7a5230", d: "#4f9a4a" }, ["...cd...", "...c....", ".aaaaa..", "aaaaaaa.", "aaaaaab.", "aaaaabb.", ".aaabb..", "..a.b..."]),
  R("bread", "Bread", "Food", "bake village", { a: "#d2a874", b: "#a8743f" }, ["........", "..aaaa..", ".aabaaa.", "aaaabaaa", "aabaaaba", "aaaaaaaa", ".bbbbbb.", "........"]),
  R("cake", "Cake", "Food", "party birthday", { a: "#f2e9dc", b: "#e86fa8", c: "#e0b14a" }, ["...c....", "...a....", ".bbbbbb.", ".aaaaaa.", ".bbbbbb.", ".aaaaaa.", ".aaaaaa.", "........"]),
  R("carrot", "Carrot", "Food", "farm veg", { a: "#e0844a", b: "#4f9a4a" }, ["....b.b.", ".....b..", "....aa..", "...aaa..", "...aa...", "..aa....", ".aa.....", "a......."]),
  // Weather & sky
  R("cloud", "Cloud", "Weather & sky", "sky calm", { a: "#e8e6e1", b: "#a9adb3" }, ["........", "...aa...", "..aaaa..", ".aaaaaa.", "aaaaaaaa", "abbbbbba", "........", "........"]),
  R("storm", "Storm", "Weather & sky", "thunder rain lightning", { a: "#8b9097", b: "#e0b14a" }, ["..aaa...", ".aaaaa..", "aaaaaaa.", "...b....", "..bb....", "...b....", "..b.....", "........"]),
  R("rain", "Rain", "Weather & sky", "weather wet", { a: "#a9adb3", b: "#4c8fc4" }, ["..aaa...", ".aaaaa..", "aaaaaaa.", "........", ".b.b.b..", "b.b.b...", ".b.b.b..", "........"]),
  R("rainbow", "Rainbow", "Weather & sky", "colour happy pride", { a: "#e8695c", b: "#e0b14a", c: "#5fbf7a", d: "#6fa8d6" }, ["..aaaa..", ".abbbba.", "abccccba", "abcddcba", "bcd..dcb", "cd....dc", "d......d", "........"]),
  R("planet", "Planet", "Weather & sky", "space orbit", { a: "#d9874a", b: "#e0b14a", c: "#a8551d" }, ["........", "...aa...", "..aaaa.b", "bbbbbbbb", "b.aaaa..", "...cc...", "........", "........"]),
  // Symbols & games
  R("dice", "Dice", "Games", "luck random party", { a: "#e8e6e1", b: "#3d434a" }, ["aaaaaaa.", "abaaaba.", "aaaaaaa.", "aaabaaa.", "aaaaaaa.", "abaaaba.", "aaaaaaa.", "........"]),
  R("trophy", "Trophy", "Games", "win event tournament", { a: "#e0b14a", b: "#8a6100" }, ["aaaaaa..", "baaaab..", "baaaab..", ".aaaa...", "..aa....", "..aa....", ".aaaa...", ".bbbb..."]),
  R("controller", "Controller", "Games", "play gamer", { a: "#5d656e", b: "#e8e6e1", c: "#e8695c" }, ["........", ".aaaaaa.", "aabaacaa", "abbbaaaa", "aabaaaca", "aaaaaaaa", "aa....aa", "........"]),
  R("puzzle", "Puzzle", "Games", "mods piece", { a: "#6fa8d6", b: "#22629a" }, ["..aa....", "aaaaaaa.", "aaaaaaa.", "aaaaaaaa", ".aaaaaaa", "aaaaaaa.", "aaaaaaa.", "..aa..b."]),
  R("music", "Music", "Symbols", "song note party", { a: "#b05ad0" }, ["...aaaa.", "...a..a.", "...a..a.", "...a..a.", ".aaa.aa.", "aaaaaaa.", ".aa.aa..", "........"]),
  R("bolt", "Lightning bolt", "Symbols", "fast power energy", { a: "#e0b14a" }, ["....aa..", "...aa...", "..aa....", ".aaaaa..", "...aa...", "..aa....", ".aa.....", "a......."]),
  R("skull", "Skull", "Symbols", "hardcore danger", { a: "#e8e6e1", b: "#3d434a" }, [".aaaaaa.", "aaaaaaaa", "abbaabba", "abbaabba", "aaaaaaaa", ".aabbaa.", ".a.aa.a.", "........"]),
  R("check", "Tick", "Symbols", "done ok approved", { a: "#5fbf7a" }, ["........", ".......a", "......aa", ".....aa.", "a...aa..", "aa.aa...", ".aaa....", "..a....."]),
  R("lock", "Padlock", "Symbols", "private secure", { a: "#9aa3ad", b: "#e0b14a", c: "#8a6100" }, ["..aaa...", ".a...a..", ".a...a..", "bbbbbbb.", "bbbcbbb.", "bbbcbbb.", "bbbbbbb.", "........"]),
];
