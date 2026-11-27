// SAMPLE DATA. In the real app, plugin/mod versions are resolved live (Modrinth, Hangar, GeyserMC)
// and compatibility is checked before anything is offered.
import type { Backup, ConfigEntry, FileNode, Finding, ModItem, Player, Template } from "./types";

export const templates: Template[] = [
  {
    id: "survival", name: "Survival with friends", iconId: "oak",
    forWhat: "A private world for a small group that feels like normal Minecraft.",
    software: "Paper", softwareWhy: "Runs faster than Vanilla and supports plugins, while gameplay stays vanilla.",
    settings: [
      { key: "Whitelist", value: "On — only people you add can join" },
      { key: "Difficulty", value: "Normal" }, { key: "Game mode", value: "Survival" },
      { key: "PvP", value: "On" }, { key: "Backups", value: "Every 6 hours, keep 10" },
      { key: "View distance", value: "10 chunks" },
    ],
    extras: [
      { name: "Chunky", why: "Pre-generates the world so exploring doesn’t lag." },
      { name: "GriefPrevention (optional)", why: "Lets players claim land; off by default." },
      { name: "Simple Voice Chat (optional)", why: "Proximity voice. Friends must install the mod too." },
    ],
    ramGb: 6, bedrock: "works", friendsNeed: "Nothing — plain Minecraft Java 1.21.4.",
  },
  {
    id: "creative", name: "Creative build", iconId: "brick",
    forWhat: "Building together without monsters or accidents wrecking things.",
    software: "Paper", softwareWhy: "Needed for WorldEdit and protection plugins.",
    settings: [
      { key: "Game mode", value: "Creative" }, { key: "Difficulty", value: "Peaceful" },
      { key: "World type", value: "Flat or Normal (you choose)" }, { key: "Fire spread / TNT", value: "Off" },
      { key: "Mob spawning", value: "Off" },
    ],
    extras: [
      { name: "WorldEdit", why: "Copy, paste and fill large areas." },
      { name: "WorldGuard", why: "Stops fire, explosions and griefing in protected areas." },
      { name: "VoxelSniper", why: "Terrain shaping brushes." },
    ],
    ramGb: 4, bedrock: "partial", friendsNeed: "Nothing. Bedrock players can’t use WorldEdit’s wand.",
  },
  {
    id: "modded", name: "Modded", iconId: "gear",
    forWhat: "New blocks, machines or performance mods. Everyone installs the same mods.",
    software: "NeoForge", softwareWhy: "Most large content mods for 1.21.1 ship for NeoForge. Fabric is lighter for performance packs.",
    settings: [
      { key: "Loader", value: "NeoForge or Fabric (choose)" }, { key: "Starting point", value: "Performance or Content" },
      { key: "Max tick time", value: "Off (avoids false crash on heavy load)" },
    ],
    extras: [
      { name: "Create", why: "Content starting point: machines and contraptions." },
      { name: "FerriteCore / ModernFix", why: "Lower memory use." },
      { name: "Spark", why: "Shows TPS and lag sources in Health." },
    ],
    ramGb: 8, bedrock: "no",
    friendsNeed: "Friends must install the same loader and mods. The app makes a checklist and a pack file.",
  },
  {
    id: "minigames", name: "Minigames", iconId: "sword",
    forWhat: "Arenas and round-based games for bigger groups.",
    software: "Paper", softwareWhy: "Minigame plugins target Paper.",
    settings: [
      { key: "Game mode", value: "Adventure in lobby" }, { key: "Max players", value: "20" },
      { key: "Spawn protection", value: "16 blocks" },
    ],
    extras: [
      { name: "Multiverse-Core", why: "Keeps lobby and arenas as separate worlds." },
      { name: "BedWars1058 (sample)", why: "A ready game mode." },
      { name: "WorldEdit", why: "Needed to set arena areas." },
    ],
    ramGb: 6, bedrock: "partial", friendsNeed: "Nothing.",
    manualSetup: "You build or download arena maps, then set spawns and team areas with in-game commands. The app links a guide; it can’t do this part for you.",
  },
  {
    id: "blank", name: "Blank", iconId: "stone",
    forWhat: "Just the server software. No plugins, default settings.",
    software: "Vanilla", softwareWhy: "Exactly what Mojang ships.",
    settings: [{ key: "Everything", value: "Minecraft defaults" }],
    extras: [], ramGb: 3, bedrock: "no", friendsNeed: "Nothing.",
  },
];

