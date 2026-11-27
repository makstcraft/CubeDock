// A plugin's or mod's own icon (Modrinth, or the one inside its JAR), with a plain fallback.
// Never guessed from the name. Loaded once per item and cached; the backend caches on disk.
import { useEffect, useState } from "react";
import { Package } from "lucide-react";
import { api3 } from "../api";

const memo = new Map<string, Promise<string | null>>();
function load(key: string, f: () => Promise<string | null>) {
  if (!memo.has(key)) memo.set(key, f().catch(() => { memo.delete(key); return null; }));
  return memo.get(key)!;
}

export function ModIcon({ serverId, iconUrl, projectId, fileName, size = 32 }: { serverId: string; iconUrl?: string | null; projectId?: string | null; fileName?: string; size?: number }) {
  const key = iconUrl ? `u:${iconUrl}` : projectId ? `p:${projectId}` : `f:${serverId}:${fileName}`;
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true; setSrc(null);
    if (!iconUrl && !projectId && !fileName) return;
    load(key, () => api3.modIcon(serverId, iconUrl ?? null, iconUrl ? null : projectId ?? null, iconUrl ? null : fileName ?? null)).then((d) => { if (alive) setSrc(d); });
    return () => { alive = false; };
  }, [key, serverId, iconUrl, projectId, fileName]);
  return (
    <span className="modicon" style={{ width: size, height: size }} aria-hidden>
      {src ? <img src={src} alt="" width={size} height={size} draggable={false} /> : <Package size={Math.round(size * 0.55)} />}
    </span>
  );
}
