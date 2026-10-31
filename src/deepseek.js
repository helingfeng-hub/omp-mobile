import fs from "node:fs/promises";
import path from "node:path";

const BALANCE_PATH = "/user/balance";
const DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEFAULT_CACHE_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 8_000;

function localDay(now) {
  const date = new Date(now);
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  const pad = (value) => String(value).padStart(2, "0");
  return {
    date: `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`,
    start: start.getTime(),
    end: end.getTime(),
  };
}

function normalizeBalance(data) {
  const infos = Array.isArray(data?.balance_infos) ? data.balance_infos : [];
  const normalized = infos.map((info) => ({
    currency: String(info?.currency || ""),
    total: String(info?.total_balance ?? ""),
    granted: String(info?.granted_balance ?? ""),
    toppedUp: String(info?.topped_up_balance ?? ""),
  }));
  const primary = normalized.find((info) => info.currency === "CNY") || normalized[0] || null;
  return {
    available: data?.is_available === true,
    infos: normalized,
    primary,
  };
}

function zeroUsage(date) {
  return {
    date,
    calls: 0,
    sessions: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    reasoningTokens: 0,
    costUsd: 0,
    costCny: 0,
  };
}

async function listSessionFiles(dir) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const files = [];
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listSessionFiles(file)));
    } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      files.push(file);
    }
  }
  return files;
}

function usageTimestamp(event) {
  const raw = event?.timestamp ?? event?.message?.timestamp;
  if (typeof raw === "number") return raw;
  return Date.parse(raw || "");
}

function isDeepSeek(message) {
  const provider = String(message?.provider || "").toLowerCase();
  const model = String(message?.model || "").toLowerCase();
  return provider === "deepseek" || model.startsWith("deepseek");
}

async function scanUsage(sessionDir, now, usdCnyRate) {
  const day = localDay(now);
  const totals = zeroUsage(day.date);
  const files = await listSessionFiles(sessionDir);
  for (const file of files) {
    let stat;
    try {
      stat = await fs.stat(file);
    } catch {
      continue;
    }
    if (stat.mtimeMs < day.start) continue;
    let text;
    try {
      text = await fs.readFile(file, "utf8");
    } catch {
      continue;
    }
    let fileCalls = 0;
    for (const line of text.split("\n")) {
      if (!line.includes('"usage"')) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      const message = event?.message;
      const usage = message?.usage;
      if (!usage || !isDeepSeek(message)) continue;
      const timestamp = usageTimestamp(event);
      if (Number.isFinite(timestamp) && (timestamp < day.start || timestamp >= day.end)) {
        continue;
      }
      const tokens = Number(usage.totalTokens);
      totals.input += Number(usage.input) || 0;
      totals.output += Number(usage.output) || 0;
      totals.cacheRead += Number(usage.cacheRead) || 0;
      totals.cacheWrite += Number(usage.cacheWrite) || 0;
      totals.reasoningTokens += Number(usage.reasoningTokens) || 0;
      totals.totalTokens += Number.isFinite(tokens)
        ? tokens
        : (Number(usage.input) || 0)
          + (Number(usage.output) || 0)
          + (Number(usage.cacheRead) || 0)
          + (Number(usage.cacheWrite) || 0);
      totals.costUsd += Number(usage.cost?.total) || 0;
      totals.calls += 1;
      fileCalls += 1;
    }
    if (fileCalls > 0) totals.sessions += 1;
  }
  totals.costCny = totals.costUsd * usdCnyRate;
  return totals;
}

export function createDeepSeek({
  apiKey = "",
  baseUrl = DEFAULT_BASE_URL,
  sessionDir = "",
  fetchImpl = fetch,
  now = () => Date.now(),
  usdCnyRate = 7.2,
  cacheMs = DEFAULT_CACHE_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  let balanceCache = null;
  let usageCache = null;
  const cnyRate = Number.isFinite(Number(usdCnyRate)) && Number(usdCnyRate) > 0
    ? Number(usdCnyRate)
    : 7.2;

  async function fetchBalance() {
    if (!apiKey) {
      const error = new Error("no_key");
      error.code = "no_key";
      throw error;
    }
    const url = `${String(baseUrl).replace(/\/+$/, "")}${BALANCE_PATH}`;
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        "User-Agent": "omp-mobile",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      const error = new Error(
        `balance ${response.status}${detail ? `: ${detail.slice(0, 120)}` : ""}`,
      );
      error.code = "http";
      throw error;
    }
    return normalizeBalance(await response.json());
  }

  async function snapshot({ force = false } = {}) {
    const at = now();
    let balance = null;
    let balanceError = null;
    if (!apiKey) {
      balanceError = "no_key";
    } else if (!force && balanceCache && at - balanceCache.at < cacheMs) {
      balance = balanceCache.value;
    } else {
      try {
        balance = await fetchBalance();
        balanceCache = { at, value: balance };
      } catch (error) {
        balanceError = String(error?.message || error);
        if (balanceCache) balance = balanceCache.value;
      }
    }

    let usage = null;
    let usageError = null;
    if (!force && usageCache && at - usageCache.at < cacheMs) {
      usage = usageCache.value;
    } else {
      try {
        usage = await scanUsage(sessionDir, at, cnyRate);
        usageCache = { at, value: usage };
      } catch (error) {
        usageError = String(error?.message || error);
        if (usageCache) usage = usageCache.value;
      }
    }

    return {
      ok: !balanceError && !usageError,
      balance,
      balanceError,
      usage,
      usageError,
      updatedAt: at,
    };
  }

  return { snapshot };
}