export const softwareOptions: { name: string; kind: string; desc: string; advanced?: boolean; buildTools?: boolean }[] = [
  { name: "Paper", kind: "Plugins", desc: "Fast, stable, runs Bukkit plugins. Best start for most people." },
  { name: "Vanilla", kind: "No extras", desc: "Mojang’s official server. No plugins or mods." },
  { name: "Purpur", kind: "Plugins", desc: "Paper plus many extra gameplay toggles." },
  { name: "Fabric", kind: "Mods", desc: "Lightweight mod loader. Good for performance mods." },
  { name: "NeoForge", kind: "Mods", desc: "Modern loader for big content mods." },
  { name: "Forge", kind: "Mods", desc: "Classic loader, many older mod packs." },
  { name: "Quilt", kind: "Mods", desc: "Fabric-compatible fork.", advanced: true },
  { name: "Folia", kind: "Plugins", desc: "Multi-threaded Paper for very large servers. Many plugins don’t work.", advanced: true },
  { name: "Spigot", kind: "Plugins", desc: "Older plugin server. Built on your PC with BuildTools.", advanced: true, buildTools: true },
  { name: "CraftBukkit", kind: "Plugins", desc: "The original plugin server. Built with BuildTools.", advanced: true, buildTools: true },
  { name: "Velocity", kind: "Proxy", desc: "Links several servers behind one address. Not a game server.", advanced: true },
  { name: "Custom JAR", kind: "Import", desc: "Use a server .jar file you already have.", advanced: true },
];

export const mods: ModItem[] = [
  { id: "worldedit", name: "WorldEdit", author: "EngineHub", summary: "In-game map editor: copy, paste, fill.", kind: "plugin", loaders: ["Paper", "Fabric", "NeoForge"], versions: ["1.21.4", "1.21.1"], downloads: "41M", clientSide: "optional", installed: true, enabled: true },
  { id: "essentialsx", name: "EssentialsX", author: "EssentialsX Team", summary: "Homes, warps, /tpa and kits.", kind: "plugin", loaders: ["Paper"], versions: ["1.21.4"], downloads: "18M", clientSide: "unsupported", installed: true, enabled: true, updateAvailable: "2.21.1" },
  { id: "chunky", name: "Chunky", author: "pop4959", summary: "Pre-generate the world to reduce exploring lag.", kind: "plugin", loaders: ["Paper", "Fabric"], versions: ["1.21.4", "1.21.1"], downloads: "9M", clientSide: "unsupported", installed: true, enabled: false },
  { id: "geyser", name: "Geyser", author: "GeyserMC", summary: "Lets Bedrock players join Java servers.", kind: "plugin", loaders: ["Paper", "Fabric", "NeoForge", "Velocity"], versions: ["1.21.4"], downloads: "12M", clientSide: "unsupported" },
  { id: "luckperms", name: "LuckPerms", author: "Luck", summary: "Control who can use which commands.", kind: "plugin", loaders: ["Paper", "Fabric", "NeoForge"], versions: ["1.21.4", "1.21.1"], downloads: "22M", clientSide: "unsupported" },
  { id: "voicechat", name: "Simple Voice Chat", author: "henkelmax", summary: "Proximity voice chat.", kind: "mod", loaders: ["Paper", "Fabric", "NeoForge"], versions: ["1.21.4", "1.21.1"], downloads: "30M", clientSide: "required" },
  { id: "create", name: "Create", author: "simibubi", summary: "Rotational machines and contraptions.", kind: "mod", loaders: ["NeoForge", "Forge"], versions: ["1.21.1"], downloads: "95M", clientSide: "required", deps: ["Ponder", "Flywheel"] },
  { id: "sodium", name: "Lithium", author: "CaffeineMC", summary: "Server-side game logic optimisation.", kind: "mod", loaders: ["Fabric", "NeoForge"], versions: ["1.21.4", "1.21.1"], downloads: "40M", clientSide: "optional" },
  { id: "spark", name: "spark", author: "lucko", summary: "Performance profiler. Enables TPS in Health.", kind: "plugin", loaders: ["Paper", "Fabric", "NeoForge"], versions: ["1.21.4", "1.21.1"], downloads: "28M", clientSide: "unsupported" },
];

export const players: Player[] = [
  { name: "SamBuilds", online: true, op: true, whitelisted: true, lastSeen: "Now", platform: "Java" },
  { name: "priya_k", online: true, op: false, whitelisted: true, lastSeen: "Now", platform: "Java" },
  { name: ".TomOnSwitch", online: true, op: false, whitelisted: true, lastSeen: "Now", platform: "Bedrock" },
  { name: "Ollie2011", online: false, op: false, whitelisted: true, lastSeen: "Yesterday 21:40", platform: "Java" },
  { name: "creeperfan99", online: false, op: false, whitelisted: false, banned: true, lastSeen: "3 days ago", platform: "Java" },
];

