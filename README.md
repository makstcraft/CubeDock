<p align="center"><img src="docs/banner.svg" alt="CubeDock — Host and manage Minecraft servers on your PC" width="680"></p>

<p align="center">CubeDock lets you create and run your own Minecraft Java server on your Windows PC, without typing commands or learning about Java.</p>

<p align="center"><a href="https://github.com/makstcraft/CubeDock/releases/latest/download/CubeDock-Setup.exe"><b>⬇ Download CubeDock for Windows</b></a><br><sub>Windows 10 and 11 · free · <a href="https://github.com/makstcraft/CubeDock/releases/latest">release notes</a></sub></p>

## Screenshots

<img src="docs/screenshots/1-home.png" alt="All servers: one server running, with players, address, TPS, memory and disk" width="49%"> <img src="docs/screenshots/2-create.png" alt="Creating a server: step 1 asks who is playing and suggests choices" width="49%">
<img src="docs/screenshots/3-overview.png" alt="A running server: health readings and its live console" width="49%"> <img src="docs/screenshots/4-plugins.png" alt="Plugins and mods installed on a server, each with an on and off switch" width="49%">
<img src="docs/screenshots/5-worlds.png" alt="Worlds: the world seed and pre-generating terrain ahead of time" width="49%"> <img src="docs/screenshots/7-map.png" alt="World map: a top-down view of the explored world" width="49%">
<img src="docs/screenshots/6-connect.png" alt="How friends join: this PC, same Wi-Fi and internet options, with tunnel and custom domain marked not available yet" width="49%">

## What it does

- **Create a server in a few steps.** Pick who is playing and what you want. CubeDock downloads the right server software and Java for you. Supports Vanilla, Paper, Purpur, Folia, Fabric, Quilt, Forge, NeoForge, Spigot, CraftBukkit and Velocity.
- **Start, stop and watch it.** See how smoothly it runs (TPS), memory, disk and who is online, and use the live console with command suggestions. If a server's Java goes missing, Start offers to download it again. If the Minecraft EULA isn't accepted yet, Start lets you read and accept it.
- **Plugins and mods** from Modrinth, checked before they install, with an automatic backup first.
- **Backups and worlds.** Scheduled backups, one-click restore, several worlds per server, and world pre-generation.
- **Safe updates** of your server software, with a backup and an Undo.
- **Optimise server.** Adds well-known server-side performance mods (Fabric, Quilt, Forge, NeoForge) and suggests memory for your player limit and PC. Friends don't need to install anything. Settings that change gameplay stay off unless you tick them. Backup first, and Undo removes only what it added.
- **World map.** See your world from above (Overworld, Nether, End), where players are, their health and inventory, and teleport or message them. A seed map predicts biomes, villages, strongholds and more from the world's seed, clearly marked as predictions. Nothing is shared; the map stays on your PC.
- **How friends join.** Shows the address for this PC, for people on your Wi-Fi, and your public internet address (hidden until you reveal it, with a warning), plus an invite you can copy with the version and any mods friends need.
- **Never lose progress by accident.** Servers are saved and stopped properly when you quit, sign out of Windows or update CubeDock.

**Playing with friends:** CubeDock shows the addresses for this PC, your Wi-Fi and the internet. For friends over the internet you still need to forward the server's port on your router yourself; CubeDock can't open router ports, add firewall rules, or set up a domain or tunnel yet. Bedrock (phone and console) players can't join yet. That is planned.

## Quick start

1. Download **CubeDock-Setup.exe** above and open it. No admin rights needed.
2. Open CubeDock and click **Create your first server**.
3. Answer the questions, read and accept the Minecraft EULA, then click **Create server**.
4. Click **Start**, open Minecraft Java Edition, choose Multiplayer and join the address CubeDock shows (like `localhost:25565`).

## Windows requirements and install help

- Windows 10 or Windows 11, 64-bit. About 8 GB of RAM or more is best; each server uses 2–6 GB.
- An internet connection during install (for Microsoft WebView2 if your PC needs it) and when creating a server. Offline install is not supported.
- CubeDock installs for your Windows account only, in `%LOCALAPPDATA%\CubeDock`. It appears in Start and in **Settings › Apps › Installed apps**.
- **"Windows protected your PC" warning:** CubeDock is new and not signed with a paid code-signing certificate, so Microsoft SmartScreen doesn't know it yet. If you downloaded it from this page, click **More info**, check the app name says CubeDock-Setup.exe, then **Run anyway**. Don't turn off SmartScreen or your antivirus. You can compare the file's SHA-256 with `SHA256SUMS.txt` on the release page.
- **Updates:** CubeDock checks for a new version when it starts and in Settings. It only installs when you click **Update**, after saving and stopping your servers.
- **Uninstall** from Installed apps. Your servers, worlds and backups (in `%USERPROFILE%\ServerInstance`) and settings are always kept. Delete those folders yourself if you don't need them.

CubeDock is not an official Minecraft product and is not approved by or associated with Mojang or Microsoft.

## More

- [Developer guide](DEVELOPING.md): building from source, checks, releases and what CubeDock downloads.
- Licence: [MIT](LICENSE). Third-party software included in the app: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
