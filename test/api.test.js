import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { createServer } from "../src/server.js";

function temporaryConfig() {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-mobile-test-"));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omp-mobile-root-"));
  const config = loadConfig(
    {
      OMP_REMOTE_STATE_DIR: stateDir,
      OMP_REMOTE_TOKEN: "test-token",
      OMP_REMOTE_ROOTS: root,
      OMP_REMOTE_PORT: "0",
      OMP_REMOTE_TERMINAL: "0",
      OMP_REMOTE_START_TIMEOUT_MS: "50",
    },
    {},
  );
  return { config, stateDir, root };
}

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

test("API requires a token and serves the PWA shell", async () => {
  const { config, stateDir, root } = temporaryConfig();
  const adapter = fakeAdapter(config);
  const app = await createServer(config, { adapter });
  const addr = await app.start();
  const base = `http://127.0.0.1:${addr.port}`;
  const headers = { authorization: "Bearer test-token" };
  try {
    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 200);

    const unauthorized = await fetch(`${base}/api/state`);
    assert.equal(unauthorized.status, 401);

    const stateResponse = await fetch(`${base}/api/state`, { headers });
    assert.equal(stateResponse.status, 200);
    const state = await stateResponse.json();
    assert.equal(state.adapter, "fake");
    assert.deepEqual(state.sessions, []);
    assert.equal(state.activeSession, null);
    assert.equal(state.terminal, false);

    const index = await fetch(`${base}/`);
    assert.equal(index.status, 200);
    assert.match(await index.text(), /<title>omp 会话<\/title>/);
    assert.match(index.headers.get("content-security-policy"), /default-src 'self'/);

    const traversal = await fetch(`${base}/..%2F..%2Fetc%2Fpasswd`);
    assert.equal(traversal.status, 403);

    const ticket = await fetch(`${base}/api/terminal/ticket`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ cwd: root }),
    });
    assert.equal(ticket.status, 403);

    const start = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ cwd: root }),
    });
    assert.equal(start.status, 504);
    const startBody = await start.json();
    assert.equal(startBody.code, "collab_timeout");
  } finally {
    await app.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("session start timeout surfaces the relay failure from the pane", async () => {
  const { config, stateDir, root } = temporaryConfig();
  const adapter = {
    ...fakeAdapter(config),
    async capture() {
      return "  omp starting\n Collab auto-start failed: timed out connecting to relay\n";
    },
  };
  const app = await createServer(config, { adapter });
  const addr = await app.start();
  const headers = { authorization: "Bearer test-token", "content-type": "application/json" };
  try {
    const start = await fetch(`http://127.0.0.1:${addr.port}/api/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ cwd: root }),
    });
    assert.equal(start.status, 504);
    const body = await start.json();
    assert.equal(body.code, "collab_timeout");
    assert.match(body.error, /--- relay error ---\nCollab auto-start failed: timed out connecting to relay/);
  } finally {
    await app.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("session start timeout without a relay failure keeps the existing message", async () => {
  const { config, stateDir, root } = temporaryConfig();
  const adapter = fakeAdapter(config);
  const app = await createServer(config, { adapter });
  const addr = await app.start();
  const headers = { authorization: "Bearer test-token", "content-type": "application/json" };
  try {
    const start = await fetch(`http://127.0.0.1:${addr.port}/api/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ cwd: root }),
    });
    assert.equal(start.status, 504);
    const body = await start.json();
    assert.match(body.error, /^omp started but no collab host appeared within \d+s\n--- tmux output ---\nfake pane$/);
    assert.doesNotMatch(body.error, /--- relay error ---/);
  } finally {
    await app.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("monitor endpoint returns the last item for notifications", async () => {
  const { config, stateDir, root } = temporaryConfig();
  const adapter = fakeAdapter(config);
  const manager = {
    async refresh() {
      return [];
    },
    async monitor(name) {
      return {
        name,
        title: "自动标题",
        sessionId: "session-id",
        busy: false,
        inputRequired: false,
        relayConnected: true,
        updatedAt: 1793235000000,
        version: "1:2:item",
        last: { kind: "assistant", text: "输出完成", ts: "2026-10-29T08:50:00.000Z", id: "item", name: "" },
      };
    },
  };
  const app = await createServer(config, { adapter, manager });
  const addr = await app.start();
  const base = `http://127.0.0.1:${addr.port}`;
  const headers = { authorization: "Bearer test-token" };
  try {
    const unauthorized = await fetch(`${base}/api/monitor?session=omp-test`);
    assert.equal(unauthorized.status, 401);

    const response = await fetch(`${base}/api/monitor?session=omp-test`, { headers });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.title, "自动标题");
    assert.equal(body.last.kind, "assistant");
    assert.equal(body.last.text, "输出完成");
  } finally {
    await app.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("delete session route stops the selected session", async () => {
  const { config, stateDir, root } = temporaryConfig();
  const adapter = fakeAdapter(config);
  let stopped = null;
  const manager = {
    async refresh() {
      return [];
    },
    async stop(name) {
      stopped = name;
      return { stopped: true, name };
    },
  };
  const app = await createServer(config, { adapter, manager });
  const addr = await app.start();
  const base = `http://127.0.0.1:${addr.port}`;
  const headers = { authorization: "Bearer test-token" };
  try {
    const unauthorized = await fetch(`${base}/api/sessions/omp-test`, { method: "DELETE" });
    assert.equal(unauthorized.status, 401);

    const response = await fetch(`${base}/api/sessions/omp-test`, {
      method: "DELETE",
      headers,
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).stopped, true);
    assert.equal(stopped, "omp-test");
  } finally {
    await app.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("state and live expose read-only workstation sessions", async () => {
  const { config, stateDir, root } = temporaryConfig();
  const adapter = fakeAdapter(config);
  const manager = {
    async refresh() {
      return [];
    },
    workstationSessions() {
      return [{
        name: "ws:session-id",
        id: "session-id",
        kind: "workstation",
        title: "工作站标题",
        cwd: "/tmp/project",
        parent: null,
        fork: false,
        updatedAt: 1793242000000,
        canMessage: true,
        readOnly: true,
      }];
    },
    async live(name) {
      return {
        name,
        sessionId: "session-id",
        readOnly: true,
        title: "工作站标题",
        items: [{ kind: "assistant", text: "只读输出", ts: "2026-10-29T02:00:00.000Z" }],
        updatedAt: 1793242000000,
        version: "1:1:a",
      };
    },
  };
  const app = await createServer(config, { adapter, manager });
  const addr = await app.start();
  const base = `http://127.0.0.1:${addr.port}`;
  const headers = { authorization: "Bearer test-token" };
  try {
    const stateResponse = await fetch(`${base}/api/state`, { headers });
    assert.equal(stateResponse.status, 200);
    const state = await stateResponse.json();
    assert.equal(state.workstationSessions.length, 1);
    assert.equal(state.workstationSessions[0].name, "ws:session-id");
    assert.equal(state.workstationSessions[0].readOnly, true);
    assert.equal(state.workstationSessions[0].canMessage, true);

    const liveResponse = await fetch(`${base}/api/live?session=ws:session-id`, { headers });
    assert.equal(liveResponse.status, 200);
    const live = await liveResponse.json();
    assert.equal(live.readOnly, true);
    assert.equal(live.title, "工作站标题");
    assert.equal(live.items[0].text, "只读输出");
  } finally {
    await app.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("link route forwards control and view access for workstation sessions", async () => {
  const { config, stateDir, root } = temporaryConfig();
  const adapter = fakeAdapter(config);
  const seen = [];
  const manager = {
    async refresh() {
      return [];
    },
    async link(name, access) {
      seen.push({ name, access });
      return {
        url: "https://my.omp.sh/#test",
        access,
        instanceId: "instance-session-id",
        generation: 1,
      };
    },
  };
  const app = await createServer(config, { adapter, manager });
  const addr = await app.start();
  const base = `http://127.0.0.1:${addr.port}`;
  const headers = { authorization: "Bearer test-token" };
  try {
    const control = await fetch(`${base}/api/sessions/ws:session-id/link?access=control`, { headers });
    assert.equal(control.status, 200);
    assert.equal((await control.json()).access, "control");

    const view = await fetch(`${base}/api/sessions/ws:session-id/link?access=view`, { headers });
    assert.equal(view.status, 200);
    assert.equal((await view.json()).access, "view");

    assert.deepEqual(seen, [
      { name: "ws:session-id", access: "control" },
      { name: "ws:session-id", access: "view" },
    ]);
  } finally {
    await app.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("stop closes idle keep-alive connections", async () => {
  const { config, stateDir, root } = temporaryConfig();
  const adapter = fakeAdapter(config);
  const app = await createServer(config, { adapter });
  const addr = await app.start();
  const agent = new http.Agent({ keepAlive: true });
  try {
    await new Promise((resolve, reject) => {
      const request = http.get(
        {
          host: "127.0.0.1",
          port: addr.port,
          path: "/healthz",
          agent,
        },
        (response) => {
          response.resume();
          response.on("end", resolve);
        },
      );
      request.on("error", reject);
    });

    const started = Date.now();
    const stopPromise = app.stop();
    const outcome = await Promise.race([
      stopPromise.then(() => "stopped"),
      new Promise((resolve) => setTimeout(() => resolve("timeout"), 500)),
    ]);
    if (outcome === "timeout") {
      agent.destroy();
      await stopPromise;
    }
    assert.equal(outcome, "stopped");
    assert.ok(Date.now() - started < 500, "stop should not wait for idle sockets");
  } finally {
    agent.destroy();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("DeepSeek endpoint exposes balance and today usage", async () => {
  const { config, stateDir, root } = temporaryConfig();
  const adapter = fakeAdapter(config);
  const snapshots = [];
  const deepseek = {
    async snapshot(options = {}) {
      snapshots.push(options);
      return {
        ok: true,
        balance: {
          available: true,
          infos: [],
          primary: { currency: "CNY", total: "319.83", granted: "0.00", toppedUp: "319.83" },
        },
        balanceError: null,
        usage: { date: "2026-10-30", calls: 2, sessions: 1, totalTokens: 123, costUsd: 0.01 },
        usageError: null,
        updatedAt: 1793337000000,
      };
    },
  };
  const app = await createServer(config, { adapter, deepseek });
  const addr = await app.start();
  const base = `http://127.0.0.1:${addr.port}`;
  const headers = { authorization: "Bearer test-token" };
  try {
    const unauthorized = await fetch(`${base}/api/deepseek`);
    assert.equal(unauthorized.status, 401);

    const response = await fetch(`${base}/api/deepseek`, { headers });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.balance.primary.total, "319.83");
    assert.equal(body.usage.totalTokens, 123);
    assert.deepEqual(snapshots[0], { force: false });

    const refreshed = await fetch(`${base}/api/deepseek?refresh=1`, { headers });
    assert.equal(refreshed.status, 200);
    assert.deepEqual(snapshots[1], { force: true });
  } finally {
    await app.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("stop does not wait forever on a silent socket", async () => {
  const { config, stateDir, root } = temporaryConfig();
  const adapter = fakeAdapter(config);
  const app = await createServer(config, { adapter });
  const addr = await app.start();
  const socket = net.connect(addr.port, "127.0.0.1");
  try {
    await new Promise((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("error", reject);
    });
    const started = Date.now();
    const stopPromise = app.stop();
    const outcome = await Promise.race([
      stopPromise.then(() => "stopped"),
      new Promise((resolve) => setTimeout(() => resolve("timeout"), 6000)),
    ]);
    if (outcome === "timeout") {
      socket.destroy();
      await stopPromise;
    }
    assert.equal(outcome, "stopped");
    assert.ok(Date.now() - started < 6000, "stop should bound silent sockets");
  } finally {
    socket.destroy();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});
