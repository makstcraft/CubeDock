# Developing CubeDock

CubeDock is a Tauri 2 app: a Rust backend (`src-tauri/src/`) and a React + TypeScript UI (`src/`).
The UI talks to Rust only through typed commands (`src/api/`). There is no shell or raw file access from the UI.

## Set up

Needs Windows 10 or 11, Node 20+, Rust (MSVC toolchain), Visual Studio Build Tools (C++), WebView2 and LLVM/Clang (`winget install LLVM.LLVM`).
Clang builds the bundled seed-prediction library (`src-tauri/vendor/cubiomes`, MIT), which Microsoft's `cl` compiler can't build. `build.rs` uses `CUBIOMES_CC` if set, else `C:\Program Files\LLVM\bin\clang-cl.exe`, else `clang-cl` on PATH.

```
npm install
npm run app:dev      # the real desktop app; dev data goes to .testdata/ (never your real servers)
npm run app:build    # unsigned local installer in src-tauri/target/release/bundle/nsis/
```

Set `SI_DATA_DIR` to point any build (dev or installed) at a throwaway data folder.
`npm run dev` opens a clickable mockup in a browser with sample data and a "Demo states" switcher. It exists only in development builds.

## Checks

```
npm run typecheck
npm run lint
npm test
npm run check:rust
```

## Releases

- `scripts/release.ps1` builds a signed release on your PC: checks, signed build, `CubeDock-Setup.exe`, `.sig`, `latest.json` and `SHA256SUMS.txt` in `release/v<version>/`. It asks for the signing key password in its own window and publishes nothing.
- `.github/workflows/release.yml` does the same on GitHub when started by hand, and creates a **draft** release. It needs the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
- Installed copies look for updates at `https://github.com/makstcraft/CubeDock/releases/latest/download/latest.json`, so only a published (not draft) release is offered.
- `node scripts/notices.mjs` regenerates `THIRD-PARTY-NOTICES.md` from the lock files. Run it after changing dependencies.
- The installer's hooks are in `src-tauri/windows/hooks.nsh`: before replacing or removing files they ask a running CubeDock (`--quit-safely`) to save and stop every server, and cancel if it can't. Servers, worlds, backups and settings are never deleted.

## Where things live

- Settings, Java runtimes and cache: `%LOCALAPPDATA%\ServerInstance`
- Servers, worlds and backups: `%USERPROFILE%\ServerInstance` (or the folder chosen in Settings)
- The app installs to `%LOCALAPPDATA%\CubeDock` for the current user, without admin rights.

Internal names (`app.serverinstance.desktop`, `ServerInstance` folders, the `ServerInstanceStats` companion plugin) come from the app's earlier name and stay so existing data keeps working. The Rust crate is `cubedock` (library `cubedock_lib`), so dev and test programs are named `cubedock.exe` and `cubedock_lib-<hash>.exe`; the release program is `CubeDock.exe`.

Windows Firewall names a program by its file description and remembers it per path. CubeDock itself does not listen on the network, so a firewall prompt normally comes from the Minecraft server's Java, shown as "OpenJDK Platform binary" (Eclipse Temurin's own description, which CubeDock can't change) with a path under `%LOCALAPPDATA%\ServerInstance\runtimes`.

## What it downloads, and from where

- Minecraft versions and Vanilla server: Mojang version manifest (`piston-meta.mojang.com`), sha1 verified.
- Paper, Folia and Velocity: PaperMC Fill v3 API (`fill.papermc.io`), stable builds only, sha256 verified.
- Purpur: `api.purpurmc.org` v2, md5 verified (the only hash Purpur publishes).
- Fabric: `meta.fabricmc.net` + official installer from `maven.fabricmc.net` (sha256). Quilt: `meta.quiltmc.org` + official installer.
- Forge: `files.minecraftforge.net` + installer from `maven.minecraftforge.net` (sha256). NeoForge: `maven.neoforged.net` (sha256).
- Spigot/CraftBukkit: built locally with BuildTools from `hub.spigotmc.org` Jenkins. BuildTools fetches source with git (PortableGit if git is missing) and Maven.
- Java: Eclipse Adoptium Temurin (`api.adoptium.net`), sha256 verified. Private to the app; system Java is never used or changed.
- Plugins and mods: Modrinth API v2 (`api.modrinth.com`, files from `cdn.modrinth.com`), sha512 verified. MiniMOTD, Chunky and LuckPerms only after you confirm.
- Player UUIDs: Mojang profile API (`api.mojang.com`); Bedrock gamertags: GeyserMC API (`api.geysermc.org`).
- Discord: only to the webhook you save; only join, leave and crash text.
- App updates: GitHub Releases of this repository, signature checked before install.

All requests send a `ServerInstance/<version>` User-Agent; JSON answers are cached.

## Packages

| package | why |
|---|---|
| react, react-dom, lucide-react, @fontsource/* | UI, icons, bundled fonts |
| vite, @vitejs/plugin-react, typescript, @types/* | build and type checking |
| @tauri-apps/cli, @tauri-apps/api | desktop shell and IPC |
| @tauri-apps/plugin-dialog | folder picker for the servers folder |
| @tauri-apps/plugin-opener | open the EULA link and a server's folder (validated in Rust) |
| @tauri-apps/plugin-updater | app updates from GitHub Releases |
| vitest | frontend tests |
| oxlint | lint |
| cc (Rust, build only) | compiles the vendored cubiomes C code with clang-cl |
| playwright-core | screenshot scripts and driving the dev app for manual checks (`scripts/cdp.mjs`) |

Rust crates are listed in `src-tauri/Cargo.toml`. The companion stats plugin (`companion-plugin/`) is built with `node scripts/build-companion.mjs` (JDK 17+).

## Release notes

`scripts/release.ps1` copies `RELEASE-NOTES.md` into `latest.json` (`notes`). CubeDock 0.2.2 and later show them in Settings → CubeDock updates as simple Markdown (`src/markdown.ts`): `#` headings, `-`/`*`/`1.` lists, `**bold**`, `*italic*`, `` `code` `` and `[links](https://github.com/makstcraft/CubeDock/...)`. A line like `Changed:` on its own also shows as a heading. Raw HTML is shown as text. Only links under `https://github.com/makstcraft/CubeDock` open (checked again in Rust); other links show their address as text.

Copies older than 0.2.2 show the notes as plain text, exactly as written. So keep notes readable unformatted: use `Label:` lines and `- ` bullets, avoid tables, images and HTML, and use `**bold**` and links sparingly. Keep the file ASCII-only (see the 0.2.0 note in PROGRESS).
