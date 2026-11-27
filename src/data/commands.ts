// SAMPLE DATA. Console commands for autocomplete: vanilla Minecraft plus commands
// registered by plugins/mods. The real app reads them from the running server
// (Brigadier command tree) instead of a fixed list.

export type ArgSpec = "player" | "number" | "text" | string[];

export interface CommandDef {
  name: string;            // typed without the leading slash
  usage: string;
  desc: string;
  source: string;          // "Minecraft" or the plugin/mod that adds it
  args?: ArgSpec[];
  reply?: string;          // sample reply shown in the mockup
}

export const vanillaCommands: CommandDef[] = [
  { name: "say", usage: "say <message>", desc: "Send a message to everyone", source: "Minecraft", args: ["text"], reply: "[Server] {1}" },
  { name: "time set", usage: "time set <day|night|noon|midnight>", desc: "Change the time of day", source: "Minecraft", args: [["day", "night", "noon", "midnight"]], reply: "Set the time to {1}" },
  { name: "weather", usage: "weather <clear|rain|thunder>", desc: "Change the weather", source: "Minecraft", args: [["clear", "rain", "thunder"]], reply: "Changing to {1}" },
  { name: "gamemode", usage: "gamemode <mode> [player]", desc: "Change a player’s game mode", source: "Minecraft", args: [["survival", "creative", "adventure", "spectator"], "player"], reply: "Set {2}’s game mode to {1}" },
  { name: "difficulty", usage: "difficulty <level>", desc: "Change how hard the game is", source: "Minecraft", args: [["peaceful", "easy", "normal", "hard"]], reply: "The difficulty has been set to {1}" },
  { name: "tp", usage: "tp <player> <target player>", desc: "Teleport a player to another", source: "Minecraft", args: ["player", "player"], reply: "Teleported {1} to {2}" },
  { name: "give", usage: "give <player> <item> [count]", desc: "Give an item to a player", source: "Minecraft", args: ["player", ["diamond", "oak_log", "torch", "bread", "iron_pickaxe"], "number"], reply: "Gave {3} [{2}] to {1}" },
  { name: "kick", usage: "kick <player> [reason]", desc: "Disconnect a player (they can rejoin)", source: "Minecraft", args: ["player", "text"], reply: "Kicked {1}" },
  { name: "ban", usage: "ban <player> [reason]", desc: "Keep a player out until unbanned", source: "Minecraft", args: ["player", "text"], reply: "Banned {1}" },
  { name: "op", usage: "op <player>", desc: "Give a player admin commands", source: "Minecraft", args: ["player"], reply: "Made {1} a server operator" },
  { name: "deop", usage: "deop <player>", desc: "Remove admin commands from a player", source: "Minecraft", args: ["player"], reply: "Made {1} no longer a server operator" },
  { name: "whitelist add", usage: "whitelist add <player>", desc: "Let a player join", source: "Minecraft", args: ["player"], reply: "Added {1} to the whitelist" },
  { name: "whitelist remove", usage: "whitelist remove <player>", desc: "Stop a player joining", source: "Minecraft", args: ["player"], reply: "Removed {1} from the whitelist" },
  { name: "list", usage: "list", desc: "Show who’s online", source: "Minecraft", reply: "There are 3 of a max of 10 players online: SamBuilds, priya_k, .TomOnSwitch" },
  { name: "save-all", usage: "save-all", desc: "Save the world now", source: "Minecraft", reply: "Saved the game" },
  { name: "stop", usage: "stop", desc: "Save and stop the server", source: "Minecraft", reply: "Stopping the server" },
  { name: "seed", usage: "seed", desc: "Show the world seed", source: "Minecraft", reply: "Seed: [-4172144997902289642]" },
];

// Keyed by plugin/mod id from content.ts `mods`.
export const modCommands: Record<string, CommandDef[]> = {
  worldedit: [
    { name: "/wand", usage: "//wand", desc: "Get the selection wand", source: "WorldEdit", reply: "Left click: select pos #1; Right click: select pos #2" },
    { name: "/set", usage: "//set <block>", desc: "Fill the selection with a block", source: "WorldEdit", args: [["stone", "air", "oak_planks", "glass"]], reply: "Operation completed (1,024 blocks affected)." },
    { name: "/undo", usage: "//undo", desc: "Undo your last edit", source: "WorldEdit", reply: "Undo successful (1 edit)." },
    { name: "/copy", usage: "//copy", desc: "Copy the selection", source: "WorldEdit", reply: "512 blocks copied." },
  ],
  essentialsx: [
    { name: "home", usage: "home [name]", desc: "Teleport to your home", source: "EssentialsX", args: ["text"], reply: "Teleporting…" },
    { name: "sethome", usage: "sethome [name]", desc: "Save this spot as a home", source: "EssentialsX", args: ["text"], reply: "Home set to current location." },
    { name: "tpa", usage: "tpa <player>", desc: "Ask to teleport to a player", source: "EssentialsX", args: ["player"], reply: "Request sent to {1}." },
    { name: "broadcast", usage: "broadcast <message>", desc: "Announce to the whole server", source: "EssentialsX", args: ["text"], reply: "[Broadcast] {1}" },
    { name: "heal", usage: "heal [player]", desc: "Restore a player’s health", source: "EssentialsX", args: ["player"], reply: "You have been healed." },
  ],
  chunky: [
    { name: "chunky start", usage: "chunky start", desc: "Start pre-generating the world", source: "Chunky", reply: "Task started for world at 0, 0 with radius 3000." },
    { name: "chunky radius", usage: "chunky radius <blocks>", desc: "Set how far to pre-generate", source: "Chunky", args: ["number"], reply: "Radius changed to {1}." },
    { name: "chunky pause", usage: "chunky pause", desc: "Pause pre-generation", source: "Chunky", reply: "Task paused for world." },
  ],
  geyser: [
    { name: "geyser list", usage: "geyser list", desc: "Show Bedrock players", source: "Geyser", reply: "Online Bedrock users (1): .TomOnSwitch" },
    { name: "geyser version", usage: "geyser version", desc: "Show the Geyser build", source: "Geyser", reply: "Geyser-Spigot 2.4.x (sample) — up to date" },
  ],
  spark: [
    { name: "spark tps", usage: "spark tps", desc: "Show TPS and tick times", source: "spark", reply: "TPS from last 5s, 10s, 1m: 19.9, 19.9, 20.0 · Tick: 24.1 ms avg" },
    { name: "spark profiler start", usage: "spark profiler start", desc: "Record what causes lag", source: "spark", reply: "Profiler started. Run /spark profiler stop to see results." },
  ],
  create: [
    { name: "create ponder", usage: "create ponder <topic>", desc: "Open a Create tutorial scene", source: "Create", args: [["cogwheel", "water_wheel", "mechanical_press", "belt"]], reply: "Opened ponder scene for {1}." },
    { name: "create killTrainEntity", usage: "create killTrainEntity", desc: "Remove a stuck train", source: "Create", reply: "No stuck trains found." },
  ],
};
