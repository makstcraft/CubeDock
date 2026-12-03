# Privacy

CubeDock is a desktop app. It has no account, no sign-in, no analytics and no advertising. The people who make CubeDock do not run a server that receives your data.

## What CubeDock keeps on your PC

- **Settings, Java runtimes, caches and logs** in `%LOCALAPPDATA%\ServerInstance` (the folder keeps the app's earlier name so existing data keeps working).
- **Servers, worlds, backups and their settings** in `%USERPROFILE%\ServerInstance`, or the folder you chose in Settings.
- **Map pictures and item pictures** it draws, in its cache folder. Item pictures are read from your own Minecraft Java install and never leave your PC.
- **Window size and position**, and the WebView2 browser data Windows uses to show the app.

Your Minecraft servers keep their own files too (player data, logs, whitelists, ban lists). They stay in each server's folder.

Uninstalling CubeDock keeps all of the above. Delete those folders yourself if you don't need them.

## What CubeDock contacts, and why

CubeDock only contacts these services, over HTTPS, and sends a `CubeDock/<version>` User-Agent. Each service has its own privacy policy and sees your IP address, as any website does.

| Service | When | What is sent |
|---|---|---|
| GitHub (`github.com`) | When CubeDock starts and when you click Check for updates | A request for the latest version file. Downloads the update only when you click Update. |
| Mojang (`piston-meta.mojang.com`, `piston-data.mojang.com`) | When you create or update a vanilla server | Requests for version lists and the server file. |
| Mojang (`api.mojang.com`) | When you add a Java player by name (whitelist, roles, bans) | The player name you typed. |
| GeyserMC (`api.geysermc.org`) | When you add a Bedrock player by gamertag | The gamertag you typed. |
| Eclipse Adoptium (`api.adoptium.net`, `github.com`) | When a server needs a Java version you don't have | A request for the Java download. |
| Server software sites (PaperMC, Purpur, Fabric, Quilt, Forge, NeoForge, SpigotMC) | When you create or update a server with that software | Requests for version lists and files. |
| SpigotMC BuildTools | When you create a Spigot or CraftBukkit server | BuildTools runs on your PC and downloads its own sources from SpigotMC and Mojang. |
| Modrinth (`api.modrinth.com`, `cdn.modrinth.com`) | When you search, add or update plugins and mods, or show their icons | Your search words, the server's game version and loader, and file hashes of installed mods to find updates. |
| ipify (`api.ipify.org`) | Only when you click to find your public IP on the Connect screen | A plain request. ipify sees your IP address, which is what it reports back. CubeDock keeps the answer in memory for 10 minutes and never saves it. |

## What CubeDock never sends

- Your worlds, world seeds, backups, server files or logs.
- Your players' data, chat or IP addresses.
- Your public or local IP address to anyone except ipify, as described above.
- Anything about how you use the app. There is no telemetry and no crash reporting to the makers.

Links you click (for example the Minecraft EULA) open in your web browser.

## Your Minecraft servers

The servers you run are yours. If other people join them, you decide what you collect and you are responsible for it. Minecraft servers log player names, IP addresses and chat by default.

## Changes

If CubeDock starts contacting a new service, this page and the release notes will say so.

Questions: open an issue at https://github.com/makstcraft/CubeDock/issues
