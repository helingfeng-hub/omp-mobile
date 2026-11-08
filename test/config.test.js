import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { createServer } from "../src/server.js";

function fakeAdapter(config) {
  return {
    name: "fake",
    config,
    pty: null,
    terminalUnavailable: "disabled in test",
    async check() {
      return { ok: true, omp: "fake-omp", tmux: "fake-tmux" };
    },
    async listSessions() {
      return [];
    },
    async runOmp() {
      return { stdout: '{"version":1,"hosts":[]}', stderr: "", code: 0 };
    },
    async validateCwd(cwd) {
      return String(cwd);
    },
    async hasSession() {
      return false;
    },
    async startSession() {},
    async killSession() {},
    async capture() {
      return "fake pane";
    },
  };
}

function temporaryConfig(env = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-mobile-config-"));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omp-mobile-root-"));
  const config = loadConfig({
    OMP_REMOTE_STATE_DIR: stateDir,
    OMP_REMOTE_TOKEN: "test-token",
    OMP_REMOTE_ROOTS: root,
    OMP_REMOTE_PORT: "0",
    OMP_REMOTE_TERMINAL: "0",
    OMP_REMOTE_START_TIMEOUT_MS: "50",
    ...env,
  });
  return { config, stateDir, root };
}

async function withServer(config, run) {
  const restarts = [];
  const app = await createServer(config, {
    adapter: fakeAdapter(config),
    restart: () => restarts.push(Date.now()),
  });
  const addr = await app.start();
  try {
    await run({ base: `http://127.0.0.1:${addr.port}`, restarts });
  } finally {
    await app.stop();
  }
}

const headers = { authorization: "Bearer test-token" };

test("GET /api/config reports values and sources without the token", async () => {
  const { config, stateDir, root } = temporaryConfig({ OMP_REMOTE_NAME: "test-host" });
  await withServer(config, async ({ base }) => {
    const response = await fetch(`${base}/api/config`, { headers });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.values.displayName, "test-host");
    assert.equal(body.values.adapter, config.adapterKind);
    assert.deepEqual(body.values.roots, [root]);
    assert.equal(body.values.terminal, false);
    assert.equal(body.sources.displayName, "env");
    assert.equal(body.sources.port, "env");
    assert.equal(body.hasDeepseekApiKey, false);
    assert.equal(JSON.stringify(body).includes("test-token"), false);
  });
});

test("PUT /api/config writes config.json and takes effect after reload", async () => {
  const { config, stateDir, root } = temporaryConfig();
  await withServer(config, async ({ base }) => {
    const response = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        displayName: "手机改的主机",
        roots: [root],
        terminal: true,
        startTimeoutMs: 45_000,
        deepseekApiKey: "sk-test",
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.restartRequired, true);
    assert.deepEqual(body.saved.sort(), ["deepseekApiKey", "displayName", "roots", "startTimeoutMs", "terminal"]);
    assert.deepEqual(body.ignoredByEnv, ["roots", "terminal", "startTimeoutMs"]);
  });

  const saved = JSON.parse(fs.readFileSync(path.join(stateDir, "config.json"), "utf8"));
  assert.equal(saved.displayName, "手机改的主机");
  assert.equal(saved.startTimeoutMs, 45_000);
  assert.equal(saved.deepseekApiKey, "sk-test");

  const reloaded = loadConfig({ OMP_REMOTE_STATE_DIR: stateDir, OMP_REMOTE_TOKEN: "test-token" });
  assert.equal(reloaded.displayName, "手机改的主机");
  assert.equal(reloaded.startTimeoutMs, 45_000);
  assert.equal(reloaded.deepseekApiKey, "sk-test");
  assert.equal(reloaded.terminalEnabled, true);
  assert.equal(reloaded.sources.displayName, "file");
  assert.equal(reloaded.sources.roots, "file");
});

test("PUT /api/config rejects unknown keys and invalid values", async () => {
  const { config } = temporaryConfig();
  await withServer(config, async ({ base }) => {
    const unknown = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ token: "hijack" }),
    });
    assert.equal(unknown.status, 400);
    assert.equal((await unknown.json()).code, "config_field_unknown");

    const badPort = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ port: 70000 }),
    });
    assert.equal(badPort.status, 400);
    assert.equal((await badPort.json()).code, "config_value_invalid");

    const emptyRoots = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ roots: [] }),
    });
    assert.equal(emptyRoots.status, 400);
    assert.equal((await emptyRoots.json()).code, "config_value_invalid");
  });
});

