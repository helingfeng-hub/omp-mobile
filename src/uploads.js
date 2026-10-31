import fs from "node:fs";
import path from "node:path";
import { AppError, randomId } from "./util.js";

export const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

const TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buffer[0] === 0x89
    && buffer[1] === 0x50
    && buffer[2] === 0x4e
    && buffer[3] === 0x47
    && buffer[4] === 0x0d
    && buffer[5] === 0x0a
    && buffer[6] === 0x1a
    && buffer[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    buffer.toString("ascii", 0, 4) === "RIFF"
    && buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export function imageExtension(mimeType) {
  return TYPES[mimeType] || null;
}

export function saveUpload(uploadDir, sessionName, buffer, declaredType = "") {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new AppError("图片为空", 400, "image_empty");
  }
  const detected = detectImageType(buffer);
  if (!detected) {
    throw new AppError("不支持的图片格式，只接受 JPEG、PNG、WebP", 415, "image_type_unsupported");
  }
  const declared = String(declaredType || "").trim().toLowerCase();
  if (declared && declared !== detected) {
    throw new AppError("图片类型与内容不一致", 415, "image_type_mismatch");
  }
  const dir = path.join(uploadDir, sessionName);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${randomId(16)}.${imageExtension(detected)}`);
  fs.writeFileSync(file, buffer, { mode: 0o600 });
  return { path: file, mimeType: detected, bytes: buffer.length };
}

export function isUploadPath(uploadDir, sessionName, filePath) {
  const base = path.resolve(uploadDir, String(sessionName || ""));
  const resolved = path.resolve(String(filePath || ""));
  const relative = path.relative(base, resolved);
  return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative);
}

export function pruneUploads(uploadDir, now = Date.now(), maxAgeMs = UPLOAD_TTL_MS) {
  const cutoff = now - maxAgeMs;
  let removed = 0;
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        try {
          fs.rmdirSync(full);
        } catch {
          // Keep non-empty directories.
        }
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const stat = fs.statSync(full);
        if (stat.mtimeMs < cutoff) {
          fs.rmSync(full, { force: true });
          removed += 1;
        }
      } catch {
        // A file that disappears mid-scan is already gone.
      }
    }
  };
  walk(uploadDir);
  return removed;
}
