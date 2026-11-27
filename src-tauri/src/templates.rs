//! Templates: real server.properties settings plus real plugins or mods from Modrinth,
//! each checked live against the chosen software and Minecraft version before creation.
use crate::error::Result;
use crate::http::Http;
use serde::Serialize;

pub struct Item {
    /// Modrinth slug per loader family; the first that exists for the server's loader is used.
    pub slugs: &'static [(&'static str, &'static str)],
    pub name: &'static str,
    pub optional: bool,
}

/// "plugin" = Paper family, "fabric" = Fabric/Quilt, "forge" = Forge/NeoForge.
fn family(software: &str) -> &'static str {
    match software {
        "Fabric" | "Quilt" => "fabric",
        "Forge" | "NeoForge" => "forge",
        _ => "plugin",
    }
}

pub fn items(template: &str) -> &'static [Item] {
    const SURVIVAL: &[Item] = &[
        Item { slugs: &[("plugin", "chunky"), ("fabric", "chunky"), ("forge", "chunky")], name: "Chunky", optional: false },
        Item { slugs: &[("plugin", "griefprevention")], name: "GriefPrevention", optional: true },
        Item { slugs: &[("plugin", "simple-voice-chat"), ("fabric", "simple-voice-chat"), ("forge", "simple-voice-chat")], name: "Simple Voice Chat", optional: true },
    ];
    const CREATIVE: &[Item] = &[
        Item { slugs: &[("plugin", "worldedit"), ("fabric", "worldedit"), ("forge", "worldedit")], name: "WorldEdit", optional: false },
        Item { slugs: &[("plugin", "worldguard")], name: "WorldGuard", optional: false },
        Item { slugs: &[("plugin", "voxelsniper")], name: "VoxelSniper", optional: true },
    ];
    const MODDED: &[Item] = &[
        Item { slugs: &[("forge", "create"), ("fabric", "create-fabric")], name: "Create", optional: true },
        Item { slugs: &[("forge", "ferrite-core"), ("fabric", "ferrite-core")], name: "FerriteCore", optional: false },
        Item { slugs: &[("forge", "modernfix"), ("fabric", "modernfix")], name: "ModernFix", optional: false },
        Item { slugs: &[("forge", "spark"), ("fabric", "spark")], name: "Spark", optional: false },
    ];
    const MINIGAMES: &[Item] = &[
        Item { slugs: &[("plugin", "multiverse-core")], name: "Multiverse-Core", optional: false },
        Item { slugs: &[("plugin", "bedwars1058")], name: "BedWars1058", optional: true },
        Item { slugs: &[("plugin", "worldedit")], name: "WorldEdit", optional: false },
    ];
    match template {
        "survival" => SURVIVAL,
        "creative" => CREATIVE,
        "modded" => MODDED,
        "minigames" => MINIGAMES,
        _ => &[],
    }
}

/// server.properties values each template sets (validated again against props::ALLOWED_KEYS).
pub fn settings(template: &str) -> &'static [(&'static str, &'static str)] {
    match template {
        "survival" => &[("gamemode", "survival"), ("difficulty", "normal"), ("pvp", "true"), ("view-distance", "10"), ("white-list", "true"), ("enforce-whitelist", "true")],
        "creative" => &[("gamemode", "creative"), ("force-gamemode", "true"), ("difficulty", "peaceful"), ("spawn-monsters", "false")],
        "modded" => &[("max-tick-time", "-1")],
        "minigames" => &[("gamemode", "adventure"), ("force-gamemode", "true"), ("spawn-protection", "16")],
        _ => &[],
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckRow {
    pub name: String,
    pub slug: Option<String>,
    pub optional: bool,
    /// "ok" | "none" (no compatible version) | "wrong-software" | "error"
    pub status: String,
    pub version: Option<String>,
    pub detail: String,
    /// Players must install this too (client-side mods on mod loaders).
    pub friends_need: bool,
    /// Extra projects that come with it as required dependencies.
    pub deps: Vec<String>,
}

/// Check each template item against Modrinth for this software and version, right now.
pub async fn check(http: &Http, template: &str, software: &str, version: &str) -> Result<Vec<CheckRow>> {
    let mut out = vec![];
    let fam = family(software);
    let loads = crate::modrinth::loaders_for(software).is_some();
    for it in items(template) {
        let slug = it.slugs.iter().find(|(f, _)| *f == fam).map(|(_, s)| *s);
        let mut row = CheckRow { name: it.name.into(), slug: slug.map(String::from), optional: it.optional, status: "ok".into(), version: None, detail: String::new(), friends_need: false, deps: vec![] };
        match (slug, loads) {
            (None, _) | (_, false) => { row.status = "wrong-software".into(); row.detail = format!("Not available for {software}."); }
            (Some(s), true) => match crate::modrinth::plan(http, software, version, s, &[]).await {
                Ok(plan) => {
                    let main = &plan[0];
                    row.version = Some(main.version_number.clone());
                    row.detail = if main.version_type == "release" { "Compatible version found on Modrinth.".into() } else { format!("Only a {} version exists for this Minecraft version.", main.version_type) };
                    row.friends_need = crate::modrinth::is_mod_loader(software) && plan.iter().any(|p| p.client_side == "required");
                    row.deps = plan.iter().skip(1).map(|p| p.title.clone()).collect();
                }
                Err(crate::error::AppError::NotFound(m)) => { row.status = "none".into(); row.detail = m; }
                Err(e) => { row.status = "error".into(); row.detail = format!("Couldn't check: {e}"); }
            },
        }
        out.push(row);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn template_settings_are_allowed() {
        for t in ["survival", "creative", "modded", "minigames", "blank"] {
            for (k, _) in settings(t) { assert!(crate::props::ALLOWED_KEYS.contains(k), "{t}: {k}"); }
        }
        assert!(items("blank").is_empty());
        assert_eq!(family("Quilt"), "fabric");
        assert_eq!(family("Purpur"), "plugin");
    }
}