test("PUT /api/config updates one sessionEnv name without dropping the other", async () => {
  const { config, stateDir } = temporaryConfig();
  fs.writeFileSync(
    path.join(stateDir, "config.json"),
    JSON.stringify({ sessionEnv: { OMP_PROFILE: "old", PI_CODING_AGENT_DIR: "/tmp/agent" } }),
  );
  await withServer(config, async ({ base }) => {
    const update = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ sessionEnv: { OMP_PROFILE: "new" } }),
    });
    assert.equal(update.status, 200);
  });
  let saved = JSON.parse(fs.readFileSync(path.join(stateDir, "config.json"), "utf8"));
  assert.deepEqual(saved.sessionEnv, {
    OMP_PROFILE: "new",
    PI_CODING_AGENT_DIR: "/tmp/agent",
  });

  await withServer(config, async ({ base }) => {
    const clear = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ sessionEnv: { OMP_PROFILE: "" } }),
    });
    assert.equal(clear.status, 200);
  });
  saved = JSON.parse(fs.readFileSync(path.join(stateDir, "config.json"), "utf8"));
  assert.deepEqual(saved.sessionEnv, { PI_CODING_AGENT_DIR: "/tmp/agent" });
});

test("roots containing a comma survive a reload", async () => {
  const { config, stateDir } = temporaryConfig();
  const unusual = "/tmp/omp,root";
  await withServer(config, async ({ base }) => {
    const response = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ roots: [unusual] }),
    });
    assert.equal(response.status, 200);
  });
  const reloaded = loadConfig({ OMP_REMOTE_STATE_DIR: stateDir, OMP_REMOTE_TOKEN: "test-token" });
  assert.deepEqual(reloaded.roots, [unusual]);
});

test("PUT /api/config rejects a zero exchange rate", async () => {
  const { config } = temporaryConfig();
  await withServer(config, async ({ base }) => {
    const response = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ usdCnyRate: 0 }),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "config_value_invalid");
  });
});

test("PUT /api/config keeps a malformed config.json untouched", async () => {
  const { config, stateDir } = temporaryConfig();
  const file = path.join(stateDir, "config.json");
  fs.writeFileSync(file, "{ broken,");
  await withServer(config, async ({ base }) => {
    const response = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ displayName: "新主机" }),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "config_file_invalid");
  });
  assert.equal(fs.readFileSync(file, "utf8"), "{ broken,");
});

test("sessionEnv sources are tracked per name", async () => {
  const { config } = temporaryConfig({ OMP_PROFILE: "env-profile", DEEPSEEK_API_KEY: "sk-env" });
  await withServer(config, async ({ base }) => {
    const response = await fetch(`${base}/api/config`, { headers });
    const body = await response.json();
    assert.equal(body.sources["sessionEnv.OMP_PROFILE"], "env");
    assert.equal(body.sources["sessionEnv.PI_CODING_AGENT_DIR"], "default");
    assert.equal(body.sources.deepseekApiKey, "env");
    assert.equal(body.hasDeepseekApiKey, true);
    assert.equal(JSON.stringify(body).includes("sk-env"), false);

    const update = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ sessionEnv: { OMP_PROFILE: "x", PI_CODING_AGENT_DIR: "/tmp/agent" } }),
    });
    assert.equal(update.status, 200);
    assert.deepEqual((await update.json()).ignoredByEnv, ["sessionEnv.OMP_PROFILE"]);
  });
});

test("POST /api/config/restart needs confirmation", async () => {
  const { config } = temporaryConfig();
  await withServer(config, async ({ base, restarts }) => {
    const denied = await fetch(`${base}/api/config/restart`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(denied.status, 400);
    assert.equal((await denied.json()).code, "confirm_required");
    assert.equal(restarts.length, 0);

    const accepted = await fetch(`${base}/api/config/restart`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).restarting, true);
    assert.equal(restarts.length, 1);
  });
});
