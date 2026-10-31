import path from "node:path";
import { normalizeRoots } from "./util.js";

export function wslUncPath(distro, posixPath) {
  const name = String(distro || "").trim();
  const parts = String(posixPath || "")
    .trim()
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean);
  if (!name || parts.length === 0) return "";
  return `\\\\wsl$\\${name}\\${parts.join("\\")}`;
}

export function applyWslDefaults(config, { home, root, omp } = {}) {
  const normalizedHome = typeof home === "string" && home.startsWith("/")
    ? path.posix.resolve(home)
    : "";
  if (!normalizedHome) return false;
  const normalizedRoot = typeof root === "string" && root.startsWith("/")
    ? path.posix.resolve(root)
    : normalizedHome;

  let changed = false;
  if (!config.rootsExplicit) {
    config.roots = normalizeRoots([normalizedRoot], path.posix);
    changed = true;
  }
  if (!config.ompBinExplicit && omp) {
    config.ompBin = String(omp);
    changed = true;
  }
  if (!config.sessionDirExplicit && config.wslDistro) {
    config.sessionDir = wslUncPath(
      config.wslDistro,
      `${normalizedHome}/.omp/agent/sessions`,
    );
    changed = true;
  }
  return changed;
}