export const configEntries: ConfigEntry[] = [
  { key: "motd", label: "Server list message", help: "The line shown under your server’s name in the multiplayer list.", control: "text", value: "Sam, Priya & co. — be nice to the sheep", def: "A Minecraft Server", group: "General" },
  { key: "max-players", label: "Player limit", help: "Most players online at once.", control: "number", value: 10, def: 20, min: 1, max: 100, restart: true, group: "General" },
  { key: "white-list", label: "Whitelist", help: "Only players on the list can join. Recommended for private servers.", control: "toggle", value: true, def: false, group: "Access" },
  { key: "online-mode", label: "Check Minecraft accounts (online mode)", help: "Makes sure players own Minecraft. Keep on: turning it off lets anyone use any name.", control: "toggle", value: true, def: true, restart: true, group: "Access" },
  { key: "difficulty", label: "Difficulty", help: "How dangerous monsters and hunger are.", control: "select", value: "normal", def: "easy", options: ["peaceful", "easy", "normal", "hard"], group: "Gameplay" },
  { key: "gamemode", label: "Default game mode", help: "Mode for new players.", control: "select", value: "survival", def: "survival", options: ["survival", "creative", "adventure", "spectator"], group: "Gameplay" },
  { key: "pvp", label: "Players can hurt each other (PvP)", help: "Off means friendly fire is disabled.", control: "toggle", value: true, def: true, group: "Gameplay" },
  { key: "view-distance", label: "View distance", help: "How far the world loads around players, in chunks (16 blocks). Higher = more RAM and CPU.", control: "slider", value: 10, def: 10, min: 3, max: 32, restart: true, group: "Performance" },
  { key: "simulation-distance", label: "Simulation distance", help: "How far crops grow and mobs move. Lower helps lag a lot.", control: "slider", value: 8, def: 10, min: 3, max: 32, restart: true, group: "Performance" },
  { key: "spawn-protection", label: "Spawn protection radius", help: "Blocks around spawn that only operators can change.", control: "number", value: 16, def: 16, min: 0, max: 64, group: "Gameplay" },
];

export const unknownConfig = `# create-common.toml  (Create mod — no labelled schema known)
# Comments and unknown keys are always kept.

[kinetics]
  # Max stress a single network can carry
  maxStress = 4096        # number → slider generated
  disableStress = false   # boolean → toggle generated

[logistics]
  defaultExtractionLimit = 64
  # Format unknown: kept as raw text
  filterRules = "minecraft:*;!minecraft:bedrock"
`;

export const fileTree: FileNode[] = [
  { name: "world", kind: "dir", modified: "Today 14:02", children: [
    { name: "region", kind: "dir", modified: "Today 14:02" },
    { name: "level.dat", kind: "file", size: "4 KB", modified: "Today 14:02", protected: true },
  ] },
  { name: "plugins", kind: "dir", modified: "Today 11:30", children: [
    { name: "WorldEdit.jar", kind: "file", size: "7.1 MB", modified: "Mon" },
    { name: "EssentialsX.jar", kind: "file", size: "3.4 MB", modified: "Mon" },
    { name: "Geyser-Spigot.jar", kind: "file", size: "21 MB", modified: "Mon" },
  ] },
  { name: "logs", kind: "dir", modified: "Today 14:10", children: [
    { name: "latest.log", kind: "file", size: "212 KB", modified: "Today 14:10" },
  ] },
  { name: "server.properties", kind: "file", size: "1.4 KB", modified: "Today 11:31" },
  { name: "whitelist.json", kind: "file", size: "612 B", modified: "Today 11:30" },
  { name: "ops.json", kind: "file", size: "180 B", modified: "Mon" },
  { name: "eula.txt", kind: "file", size: "160 B", modified: "Mon" },
  { name: "paper-1.21.4-187.jar", kind: "file", size: "48 MB", modified: "Mon", protected: true },
];

export const sampleFile = `#Minecraft server properties
#Sat Nov 21 11:31:02 GMT 2026
enable-jmx-monitoring=false
rcon.port=25575
level-seed=
gamemode=survival
enable-command-block=false
motd=Sam, Priya & co. \\u2014 be nice to the sheep
difficulty=normal
max-players=10
online-mode=true
white-list=true
server-port=25565
view-distance=10
simulation-distance=8
`;

export const backups: Backup[] = [
  { id: "b1", when: "Today 12:00", iso: "2026-11-26T12:00", reason: "Scheduled", size: "412 MB" },
  { id: "b2", when: "Today 11:30", iso: "2026-11-26T11:30", reason: "Before mod change", size: "410 MB", note: "Installed Chunky" },
  { id: "b3", when: "Today 06:00", iso: "2026-11-26T06:00", reason: "Scheduled", size: "405 MB" },
  { id: "b4", when: "Sat 21 Nov, 19:12", iso: "2026-11-21T19:12", reason: "Manual", size: "398 MB", note: "Before the nether trip" },
  { id: "b5", when: "Sat 21 Nov, 10:04", iso: "2026-11-21T10:04", reason: "Before update", size: "390 MB", note: "Paper 1.21.3 → 1.21.4" },
];

