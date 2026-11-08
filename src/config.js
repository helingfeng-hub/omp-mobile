import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, normalizeRoots, randomToken } from "./util.js";

export const VERSION = "3.0.0";
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PUBLIC_DIR = path.resolve(HERE, "..", "public");

function readJsonConfig(stateDir) {
  const file = path.join(stateDir, "config.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    // Missing or malformed config is not fatal; env is authoritative.
  }
  return {};
}

function readOrCreateToken(stateDir, explicit) {
  if (explicit && String(explicit).trim()) {
    return { token: String(explicit).trim(), created: false };
  }
  const file = path.join(stateDir, "token");
  try {
    const existing = fs.readFileSync(file, "utf8").trim();
    if (existing.length >= 24) return { token: existing, created: false };
  } catch {
    // Create one below.
  }
  const token = randomToken(32);
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${token}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Windows ignores POSIX modes; the file stays under the user's profile.
  }
  return { token, created: true };
}

function splitRoots(value) {
  if (!value) return [];
  // Accept the platform delimiter and commas, so a Windows env can list WSL paths.
  return String(value)
    .split(/[;,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function boolValue(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  return !["0", "false", "no", "off"].includes(String(value).toLowerCase());
}

const CONFIG_FIELDS = {
  displayName: { type: "string", max: 200 },
  roots: { type: "roots" },
  sessionDir: { type: "path" },
  host: { type: "string", max: 200 },
  port: { type: "int", min: 1, max: 65535 },
  adapter: { type: "enum", values: ["linux", "wsl"] },
  wslDistro: { type: "string", max: 200, allowEmpty: true },
  relayUrl: { type: "url", protocols: ["ws:", "wss:"] },
  collabWebUrl: { type: "url", protocols: ["http:", "https:"], allowEmpty: true },
  ompBin: { type: "string", max: 1024 },
  tmuxBin: { type: "string", max: 1024 },
  wslBin: { type: "string", max: 1024 },
  terminal: { type: "boolean" },
  startTimeoutMs: { type: "int", min: 1000, max: 600_000 },
  linkTimeoutMs: { type: "int", min: 1000, max: 600_000 },
  maxBodyBytes: { type: "int", min: 1024, max: 16 * 1024 * 1024 },
  maxUploadBytes: { type: "int", min: 1024, max: 1024 * 1024 * 1024 },
  deepseekApiKey: { type: "string", max: 4096, allowEmpty: true },
  deepseekBaseUrl: { type: "url", protocols: ["http:", "https:"] },
  usdCnyRate: { type: "number", min: 0.01, max: 100 },
  sessionEnv: { type: "sessionEnv" },
};

const CONFIG_ENV = {
  displayName: "OMP_REMOTE_NAME",
  roots: "OMP_REMOTE_ROOTS",
  sessionDir: "OMP_REMOTE_SESSION_DIR",
  host: "OMP_REMOTE_HOST",
  port: "OMP_REMOTE_PORT",
  adapter: "OMP_REMOTE_ADAPTER",
  wslDistro: "OMP_REMOTE_WSL_DISTRO",
  relayUrl: "OMP_REMOTE_RELAY",
  collabWebUrl: "OMP_REMOTE_WEB",
  ompBin: "OMP_REMOTE_OMP",
  tmuxBin: "OMP_REMOTE_TMUX",
  wslBin: "OMP_REMOTE_WSL",
  terminal: "OMP_REMOTE_TERMINAL",
  startTimeoutMs: "OMP_REMOTE_START_TIMEOUT_MS",
  linkTimeoutMs: "OMP_REMOTE_LINK_TIMEOUT_MS",
  maxBodyBytes: "OMP_REMOTE_MAX_BODY",
  maxUploadBytes: "OMP_REMOTE_MAX_UPLOAD",
  deepseekApiKey: "DEEPSEEK_API_KEY",
  deepseekBaseUrl: "DEEPSEEK_BASE_URL",
  usdCnyRate: "USD_CNY_RATE",
};

const SESSION_ENV_KEYS = ["OMP_PROFILE", "PI_CODING_AGENT_DIR"];

function invalidConfig(message) {
  return new AppError(message, 400, "config_value_invalid");
}

function normalizeConfigField(key, field, raw) {
  switch (field.type) {
    case "string": {
      if (typeof raw !== "string") throw invalidConfig(`${key} 必须是字符串`);
      const value = raw.trim();
      if (!value && !field.allowEmpty) throw invalidConfig(`${key} 不能为空`);
      if (value.length > field.max) throw invalidConfig(`${key} 太长`);
      if (value.includes("\0")) throw invalidConfig(`${key} 含非法字符`);
      return value;
    }
    case "path": {
      const value = normalizeConfigField(key, { type: "string", max: 4096 }, raw);
      return value;
    }
    case "roots": {
      const list = Array.isArray(raw) ? raw : splitRoots(raw);
      if (list.length === 0) throw invalidConfig("roots 至少需要一个目录");
      if (list.length > 32) throw invalidConfig("roots 最多 32 个目录");
      const roots = [];
      for (const item of list) {
        if (typeof item !== "string") throw invalidConfig("roots 必须是字符串数组");
        const value = item.trim();
        if (!value) throw invalidConfig("roots 不能包含空目录");
        if (value.includes("\0")) throw invalidConfig("roots 含非法字符");
        if (!roots.includes(value)) roots.push(value);
      }
      return roots;
    }
    case "int":
    case "number": {
      const value = typeof raw === "number" ? raw : Number(String(raw).trim());
      if (!Number.isFinite(value)) throw invalidConfig(`${key} 必须是数字`);
      if (field.type === "int" && !Number.isInteger(value)) {
        throw invalidConfig(`${key} 必须是整数`);
      }
      if (value < field.min || value > field.max) {
        throw invalidConfig(`${key} 超出范围 ${field.min} 到 ${field.max}`);
      }
      return value;
    }
    case "boolean": {
      if (typeof raw === "boolean") return raw;
      if (raw === 0 || raw === 1) return raw === 1;
      if (typeof raw === "string") {
        const value = raw.trim().toLowerCase();
        if (["true", "1", "yes", "on"].includes(value)) return true;
        if (["false", "0", "no", "off"].includes(value)) return false;
      }
      throw invalidConfig(`${key} 必须是布尔值`);
    }
    case "enum": {
      if (!field.values.includes(raw)) {
        throw invalidConfig(`${key} 只能是 ${field.values.join("、")}`);
      }
      return raw;
    }
    case "url": {
      const value = normalizeConfigField(key, { type: "string", max: 2048, allowEmpty: field.allowEmpty }, raw);
      if (!value) return "";
      let parsed;
      try {
        parsed = new URL(value);
      } catch {
        throw invalidConfig(`${key} 不是合法地址`);
      }
      if (!field.protocols.includes(parsed.protocol)) {
        throw invalidConfig(`${key} 必须使用 ${field.protocols.join(" 或 ")}`);
      }
      return value;
    }
    case "sessionEnv": {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw invalidConfig("sessionEnv 必须是对象");
      }
      const allowed = ["OMP_PROFILE", "PI_CODING_AGENT_DIR"];
      const value = {};
      for (const [name, item] of Object.entries(raw)) {
        if (!allowed.includes(name)) throw invalidConfig(`sessionEnv 不支持 ${name}`);
        if (item === null || item === "") continue;
        if (typeof item !== "string") throw invalidConfig(`sessionEnv.${name} 必须是字符串`);
        value[name] = item.trim();
      }
      return value;
    }
    default:
      throw invalidConfig(`${key} 不支持修改`);
  }
}

function configSources(env, fileConfig) {
  const sources = {};
  const fileSessionEnv = fileConfig.sessionEnv && typeof fileConfig.sessionEnv === "object"
    ? fileConfig.sessionEnv
    : {};
  for (const key of Object.keys(CONFIG_FIELDS)) {
    const envName = CONFIG_ENV[key];
    if (envName && env[envName] !== undefined && env[envName] !== "") {
      sources[key] = "env";
    } else if (key === "sessionEnv") {
      const envSession = SESSION_ENV_KEYS.some((name) => env[name]);
      const fileSession = SESSION_ENV_KEYS.some(
        (name) => typeof fileSessionEnv[name] === "string" && fileSessionEnv[name].trim(),
      );
      sources[key] = envSession ? "env" : fileSession ? "file" : "default";
    } else if (Object.prototype.hasOwnProperty.call(fileConfig, key)) {
      sources[key] = "file";
    } else {
      sources[key] = "default";
    }
  }
  for (const name of SESSION_ENV_KEYS) {
    const envValue = env[name];
    const fileValue = fileSessionEnv[name];
    sources[`sessionEnv.${name}`] = envValue !== undefined && envValue !== ""
      ? "env"
      : typeof fileValue === "string" && fileValue.trim()
        ? "file"
        : "default";
  }
  return sources;
}

function readJsonConfigStrict(stateDir) {
  const file = path.join(stateDir, "config.json");
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AppError("config.json 无法解析，请先修复或删除该文件", 400, "config_file_invalid");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AppError("config.json 必须是对象", 400, "config_file_invalid");
  }
  return parsed;
}

export function saveConfigFile(stateDir, patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw invalidConfig("配置必须是一个对象");
  }
  const entries = Object.entries(patch);
  if (entries.length === 0) throw invalidConfig("没有要保存的配置");
  const current = readJsonConfigStrict(stateDir);
  const next = { ...current };
  const saved = [];
  for (const [key, raw] of entries) {
    const field = CONFIG_FIELDS[key];
    if (!field) throw new AppError(`不支持修改 ${key}`, 400, "config_field_unknown");
    const value = normalizeConfigField(key, field, raw);
    if (key === "sessionEnv") {
      const merged = { ...(current.sessionEnv || {}) };
      for (const name of Object.keys(raw)) {
        if (value[name]) merged[name] = value[name];
        else delete merged[name];
      }
      next.sessionEnv = merged;
    } else {
      next[key] = value;
    }
    saved.push(key);
  }
  const file = path.join(stateDir, "config.json");
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
  return { saved, file };
}

