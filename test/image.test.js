import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { createServer } from "../src/server.js";
import { SessionManager } from "../src/sessions.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
  "base64",
);

function setup(extra = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-image-state-"));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omp-image-root-"));
  const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-image-sessions-"));
  const config = loadConfig({
    OMP_REMOTE_STATE_DIR: stateDir,
    OMP_REMOTE_TOKEN: "test-token",
    OMP_REMOTE_ROOTS: root,
    OMP_REMOTE_SESSION_DIR: sessionDir,
    OMP_REMOTE_PORT: "0",
    OMP_REMOTE_TERMINAL: "0",
    OMP_REMOTE_START_TIMEOUT_MS: "3000",
    ...extra,
  });
  return { config, stateDir, root, sessionDir };
}

function fakeAdapter(config) {
  const prompts = [];
  return {
    name: "fake",
    config,
    pty: null,
    prompts,
    async check() {
      return { ok: true, omp: "fake-omp", tmux: "fake-tmux" };
    },
    async listSessions() {
      return [];
    },
    async runOmp() {
      return { stdout: '{"version":1,"hosts":[]}', stderr: "", code: 0 };
    },
    async sessionInUse() {
      return false;
    },
    async sendPrompt(name, text, image) {
      prompts.push({ name, text, ...(image ? { image } : {}) });
    },
  };
}

function seededManager(env) {
  const adapter = fakeAdapter(env.config);
  const manager = new SessionManager(env.config, adapter);
  manager.sessions.set("omp-test", {
    name: "omp-test",
    cwd: env.root,
    createdAt: Date.now(),
    host: null,
  });
  return { adapter, manager };
}

function cleanup(env) {
  fs.rmSync(env.stateDir, { recursive: true, force: true });
  fs.rmSync(env.root, { recursive: true, force: true });
  fs.rmSync(env.sessionDir, { recursive: true, force: true });
}

test("uploadImage saves a PNG and returns its path", async () => {
  const env = setup();
  const { manager } = seededManager(env);
  try {
    const image = await manager.uploadImage("omp-test", PNG, "image/png");
    assert.equal(image.mimeType, "image/png");
    assert.equal(image.bytes, PNG.length);
    assert.ok(image.path.startsWith(path.join(env.stateDir, "uploads", "omp-test")));
    assert.equal(fs.readFileSync(image.path).equals(PNG), true);
  } finally {
    cleanup(env);
  }
});

test("uploadImage rejects non-image bytes", async () => {
  const env = setup();
  const { manager } = seededManager(env);
  try {
    await assert.rejects(
      () => manager.uploadImage("omp-test", Buffer.from("not an image"), "image/png"),
      (error) => error.status === 415 && error.code === "image_type_unsupported",
    );
  } finally {
    cleanup(env);
  }
});

test("prompt passes the uploaded image path to the adapter", async () => {
  const env = setup();
  const { adapter, manager } = seededManager(env);
  try {
    const image = await manager.uploadImage("omp-test", PNG, "image/png");
    const result = await manager.prompt("omp-test", "这是什么", image.path);
    assert.deepEqual(adapter.prompts, [
      { name: "omp-test", text: "这是什么", image: image.path },
    ]);
    assert.equal(result.sent, true);
  } finally {
    cleanup(env);
  }
});

test("prompt allows an image with empty text and uses a default", async () => {
  const env = setup();
  const { adapter, manager } = seededManager(env);
  try {
    const image = await manager.uploadImage("omp-test", PNG, "image/png");
    await manager.prompt("omp-test", "   ", image.path);
    assert.equal(adapter.prompts[0].text, "请看这张图片。");
    assert.equal(adapter.prompts[0].image, image.path);
  } finally {
    cleanup(env);
  }
});

test("prompt rejects an image outside the session upload directory", async () => {
  const env = setup();
  const { manager } = seededManager(env);
  try {
    const outside = path.join(env.root, "outside.png");
    fs.writeFileSync(outside, PNG);
    await assert.rejects(
      () => manager.prompt("omp-test", "hello", outside),
      (error) => error.status === 400 && error.code === "image_invalid",
    );
  } finally {
    cleanup(env);
  }
});

test("prompt rejects a missing image", async () => {
  const env = setup();
  const { manager } = seededManager(env);
  try {
    const missing = path.join(env.stateDir, "uploads", "omp-test", "missing.png");
    await assert.rejects(
      () => manager.prompt("omp-test", "hello", missing),
      (error) => error.status === 400 && error.code === "image_missing",
    );
  } finally {
    cleanup(env);
  }
});

test("POST image route delegates to the manager", async () => {
  const env = setup();
  let received = null;
  const manager = {
    async refresh() {
      return [];
    },
    async uploadImage(name, buffer, contentType) {
      received = { name, bytes: buffer.length, contentType, body: buffer };
      return { path: "/tmp/pic.png", mimeType: "image/png", bytes: buffer.length };
    },
  };
  const app = await createServer(env.config, { adapter: fakeAdapter(env.config), manager });
  const addr = await app.start();
  try {
    const response = await fetch(`http://127.0.0.1:${addr.port}/api/sessions/omp-test/image`, {
      method: "POST",
      headers: {
        authorization: "Bearer test-token",
        "content-type": "image/png",
      },
      body: PNG,
    });
    assert.equal(response.status, 201);
    assert.equal(received.name, "omp-test");
    assert.equal(received.bytes, PNG.length);
    assert.equal(received.contentType, "image/png");
    assert.equal(received.body.equals(PNG), true);
    const body = await response.json();
    assert.deepEqual(body.image, { path: "/tmp/pic.png", mimeType: "image/png", bytes: PNG.length });
  } finally {
    await app.stop();
    cleanup(env);
  }
});

test("POST image route rejects a non-image content type", async () => {
  const env = setup();
  const manager = {
    async refresh() {
      return [];
    },
    async uploadImage() {
      throw new Error("upload should not be called");
    },
  };
  const app = await createServer(env.config, { adapter: fakeAdapter(env.config), manager });
  const addr = await app.start();
  try {
    const response = await fetch(`http://127.0.0.1:${addr.port}/api/sessions/omp-test/image`, {
      method: "POST",
      headers: {
        authorization: "Bearer test-token",
        "content-type": "application/json",
      },
      body: "{}",
    });
    assert.equal(response.status, 415);
    assert.equal((await response.json()).code, "image_content_type");
  } finally {
    await app.stop();
    cleanup(env);
  }
});

test("POST image route enforces the upload limit", async () => {
  const env = setup({ OMP_REMOTE_MAX_UPLOAD: "8" });
  const manager = {
    async refresh() {
      return [];
    },
    async uploadImage() {
      throw new Error("upload should not be called");
    },
  };
  const app = await createServer(env.config, { adapter: fakeAdapter(env.config), manager });
  const addr = await app.start();
  try {
    const response = await fetch(`http://127.0.0.1:${addr.port}/api/sessions/omp-test/image`, {
      method: "POST",
      headers: {
        authorization: "Bearer test-token",
        "content-type": "image/png",
      },
      body: PNG,
    });
    assert.equal(response.status, 413);
    assert.equal((await response.json()).code, "body_too_large");
  } finally {
    await app.stop();
    cleanup(env);
  }
});
