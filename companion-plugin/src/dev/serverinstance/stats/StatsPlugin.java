package dev.serverinstance.stats;

import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.OfflinePlayer;
import org.bukkit.Statistic;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.command.TabCompleter;
import org.bukkit.entity.Player;
import org.bukkit.plugin.java.JavaPlugin;

import java.util.ArrayList;
import java.util.List;

/**
 * CubeDock companion: /stats shows a player's own Minecraft statistics, and /stats <player>
 * shows another player's unless the owner turned that off (config: allow-view-others).
 * Only Minecraft's own statistics are read. No IP addresses, locations or other private data.
 */
public final class StatsPlugin extends JavaPlugin implements TabCompleter {

    // Legacy colour codes work on every Bukkit-based server and need no extra API.
    private static final String GOLD = "§6", GRAY = "§7", WHITE = "§f", RED = "§c";

    @Override
    public void onEnable() {
        saveDefaultConfig();
        if (getCommand("stats") != null) getCommand("stats").setTabCompleter(this);
    }

    private boolean allowOthers() {
        return getConfig().getBoolean("allow-view-others", true);
    }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        // CubeDock edits config.yml; read it again so the owner's switch applies at once.
        reloadConfig();
        OfflinePlayer target;
        if (args.length == 0) {
            if (!(sender instanceof Player)) {
                sender.sendMessage("Use /" + label + " <player> from the console.");
                return true;
            }
            target = (Player) sender;
        } else if (args.length == 1) {
            boolean self = sender instanceof Player && ((Player) sender).getName().equalsIgnoreCase(args[0]);
            if (!self && sender instanceof Player && !allowOthers()) {
                sender.sendMessage(RED + "Viewing other players' stats is turned off on this server.");
                return true;
            }
            target = find(args[0]);
            if (target == null) {
                sender.sendMessage(RED + "No player called " + clean(args[0]) + " has played here.");
                return true;
            }
        } else {
            sender.sendMessage("Usage: /" + label + (allowOthers() ? " [player]" : ""));
            return true;
        }
        show(sender, target);
        return true;
    }

    private static String clean(String s) {
        return s.replaceAll("[^A-Za-z0-9_]", "");
    }

    private OfflinePlayer find(String name) {
        Player online = Bukkit.getPlayerExact(name);
        if (online != null) return online;
        for (OfflinePlayer p : Bukkit.getOfflinePlayers()) {
            if (p.getName() != null && p.getName().equalsIgnoreCase(name)) return p;
        }
        return null;
    }

    private static long stat(OfflinePlayer p, Statistic s) {
        try {
            return p.getStatistic(s);
        } catch (RuntimeException e) {
            return -1; // not available for this player or version
        }
    }

    private static long mined(OfflinePlayer p) {
        long total = 0;
        boolean any = false;
        for (Material m : Material.values()) {
            if (!m.isBlock() || m.isLegacy()) continue;
            try {
                total += p.getStatistic(Statistic.MINE_BLOCK, m);
                any = true;
            } catch (RuntimeException ignored) {
                // some materials have no statistic
            }
        }
        return any ? total : -1;
    }

    private static String fmtTime(long ticks) {
        if (ticks < 0) return "not available";
        long min = ticks / 20 / 60;
        return min >= 60 ? (min / 60) + " h " + (min % 60) + " min" : min + " min";
    }

    private static String fmtNum(long v) {
        return v < 0 ? "not available" : String.format("%,d", v);
    }

    private static String fmtDist(long cm) {
        if (cm < 0) return "not available";
        return cm >= 100_000 ? String.format("%.1f km", cm / 100_000.0) : (cm / 100) + " m";
    }

    private void show(CommandSender to, OfflinePlayer p) {
        long dist = 0;
        boolean distOk = false;
        for (Statistic s : new Statistic[]{Statistic.WALK_ONE_CM, Statistic.SPRINT_ONE_CM, Statistic.CROUCH_ONE_CM, Statistic.SWIM_ONE_CM,
                Statistic.FLY_ONE_CM, Statistic.AVIATE_ONE_CM, Statistic.BOAT_ONE_CM, Statistic.HORSE_ONE_CM, Statistic.MINECART_ONE_CM}) {
            long v = stat(p, s);
            if (v >= 0) { dist += v; distOk = true; }
        }
        to.sendMessage(GOLD + "Stats for " + p.getName());
        to.sendMessage(GRAY + " Play time: " + WHITE + fmtTime(stat(p, Statistic.PLAY_ONE_MINUTE)));
        to.sendMessage(GRAY + " Deaths: " + WHITE + fmtNum(stat(p, Statistic.DEATHS)));
        to.sendMessage(GRAY + " Mobs killed: " + WHITE + fmtNum(stat(p, Statistic.MOB_KILLS)));
        to.sendMessage(GRAY + " Players killed: " + WHITE + fmtNum(stat(p, Statistic.PLAYER_KILLS)));
        to.sendMessage(GRAY + " Blocks mined: " + WHITE + fmtNum(mined(p)));
        to.sendMessage(GRAY + " Distance travelled: " + WHITE + fmtDist(distOk ? dist : -1));
    }

    @Override
    public List<String> onTabComplete(CommandSender sender, Command command, String alias, String[] args) {
        List<String> out = new ArrayList<>();
        if (args.length == 1 && (allowOthers() || !(sender instanceof Player))) {
            for (Player p : Bukkit.getOnlinePlayers()) {
                if (p.getName().toLowerCase().startsWith(args[0].toLowerCase())) out.add(p.getName());
            }
        }
        return out;
    }
}
