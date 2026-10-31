import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  detectImageType,
  isUploadPath,
  pruneUploads,
  saveUpload,
} from "../src/uploads.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
  "base64",
);
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
]);
const WEBP = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from("WEBPVP8 "),
  Buffer.alloc(4),
]);

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "omp-upload-"));
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

test("detectImageType recognizes JPEG, PNG, WebP and rejects text", () => {
  assert.equal(detectImageType(JPEG), "image/jpeg");
  assert.equal(detectImageType(PNG), "image/png");
  assert.equal(detectImageType(WEBP), "image/webp");
  assert.equal(detectImageType(Buffer.from("hello world, not an image")), null);
});

test("saveUpload writes the image under the session directory", () => {
  const dir = tempDir();
  try {
    const saved = saveUpload(dir, "omp-test", PNG, "image/png");
    assert.equal(saved.mimeType, "image/png");
    assert.equal(saved.bytes, PNG.length);
    assert.equal(path.dirname(saved.path), path.join(dir, "omp-test"));
    assert.equal(path.extname(saved.path), ".png");
    assert.equal(fs.readFileSync(saved.path).equals(PNG), true);
  } finally {
    cleanup(dir);
  }
});

test("saveUpload rejects a mismatched declared type", () => {
  const dir = tempDir();
  try {
    assert.throws(
      () => saveUpload(dir, "omp-test", PNG, "image/jpeg"),
      (error) => error.status === 415 && error.code === "image_type_mismatch",
    );
  } finally {
    cleanup(dir);
  }
});

test("saveUpload rejects unsupported bytes", () => {
  const dir = tempDir();
  try {
    assert.throws(
      () => saveUpload(dir, "omp-test", Buffer.from("not an image at all"), "image/png"),
      (error) => error.status === 415 && error.code === "image_type_unsupported",
    );
  } finally {
    cleanup(dir);
  }
});

test("isUploadPath only accepts files in the session upload directory", () => {
  const dir = tempDir();
  try {
    const saved = saveUpload(dir, "omp-test", PNG, "image/png");
    assert.equal(isUploadPath(dir, "omp-test", saved.path), true);
    assert.equal(isUploadPath(dir, "omp-other", saved.path), false);
    assert.equal(
      isUploadPath(dir, "omp-test", path.join(dir, "omp-test", "..", "omp-other", "x.png")),
      false,
    );
    assert.equal(isUploadPath(dir, "omp-test", "/etc/passwd"), false);
  } finally {
    cleanup(dir);
  }
});

test("pruneUploads removes files older than the TTL", () => {
  const dir = tempDir();
  try {
    const old = saveUpload(dir, "omp-test", PNG, "image/png");
    const fresh = saveUpload(dir, "omp-test", PNG, "image/png");
    const oldTime = new Date(Date.now() - 48 * 60 * 60 * 1000);
    fs.utimesSync(old.path, oldTime, oldTime);
    const removed = pruneUploads(dir, Date.now(), 24 * 60 * 60 * 1000);
    assert.equal(removed, 1);
    assert.equal(fs.existsSync(old.path), false);
    assert.equal(fs.existsSync(fresh.path), true);
  } finally {
    cleanup(dir);
  }
});