export const consoleLines: { t: string; lvl: "INFO" | "WARN" | "ERROR"; msg: string }[] = [
  { t: "14:08:01", lvl: "INFO", msg: "Done (6.214s)! For help, type \"help\"" },
  { t: "14:08:02", lvl: "INFO", msg: "[Geyser-Spigot] Started Geyser on UDP 0.0.0.0:19132" },
  { t: "14:09:44", lvl: "INFO", msg: "SamBuilds joined the game" },
  { t: "14:10:12", lvl: "INFO", msg: "priya_k joined the game" },
  { t: "14:11:30", lvl: "WARN", msg: "Can’t keep up! Is the server overloaded? Running 2104ms or 42 ticks behind" },
  { t: "14:11:31", lvl: "INFO", msg: "[Floodgate] Floodgate player logged in as .TomOnSwitch" },
  { t: "14:12:05", lvl: "INFO", msg: "<SamBuilds> who took my diamonds" },
  { t: "14:13:40", lvl: "ERROR", msg: "[EssentialsX] Could not load userdata for creeperfan99 (file locked)" },
  { t: "14:14:02", lvl: "INFO", msg: "Saved the game" },
];

export const symptoms = [
  { id: "wont-start", label: "Server won’t start" },
  { id: "crashes", label: "It crashes" },
  { id: "friends", label: "Friends can’t join" },
  { id: "lag", label: "Lag" },
  { id: "mods", label: "Mod or plugin problem" },
  { id: "bedrock", label: "Bedrock players can’t join" },
  { id: "other", label: "Something else" },
];

export const checks = [
  "Logs and crash reports", "Java version", "EULA accepted", "Port clashes", "RAM", "Disk space",
  "Missing or conflicting mods", "Config values", "Process status", "TPS and tick time",
  "Windows Firewall", "LAN reachability", "Port forwarding", "CGNAT", "DNS records",
  "Tunnel status", "Geyser and Floodgate",
];

export const findings: Finding[] = [
  {
    id: "java", severity: "bad", confidence: "confirmed", title: "Wrong Java version",
    explain: "NeoForge for Minecraft 1.21.1 needs Java 21. This server is set to use Java 17, so it stops before loading.",
    evidence: "java.lang.UnsupportedClassVersionError: net/neoforged/... has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version only recognizes up to 61.0",
    fix: { kind: "safe", label: "Switch to Java 21", preview: "Java runtime: Java 17 (system) → Java 21 (bundled, 64-bit)\nNo world or mod files change." },
  },
  {
    id: "dep", severity: "bad", confidence: "confirmed", title: "A mod is missing something it needs",
    explain: "Create needs the Ponder library, which isn’t installed. The server refuses to start until it is.",
    evidence: "Mod create requires ponder 1.0.46 or above — Currently, ponder is not installed",
    fix: { kind: "safe", label: "Install Ponder 1.0.46", preview: "Add mods/ponder-neoforge-1.0.46.jar (sample)\nFriends must also add Ponder — the invite checklist will update." },
  },
  {
    id: "port", severity: "warn", confidence: "confirmed", title: "Port 25567 is already in use",
    explain: "Another program (BlueStacks Player) already uses port 25567, so this server can’t use it. Moving this server to a free port fixes it.",
    evidence: "**** FAILED TO BIND TO PORT!  java.net.BindException: Address already in use: bind\nnetstat: TCP 0.0.0.0:25567 LISTENING  PID 8812 (HD-Player.exe)",
    fix: { kind: "safe", label: "Move this server to port 25569", preview: "server-port: 25567 → 25569\nYour address changes to …:25569. Update the invite you sent friends." },
  },
  {
    id: "friends", severity: "warn", confidence: "likely", title: "Friends outside your home probably can’t reach you",
    explain: "The server works on this PC and your Wi-Fi, but your router isn’t forwarding port 25567 to this PC. The outside check couldn’t confirm either way.",
    evidence: "LAN test 192.168.1.24:25567 — reachable\nUPnP mapping list — no entry for 25567\nOutside test — not run (no external checker connected)",
    fix: { kind: "guided", steps: [
      "Easiest: switch this server to the Tunnel method (no router changes).",
      "Or open your router page (usually 192.168.1.1) and add a TCP rule: external 25567 → 192.168.1.24:25567.",
      "Then ask a friend to try, or turn on the outside checker in Settings → Network.",
    ] },
  },
  {
    id: "outside", severity: "ok", confidence: "could not check", title: "Outside connection",
    explain: "We can’t prove friends can connect from outside using a test on your own PC. Connect an outside checker to test for real.",
    evidence: "No external checker configured.",
    fix: { kind: "guided", steps: ["Ask a friend to try, or enable the outside checker in Settings → Network."] },
  },
];
