// Shared types for the mockup’s fake data. All data is sample data.

export type ServerStatus =
  | "installing"
  | "stopped"
  | "starting"
  | "running"
  | "stopping"
  | "restarting"
  | "crashed"
  | "update";

export type Software =
  | "Vanilla" | "Paper" | "Purpur" | "Folia" | "Spigot" | "CraftBukkit"
  | "Fabric" | "Quilt" | "Forge" | "NeoForge" | "Velocity" | "Custom JAR";

export type BedrockState =
  | "off" | "compatible" | "needs-extra" | "unsupported" | "installing" | "running" | "failed";

export interface Server {
  id: string;
  name: string;
  iconId: string;
  status: ServerStatus;
  software: Software;
  version: string;
  playersOnline: number;
  playersMax: number;
  ramGb: number;
  javaPort: number;
  bedrockPort?: number;
  bedrock: BedrockState;
  motd: string;
  uptime?: string;
  javaVersion: string;
  folder: string;
  installProgress?: number;
  // Real-backend fields (absent in demo data).
  iconData?: string | null;
  players?: string[];
  startedAt?: number | null;
  crash?: string | null;
  stopOverdue?: boolean;
  ramMb?: number;
  build?: number | null;
  userStarted?: boolean;
}

export interface ModItem {
  id: string;
  name: string;
  author: string;
  summary: string;
  kind: "plugin" | "mod";
  loaders: string[];
  versions: string[];
  downloads: string;
  clientSide: "required" | "optional" | "unsupported";
  installed?: boolean;
  enabled?: boolean;
  updateAvailable?: string;
  deps?: string[];
}

export interface Player {
  name: string;
  online: boolean;
  op: boolean;
  whitelisted: boolean;
  banned?: boolean;
  lastSeen: string;
  platform: "Java" | "Bedrock";
}

export type ConfigControl = "toggle" | "number" | "slider" | "select" | "text";
export interface ConfigEntry {
  key: string;
  label: string;
  help: string;
  control: ConfigControl;
  value: string | number | boolean;
  def: string | number | boolean;
  options?: string[];
  min?: number;
  max?: number;
  restart?: boolean;
  group: string;
}

export interface FileNode {
  name: string;
  kind: "dir" | "file";
  size?: string;
  modified?: string;
  children?: FileNode[];
  protected?: boolean;
}

export interface Backup {
  id: string;
  when: string;
  reason: "Manual" | "Scheduled" | "Before update" | "Before mod change" | "Before config edit" | "Before restore";
  size: string;
  note?: string;
  iso: string;
}

export type Confidence = "confirmed" | "likely" | "could not check";
export interface Finding {
  id: string;
  title: string;
  explain: string;
  evidence: string;
  confidence: Confidence;
  fix: { kind: "safe"; label: string; preview: string } | { kind: "guided"; steps: string[] };
  severity: "bad" | "warn" | "ok";
}

export interface Template {
  id: string;
  name: string;
  iconId: string;
  forWhat: string;
  software: Software;
  softwareWhy: string;
  settings: { key: string; value: string }[];
  extras: { name: string; why: string }[];
  ramGb: number;
  bedrock: "works" | "partial" | "no";
  friendsNeed: string;
  manualSetup?: string;
}
