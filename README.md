<p align="center"><img src="docs/banner.svg" alt="CubeDock — Host and manage Minecraft servers on your PC" width="680"></p>

# CubeDock

Host and manage Minecraft servers on your PC. (Formerly "Server Instance". The internal identifier `app.serverinstance.desktop`, the data folders `%LOCALAPPDATA%\ServerInstance` and `%USERPROFILE%\ServerInstance`, the Credential Manager entry `ServerInstance.discord` and the companion plugin `ServerInstanceStats` keep their old names so no settings, servers or backups move.) Not an official Minecraft product; not approved by or associated with Mojang or Microsoft.

A Windows 10/11 app that lets beginners create, run, share and fix Minecraft Java servers on their own PC.
Built with Tauri 2 (Rust) around an approved React + TypeScript UI.

**State:** early development, no release yet. Working today: create, import, run and back up servers (Vanilla, Paper, Purpur, Folia, Fabric, Quilt, Forge, NeoForge, Spigot/CraftBukkit, Velocity), plugins and mods from Modrinth, safe server updates with rollback, world manager, roles with LuckPerms, Windows and Discord notifications, player stats with a companion plugin, Chunky pre-generation, auto-sleep, tray and safe stop on quit. Planned: installer and app updates, one-click optimisation, world map, and full "how friends join" (LAN, public IP, domain, tunnel, Bedrock). Features that aren't finished are disabled in the app and say why.

## Run

Needs Node 20+, Rust (MSVC toolchain), Visual Studio Build Tools (C++), WebView2.

```
npm install
npm run app:dev      # the real desktop app; dev data goes to .testdata/
npm run app:build    # Windows installer (NSIS) in src-tauri/target/release/bundle/nsis/
```

`npm run dev` opens the old clickable mockup in a browser with fake data and the "Demo states" switcher.
That mode exists only in development builds.

## Checks

```
npm run typecheck
npm run lint
npm test
npm run check:rust
```

## What it downloads, and from where

- Minecraft versions and Vanilla server: Mojang version manifest (`piston-meta.mojang.com`), sha1 verified.
- Paper: PaperMC Fill v3 API (`fill.papermc.io`), stable builds only, sha256 verified.
- Player UUIDs: Mojang profile API (`api.mojang.com`); Bedrock gamertags: GeyserMC API (`api.geysermc.org`).
- Java: Eclipse Adoptium Temurin JRE (`api.adoptium.net`), sha256 verified. Private to the app; system Java is never used or changed. A Temurin JDK is fetched only for BuildTools.
- Purpur: `api.purpurmc.org` v2, md5 verified (the only hash Purpur publishes). Folia and Velocity: PaperMC Fill v3, sha256.
- Fabric: `meta.fabricmc.net` + official installer from `maven.fabricmc.net` (sha256 file). Quilt: `meta.quiltmc.org` + official installer (sha256 from meta).
- Forge: `files.minecraftforge.net` promotions + installer from `maven.minecraftforge.net` (sha256 file). NeoForge: `maven.neoforged.net` (sha256 file). The installers then fetch Minecraft and libraries themselves.
- Spigot/CraftBukkit: built locally with BuildTools from `hub.spigotmc.org` Jenkins (md5 fingerprint). BuildTools fetches source with git (PortableGit if git is missing) and Maven.
- MiniMOTD (MIT, jpenilla) from Modrinth, only after the owner confirms, for the MOTD editor's gradients.
- Chunky (GPL-3.0, pop4959) from Modrinth, only after the owner confirms, for the pre-generator.
- LuckPerms (MIT, Luck) from Modrinth, only after the owner confirms, for roles.
- Discord: only to the webhook the owner saves; only join, leave and crash text.
- Plugin/mod icons: Modrinth CDN only, cached in the app's cache folder.
- Plugins and mods: Modrinth API v2 (`api.modrinth.com`, files from `cdn.modrinth.com` only), sha512 verified; searches cached 10 min.

All requests send a `ServerInstance/<version>` User-Agent; JSON answers are cached in the app's cache folder.

## Where things are

- `DESIGN.md` — design, tokens and accessibility rules
- `src-tauri/src/` — Rust backend; `src/api/` — typed bridge; `src/screens/` — UI

## Packages

| package | why |
|---|---|
| react, react-dom, lucide-react, @fontsource/* | UI, icons, bundled fonts |
| vite, @vitejs/plugin-react, typescript, @types/* | build and type checking |
| @tauri-apps/cli, @tauri-apps/api | desktop shell and IPC |
| @tauri-apps/plugin-dialog | folder picker for the servers folder |
| @tauri-apps/plugin-opener | open the EULA link and a server's folder (validated in Rust) |
| vitest | frontend tests |
| oxlint | lint (typescript-eslint doesn't support TypeScript 7 yet) |
| playwright-core | screenshot walkthrough of the mockup |

Rust crates are listed in `src-tauri/Cargo.toml`. Phase 2 added: `toml` and `yaml-rust2` (syntax checks), `md-5` (offline-mode UUIDs), `walkdir` (backups, import, file lists). Phase 3 added no dependencies (md5/sha512 reuse `md-5` and `sha2`). Phase 3A added no dependencies. Phase 3B added `tauri-plugin-single-instance` (one app at a time), the `tray-icon` Tauri feature, and Windows API features for sign-out/shutdown handling (no new crates). Phase 3C added `tauri-plugin-notification` (Windows alerts) and `keyring` (Discord webhook in Windows Credential Manager). The companion plugin (`companion-plugin/`) is built with `node scripts/build-companion.mjs` (JDK 17+; the app's own Temurin JDK in `.testdata` is used if present). `scripts/cdp.mjs` drives the real dev app over WebView2 remote debugging for manual checks.

## Licence

CubeDock is released under the [MIT License](LICENSE). Bundled and downloaded third-party software keeps its own licence (see "What it downloads"); the bundled IBM Plex Sans and JetBrains Mono fonts are under the SIL Open Font License 1.1.
