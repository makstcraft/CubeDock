//! Limited roles without OP, powered by LuckPerms (MIT, by Luck) on Paper-family servers.
//!
//! The app manages only the LuckPerms groups it created itself (names start with `si-` and are
//! recorded in `<server>/.si/roles.json`). It never edits other groups, never removes OP without
//! the owner's confirmation, and drives LuckPerms only with its own console commands.
//! Paper checks `minecraft.command.<name>` for every vanilla command, so a non-OP player with a
//! node can run exactly that command and nothing else. OP bypasses all of this.

use serde::{Deserialize, Serialize};
use std::path::Path;

pub const LUCKPERMS_PROJECT: &str = "Vebnzrzj";
pub const PREFIX: &str = "si-";

/// Software where roles work: LuckPerms has an official build and the server checks permission
/// nodes for vanilla commands. Fabric/Forge/NeoForge have LuckPerms builds, but vanilla commands
/// there keep using OP levels unless extra mods change them, which hasn't been tested.
pub fn supported(software: &str) -> Result<(), &'static str> {
    match software {
        "Paper" | "Purpur" | "Folia" | "Spigot" | "CraftBukkit" => Ok(()),
        "Velocity" => Err("Velocity is a proxy: players' game commands run on the servers behind it, so roles are set there."),
        "Vanilla" => Err("Plain Vanilla can't load add-ons, and only knows OP levels, which can't limit single commands."),
        "Fabric" | "Quilt" | "Forge" | "NeoForge" => Err("On mod loaders, Minecraft's own commands still use OP levels; no tested way to limit single commands exists yet."),
        _ => Err("Roles aren't available for this server software."),
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Cmd { pub name: &'static str, pub node: &'static str, pub desc: &'static str, pub dangerous: bool }

const fn c(name: &'static str, node: &'static str, desc: &'static str) -> Cmd { Cmd { name, node, desc, dangerous: false } }
const fn d(name: &'static str, node: &'static str, desc: &'static str) -> Cmd { Cmd { name, node, desc, dangerous: true } }

/// Commands offered in the role editor. Dangerous ones can lead to more access than the role.
pub const CATALOG: &[Cmd] = &[
    c("help", "minecraft.command.help", "List commands"),
    c("list", "minecraft.command.list", "See who’s online"),
    c("me", "minecraft.command.me", "Send an action message"),
    c("msg", "minecraft.command.msg", "Private message (also /tell and /w)"),
    c("teammsg", "minecraft.command.teammsg", "Message your team"),
    c("trigger", "minecraft.command.trigger", "Use map buttons made for players"),
    c("seed", "minecraft.command.seed", "Show the world seed"),
    c("say", "minecraft.command.say", "Announce to everyone"),
    c("kick", "minecraft.command.kick", "Disconnect a player (they can rejoin)"),
    c("ban", "minecraft.command.ban", "Ban a player"),
    c("pardon", "minecraft.command.pardon", "Unban a player"),
    c("banlist", "minecraft.command.banlist", "Show banned players"),
    c("ban-ip", "minecraft.command.ban-ip", "Ban an address"),
    c("pardon-ip", "minecraft.command.pardon-ip", "Unban an address"),
    c("whitelist", "minecraft.command.whitelist", "Change who may join"),
    c("teleport", "minecraft.command.teleport", "Teleport (also /tp)"),
    c("spectate", "minecraft.command.spectate", "Watch another player in spectator mode"),
    c("gamemode", "minecraft.command.gamemode", "Change game mode"),
    c("time", "minecraft.command.time", "Change the time of day"),
    c("weather", "minecraft.command.weather", "Change the weather"),
    c("clear", "minecraft.command.clear", "Clear inventories"),
    c("effect", "minecraft.command.effect", "Give or remove effects"),
    c("give", "minecraft.command.give", "Give items"),
    c("enchant", "minecraft.command.enchant", "Enchant held items"),
    c("xp", "minecraft.command.experience", "Change experience (also /experience)"),
    c("kill", "minecraft.command.kill", "Kill players or mobs"),
    c("summon", "minecraft.command.summon", "Spawn mobs"),
    c("difficulty", "minecraft.command.difficulty", "Change difficulty"),
    c("gamerule", "minecraft.command.gamerule", "Change game rules"),
    c("setworldspawn", "minecraft.command.setworldspawn", "Move the world spawn"),
    c("setblock", "minecraft.command.setblock", "Place a block"),
    c("fill", "minecraft.command.fill", "Fill an area with blocks"),
    c("clone", "minecraft.command.clone", "Copy an area of blocks"),
    c("save-all", "minecraft.command.save-all", "Save the world now"),
    d("execute", "minecraft.command.execute", "Run commands as others; can reach commands the role doesn’t have"),
    d("function", "minecraft.command.function", "Run data-pack functions; can run any command"),
    c("reload", "minecraft.command.reload", "Reload data packs"),
    c("stop", "minecraft.command.stop", "Stop the server"),
    d("op", "minecraft.command.op", "Make players OP: full control"),
    d("deop", "minecraft.command.deop", "Remove OP"),
    d("luckperms", "luckperms.*", "Edit roles and permissions: full control"),
];

pub fn is_dangerous(node: &str) -> bool {
    CATALOG.iter().find(|x| x.node == node).is_some_and(|x| x.dangerous)
        || node.starts_with("luckperms.") || node == "*" || node.ends_with(".*")
}

/// A node the app accepts: from the catalog, or a plain plugin node (letters, digits, `.-_*`).
pub fn valid_node(n: &str) -> bool {
    !n.is_empty() && n.len() <= 120 && n.chars().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_' | '*')) && !n.starts_with('.')
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Role { pub key: String, pub name: String, pub weight: u32, pub nodes: Vec<String>, pub preset: bool }

fn nodes(names: &[&str]) -> Vec<String> {
    names.iter().map(|n| CATALOG.iter().find(|c| c.name == *n).map(|c| c.node).unwrap_or(n).to_string()).collect()
}

/// Default presets. Each level includes the one below. Nothing dangerous below Admin, and even
/// Admin leaves out OP and permission editing.
pub fn presets() -> Vec<Role> {
    let member = ["help", "list", "me", "msg", "teammsg", "trigger"];
    let helper = [&member[..], &["seed", "say", "kick", "banlist", "spectate"]].concat();
    let moderator = [&helper[..], &["ban", "pardon", "whitelist", "teleport", "gamemode", "time", "weather", "clear"]].concat();
    let admin = [&moderator[..], &["ban-ip", "pardon-ip", "effect", "give", "enchant", "xp", "kill", "summon", "difficulty", "gamerule", "setworldspawn", "setblock", "fill", "clone", "save-all", "reload", "stop"]].concat();
    vec![
        Role { key: "member".into(), name: "Member".into(), weight: 10, nodes: nodes(&member), preset: true },
        Role { key: "helper".into(), name: "Helper".into(), weight: 20, nodes: nodes(&helper), preset: true },
        Role { key: "moderator".into(), name: "Moderator".into(), weight: 30, nodes: nodes(&moderator), preset: true },
        Role { key: "admin".into(), name: "Admin".into(), weight: 40, nodes: nodes(&admin), preset: true },
    ]
}

/// What the app last applied on the server, so it changes only its own groups and only what differs.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Store {
    pub roles: Vec<Role>,
    /// Groups the app created on the server and the nodes it set on each.
    pub applied: Vec<Role>,
    /// Player name (lower case) → role key.
    pub members: Vec<(String, String)>,
}

pub fn group(key: &str) -> String { format!("{PREFIX}{key}") }

pub fn slug(name: &str) -> Option<String> {
    let s: String = name.trim().to_lowercase().chars().map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '-' }).collect();
    let s = s.trim_matches('-').to_string();
    (!s.is_empty() && s.len() <= 24).then_some(s)
}

pub fn load(dir: &Path) -> Store {
    let mut s: Store = std::fs::read(dir.join(".si/roles.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    if s.roles.is_empty() { s.roles = presets(); }
    s
}
pub fn save(dir: &Path, s: &Store) -> crate::error::Result<()> {
    std::fs::create_dir_all(dir.join(".si"))?;
    crate::fsx::atomic_write_json(&dir.join(".si/roles.json"), s)
}

/// Console commands that bring the server's app-made groups in line with `want`.
/// `existing` are all group names LuckPerms reports; a wanted group that exists there but isn't
/// in `applied` belongs to someone else, so it is refused (returned as Err with its name).
pub fn sync_commands(want: &[Role], applied: &[Role], existing: &[String]) -> Result<Vec<String>, String> {
    let mut out = vec![];
    for r in want {
        let g = group(&r.key);
        let prev = applied.iter().find(|a| a.key == r.key);
        if prev.is_none() {
            if existing.iter().any(|e| e.eq_ignore_ascii_case(&g)) { return Err(g); }
            out.push(format!("lp creategroup {g} {}", r.weight));
        } else if prev.is_some_and(|p| p.weight != r.weight) {
            out.push(format!("lp group {g} setweight {}", r.weight));
        }
        if prev.is_none_or(|p| p.name != r.name) { out.push(format!("lp group {g} setdisplayname \"{}\"", r.name.replace('"', ""))); }
        let had: &[String] = prev.map(|p| p.nodes.as_slice()).unwrap_or(&[]);
        for n in &r.nodes { if !had.contains(n) { out.push(format!("lp group {g} permission set {n} true")); } }
        for n in had { if !r.nodes.contains(n) { out.push(format!("lp group {g} permission unset {n}")); } }
    }
    for a in applied {
        if !want.iter().any(|r| r.key == a.key) { out.push(format!("lp deletegroup {}", group(&a.key))); }
    }
    Ok(out)
}

/// Group names from the reply to `lp listgroups` ("- name (weight)" lines, possibly prefixed).
pub fn parse_groups(lines: &[String]) -> Vec<String> {
    lines.iter().filter_map(|l| {
        let t = l.trim();
        let t = t.split_once("- ").map(|x| x.1).unwrap_or("");
        let name = t.split_whitespace().next()?;
        name.chars().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_')).then(|| name.to_lowercase())
    }).collect()
}

/// Reply to `lp user <u> permission check <node>`: Some(true/false) when it states a result.
/// Only the "Result:" line of LuckPerms' "Permission check" block counts (seen on 5.5.71).
pub fn parse_check(line: &str) -> Option<bool> {
    let l = line.trim();
    let l = l.strip_prefix("[LP]").map(str::trim).unwrap_or(l);
    match l.strip_prefix("Result:")?.trim() { "true" => Some(true), "false" | "undefined" => Some(false), _ => None }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presets_nest_and_keep_dangerous_out_below_admin() {
        let p = presets();
        for w in p.windows(2) { assert!(w[0].nodes.iter().all(|n| w[1].nodes.contains(n)), "{} ⊂ {}", w[0].name, w[1].name); }
        for r in &p[..3] { assert!(r.nodes.iter().all(|n| !is_dangerous(n)), "{} has a dangerous command", r.name); }
        let admin = &p[3];
        for n in ["minecraft.command.op", "minecraft.command.deop", "luckperms.*", "minecraft.command.execute"] { assert!(!admin.nodes.contains(&n.to_string())); }
        assert!(is_dangerous("luckperms.user.permission.set") && is_dangerous("*") && !is_dangerous("minecraft.command.list"));
    }

    #[test]
    fn sync_changes_only_own_groups() {
        let mut want = presets();
        assert_eq!(sync_commands(&want, &[], &["default".into(), "si-member".into()]), Err("si-member".into()), "someone else's group is never taken over");
        let first = sync_commands(&want[..1], &[], &["default".into()]).unwrap();
        assert_eq!(first[0], "lp creategroup si-member 10");
        assert!(first.contains(&"lp group si-member permission set minecraft.command.list true".to_string()));
        let applied = want[..1].to_vec();
        want[0].nodes.retain(|n| n != "minecraft.command.me");
        want[0].nodes.push("minecraft.command.seed".into());
        let next = sync_commands(&want[..1], &applied, &["default".into(), "si-member".into()]).unwrap();
        assert_eq!(next, vec!["lp group si-member permission set minecraft.command.seed true", "lp group si-member permission unset minecraft.command.me"]);
        assert_eq!(sync_commands(&[], &applied, &[]).unwrap(), vec!["lp deletegroup si-member"]);
    }

    #[test]
    fn parses_replies_and_names() {
        let g = parse_groups(&["[LP] Showing group entries:".into(), "[LP] - admin (100)".into(), "- si-member (10)".into(), "garbage".into()]);
        assert_eq!(g, vec!["admin", "si-member"]);
        assert_eq!(parse_groups(&["[LP] -  default - 0".into(), "[LP] Groups: (name, weight, tracks)".into()]), vec!["default"]);
        assert_eq!(parse_check("[LP]     Result: true"), Some(true));
        assert_eq!(parse_check("[LP]     Result: false"), Some(false));
        assert_eq!(parse_check("[LP] - x inherits minecraft.command.kick set to true from si-helper"), None);
        assert_eq!(slug("Build Team!"), Some("build-team".into()));
        assert!(valid_node("worldedit.wand") && !valid_node("a b") && !valid_node("x;op"));
    }
}
