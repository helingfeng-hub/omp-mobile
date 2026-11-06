import fs from "node:fs";
import path from "node:path";
import { listSessionFiles, parseMeta, readHead } from "./session-meta.js";

const CACHE_MS = 5_000;

function cleanFallback(text) {
  return String(text || "").slice(0, 32);
}

export function createSessionTitleReader(dir) {
  let cache = { at: 0, byId: new Map(), children: new Map() };

  function load() {
    const now = Date.now();
    if (now - cache.at < CACHE_MS) return cache;
    const byId = new Map();
    const children = new Map();
    for (const file of listSessionFiles(dir)) {
      let stat;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      const meta = parseMeta(readHead(file));
      if (!meta.id) continue;
      const entry = { ...meta, mtime: stat.mtimeMs };
      byId.set(meta.id, entry);
      if (meta.parent) {
        const list = children.get(meta.parent) ?? [];
        list.push(entry);
        children.set(meta.parent, list);
      }
    }
    cache = { at: now, byId, children };
    return cache;
  }

  function titleFor(sessionId, seen = new Set()) {
    const id = String(sessionId || "").trim();
    if (!id || !dir || seen.has(id)) return null;
    seen.add(id);
    const { byId, children } = load();
    const own = byId.get(id);
    if (own?.title) return own.title;
    const descendants = [...(children.get(id) ?? [])].sort((a, b) => b.mtime - a.mtime);
    for (const child of descendants) {
      if (child.title) return child.title;
      const nested = titleFor(child.id, seen);
      if (nested) return nested;
    }
    return own?.fallback || null;
  }

  return titleFor;
}
