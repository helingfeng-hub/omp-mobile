import assert from "node:assert/strict";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { loadConfig } from "../src/config.js";
import { createDeepSeek } from "../src/deepseek.js";

// 用量按本地日期切分，固定时区后用例结果不随 CI runner 的时区变化。
process.env.TZ = "Asia/Shanghai";

const NOW = new Date("2026-10-30T12:00:00+08:00").getTime();

const BALANCE = {
  is_available: true,
  balance_infos: [
    {
      currency: "CNY",
      total_balance: "319.83",
      granted_balance: "0.00",
      topped_up_balance: "319.83",
    },
  ],
};

function event({ timestamp, provider = "deepseek", model = "deepseek-flash", usage }) {
  return JSON.stringify({
    type: "message",
    timestamp,
    message: {
      role: "assistant",
      provider,
      model,
      usage,
    },
  });
}

function usage({
  input = 0,
  output = 0,
  cacheRead = 0,
  cacheWrite = 0,
  totalTokens = 0,
  reasoningTokens = 0,
  cost = 0,
} = {}) {
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    totalTokens,
    reasoningTokens,
    cost: { total: cost },
  };
}

async function makeSessionDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "omp-deepseek-test-"));
  return dir;
}

async function writeSession(dir, name, lines) {
  const file = path.join(dir, name);
  await writeFile(file, `${lines.join("\n")}\n`, "utf8");
  const stamp = new Date(NOW);
  await utimes(file, stamp, stamp);
  return file;
}

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("loads DeepSeek settings from the environment", async () => {
  const stateDir = await makeSessionDir();
  const config = loadConfig({
    OMP_REMOTE_STATE_DIR: stateDir,
    OMP_REMOTE_TOKEN: "test-token",
    DEEPSEEK_API_KEY: "deepseek-key",
    DEEPSEEK_BASE_URL: "http://deepseek.test",
    USD_CNY_RATE: "7.15",
  });
  assert.equal(config.deepseekApiKey, "deepseek-key");
  assert.equal(config.deepseekBaseUrl, "http://deepseek.test");
  assert.equal(config.usdCnyRate, 7.15);
  await rm(stateDir, { recursive: true, force: true });
});

test("returns the CNY balance and caches the request", async () => {
  const sessionDir = await makeSessionDir();
  const requests = [];
  const deepseek = createDeepSeek({
    apiKey: "test-key",
    baseUrl: "http://deepseek.test",
    sessionDir,
    now: () => NOW,
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return response(BALANCE);
    },
  });

  const first = await deepseek.snapshot();
  assert.equal(first.balance.available, true);
  assert.equal(first.balance.primary.currency, "CNY");
  assert.equal(first.balance.primary.total, "319.83");
  assert.equal(first.usage.totalTokens, 0);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "http://deepseek.test/user/balance");
  assert.equal(requests[0].options.headers.Authorization, "Bearer test-key");

  await deepseek.snapshot();
  assert.equal(requests.length, 1);

  await deepseek.snapshot({ force: true });
  assert.equal(requests.length, 2);

  await rm(sessionDir, { recursive: true, force: true });
});

test("sums today's DeepSeek usage and excludes other providers and yesterday", async () => {
  const sessionDir = await makeSessionDir();
  await writeSession(sessionDir, "a.jsonl", [
    event({
      timestamp: "2026-10-29T16:30:00.000Z",
      usage: usage({
        input: 10,
        output: 20,
        cacheRead: 30,
        totalTokens: 60,
        reasoningTokens: 5,
        cost: 0.1,
      }),
    }),
    event({
      timestamp: "2026-10-30T03:00:00.000Z",
      provider: "zai",
      model: "glm-5",
      usage: usage({ totalTokens: 999, cost: 9 }),
    }),
    event({
      timestamp: "2026-10-29T15:30:00.000Z",
      usage: usage({ totalTokens: 100, cost: 1 }),
    }),
    "{not-json",
  ]);
  await writeSession(sessionDir, "b.jsonl", [
    event({
      timestamp: "2026-10-30T04:00:00.000Z",
      usage: usage({
        input: 5,
        output: 7,
        cacheRead: 28,
        totalTokens: 40,
        cost: 0.2,
      }),
    }),
  ]);

  const deepseek = createDeepSeek({
    apiKey: "test-key",
    baseUrl: "http://deepseek.test",
    sessionDir,
    now: () => NOW,
    usdCnyRate: 7.2,
    fetchImpl: async () => response(BALANCE),
  });

  const data = await deepseek.snapshot();
  assert.equal(data.usage.date, "2026-10-30");
  assert.equal(data.usage.calls, 2);
  assert.equal(data.usage.sessions, 2);
  assert.equal(data.usage.totalTokens, 100);
  assert.equal(data.usage.input, 15);
  assert.equal(data.usage.output, 27);
  assert.equal(data.usage.cacheRead, 58);
  assert.equal(data.usage.reasoningTokens, 5);
  assert.ok(Math.abs(data.usage.costUsd - 0.3) < 1e-9);
  assert.ok(Math.abs(data.usage.costCny - 2.16) < 1e-9);

  await rm(sessionDir, { recursive: true, force: true });
});

test("keeps usage available when the balance request fails", async () => {
  const sessionDir = await makeSessionDir();
  await writeSession(sessionDir, "a.jsonl", [
    event({
      timestamp: "2026-10-30T04:00:00.000Z",
      usage: usage({ totalTokens: 12, cost: 0.01 }),
    }),
  ]);

  const deepseek = createDeepSeek({
    apiKey: "bad-key",
    baseUrl: "http://deepseek.test",
    sessionDir,
    now: () => NOW,
    fetchImpl: async () => response({ error: "unauthorized" }, 401),
  });

  const data = await deepseek.snapshot();
  assert.equal(data.balance, null);
  assert.match(data.balanceError, /401/);
  assert.equal(data.usage.totalTokens, 12);

  await rm(sessionDir, { recursive: true, force: true });
});

test("reports a missing key without requesting the network", async () => {
  const sessionDir = await makeSessionDir();
  let requested = false;
  const deepseek = createDeepSeek({
    apiKey: "",
    baseUrl: "http://deepseek.test",
    sessionDir,
    now: () => NOW,
    fetchImpl: async () => {
      requested = true;
      return response(BALANCE);
    },
  });

  const data = await deepseek.snapshot();
  assert.equal(data.balance, null);
  assert.equal(data.balanceError, "no_key");
  assert.equal(requested, false);

  await rm(sessionDir, { recursive: true, force: true });
});