export function loadConfig(env = process.env, overrides = {}) {
  const home = os.homedir();
  const stateDir = path.resolve(
    env.OMP_REMOTE_STATE_DIR || overrides.stateDir || path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "omp-remote"),
  );
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const fileConfig = readJsonConfig(stateDir);
  const merged = { ...fileConfig, ...overrides };

  const explicitToken = env.OMP_REMOTE_TOKEN || merged.token;
  const { token, created } = readOrCreateToken(stateDir, explicitToken);

  const platform = process.platform;
  const adapterKind =
    env.OMP_REMOTE_ADAPTER || merged.adapter || (platform === "win32" ? "wsl" : "linux");
  const rootValues = splitRoots(env.OMP_REMOTE_ROOTS || merged.roots);
  const fallbackRoot =
    adapterKind === "wsl" ? path.posix.join("/home", os.userInfo().username) : home;
  const roots = normalizeRoots(
    rootValues.length > 0 ? rootValues : [fallbackRoot],
    adapterKind === "wsl" ? path.posix : path,
  );

  const sessionEnv = {};
  const fileSessionEnv = merged.sessionEnv && typeof merged.sessionEnv === "object"
    ? merged.sessionEnv
    : {};
  for (const key of ["OMP_PROFILE", "PI_CODING_AGENT_DIR"]) {
    if (env[key]) {
      sessionEnv[key] = env[key];
    } else if (typeof fileSessionEnv[key] === "string" && fileSessionEnv[key].trim()) {
      sessionEnv[key] = fileSessionEnv[key].trim();
    }
  }
  const uploadLimit = Number(env.OMP_REMOTE_MAX_UPLOAD || merged.maxUploadBytes || 8 * 1024 * 1024);

  return {
    version: VERSION,
    publicDir: PUBLIC_DIR,
    stateDir,
    sources: configSources(env, fileConfig),
    sessionDir: path.resolve(
      env.OMP_REMOTE_SESSION_DIR || merged.sessionDir || path.join(home, ".omp", "agent", "sessions"),
    ),
    token,
    tokenCreated: created,
    host: env.OMP_REMOTE_HOST || merged.host || "127.0.0.1",
    port: Number(env.OMP_REMOTE_PORT || merged.port || 8787),
    platform,
    adapterKind,
    roots,
    ompBin: env.OMP_REMOTE_OMP || merged.ompBin || "omp",
    tmuxBin: env.OMP_REMOTE_TMUX || merged.tmuxBin || "tmux",
    wslBin: env.OMP_REMOTE_WSL || merged.wslBin || "wsl.exe",
    wslDistro: env.OMP_REMOTE_WSL_DISTRO || merged.wslDistro || "",
    relayUrl: env.OMP_REMOTE_RELAY || merged.relayUrl || "wss://my.omp.sh",
    collabWebUrl: env.OMP_REMOTE_WEB || merged.collabWebUrl || "",
    displayName: env.OMP_REMOTE_NAME || merged.displayName || os.hostname(),
    terminalEnabled: boolValue(env.OMP_REMOTE_TERMINAL ?? merged.terminal, true),
    startTimeoutMs: Number(env.OMP_REMOTE_START_TIMEOUT_MS || merged.startTimeoutMs || 30_000),
    linkTimeoutMs: Number(env.OMP_REMOTE_LINK_TIMEOUT_MS || merged.linkTimeoutMs || 20_000),
    maxBodyBytes: Number(env.OMP_REMOTE_MAX_BODY || merged.maxBodyBytes || 64 * 1024),
    maxUploadBytes: Number.isFinite(uploadLimit) && uploadLimit > 0
      ? uploadLimit
      : 8 * 1024 * 1024,
    deepseekApiKey: env.DEEPSEEK_API_KEY || merged.deepseekApiKey || "",
    deepseekBaseUrl: env.DEEPSEEK_BASE_URL || merged.deepseekBaseUrl || "https://api.deepseek.com",
    usdCnyRate: Number(env.USD_CNY_RATE || merged.usdCnyRate || 7.2),
    sessionEnv,
    sessionPrefix: "omp-",
  };
}
