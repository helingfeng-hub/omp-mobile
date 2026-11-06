import fs from "node:fs";
import path from "node:path";

const HEAD_BYTES = 8 * 1024;

export function readHead(file, bytes = HEAD_BYTES) {
  const descriptor = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const read = fs.readSync(descriptor, buffer, 0, bytes, 0);
    return buffer.subarray(0, read).toString("utf8");
  } finally {
    fs.closeSync(descriptor);
  }
}

export function messageText(value) {
  const message = value?.message && typeof value.message === "object" ? value.message : value;
  const role = message?.role ?? value?.role;
  if (role !== "user") return "";
  const content = message?.content ?? value?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join(" ");
}

export function collapse(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

// Session files start with a short header: session id, parent, title, cwd and
// the first user-visible message. `stopOnFallback` keeps the original reader's
// habit of stopping as soon as a fallback exists.
export function parseMeta(text, { stopOnFallback = false } = {}) {
  let id = "";
  let parent = null;
  let title = "";
  let cwd = "";
  let fallback = "";
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    if (value.type === "title" && typeof value.title === "string") title = value.title.trim();
    if (value.type === "session" && typeof value.id === "string") {
      id = value.id;
      parent = typeof value.parentSession === "string" ? value.parentSession : null;
      cwd = typeof value.cwd === "string" ? value.cwd : "";
    }
    if (!fallback) {
      if (
        value.type === "custom_message"
        && value.display !== false
        && typeof value.content === "string"
      ) {
        fallback = value.content;
      } else if (value.type === "message") {
        fallback = messageText(value);
      }
    }
    if (title && id) break;
    if (stopOnFallback && fallback && id) break;
  }
  return { id, parent, title, cwd, fallback: collapse(fallback) };
}

export function listSessionFiles(dir, depth = 0) {
  if (depth > 2) return [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSessionFiles(full, depth + 1));
    } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      files.push(full);
    }
  }
  return files;
}
