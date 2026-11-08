const TOKEN_KEY = "omp-mobile.token";
const META_KEY = "omp-mobile.session-meta";
const APP_VERSION = new URLSearchParams(location.search).get("app") || "";
const BOOT_MIN_MS = 1400;
const bootShownAt = Date.now();
const $ = (selector) => document.querySelector(selector);

const state = {
  token: localStorage.getItem(TOKEN_KEY) || "",
  data: null,
  loading: false,
  poll: null,
  chatSession: null,
  chatUrl: null,
  chatReconnectTimer: null,
  chatStatus: null,
  chatStatusLoaded: false,
  chatStatusTimer: null,
  autoStarting: false,
  autoStartAttempted: false,
  autoStartError: "",
  creatingSession: false,
  resumingSession: null,
  activeSession: null,
  chatGeneration: null,
  chatLinkRefreshing: false,
  collabOpen: false,
  sendingPrompt: false,
  imageProcessing: false,
  sendPhase: "",
  live: null,
  liveVersion: "",
  liveIdleTicks: 0,
  livePinned: true,
  liveTimer: null,
  askKey: null,
  askAnswers: null,
  askSubmitting: false,
  askError: "",
  pendingImage: null,
  deepseek: null,
  deepseekLoading: false,
  deepseekFetchedAt: 0,
  deepseekError: "",
  settings: null,
  autoOpened: false,
  nativeConfig: null,
  bridgeConfig: null,
  bridgeLoadId: 0,
  bridgeConfigError: "",
  bridgeConfigSaving: false,
};

const SETTINGS_KEY = "omp-mobile.settings";
const SETTINGS_DEFAULTS = {
  font: "m",
  theme: "dark",
  density: "normal",
  autoResume: false,
  cwd: "",
  send: "enter",
};
const SETTINGS_CHOICES = {
  font: ["s", "m", "l"],
  theme: ["dark", "light", "auto"],
  density: ["compact", "normal", "relaxed"],
  send: ["enter", "ctrl"],
};

function defaultSendMode() {
  const touch = (navigator.maxTouchPoints || 0) > 0
    || window.matchMedia?.("(pointer: coarse)")?.matches;
  return touch ? "ctrl" : "enter";
}

function readSettings() {
  const settings = { ...SETTINGS_DEFAULTS, send: defaultSendMode() };
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const [key, choices] of Object.entries(SETTINGS_CHOICES)) {
        if (choices.includes(raw[key])) settings[key] = raw[key];
      }
      if (typeof raw.autoResume === "boolean") settings.autoResume = raw.autoResume;
      if (typeof raw.cwd === "string") settings.cwd = raw.cwd;
    }
  } catch {
    // Malformed settings fall back to defaults.
  }
  return settings;
}

function resolvedTheme(theme) {
  if (theme !== "auto") return theme;
  return window.matchMedia?.("(prefers-color-scheme: light)")?.matches ? "light" : "dark";
}

function applySettings() {
  const root = document.documentElement;
  root.dataset.font = state.settings.font;
  root.dataset.theme = resolvedTheme(state.settings.theme);
  root.dataset.density = state.settings.density;
}

function updateSettings(patch, { rerender = false } = {}) {
  state.settings = { ...state.settings, ...patch };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
  } catch {
    // Private mode: settings still apply for this page load.
  }
  applySettings();
  if (rerender) render();
}

state.settings = readSettings();
applySettings();
window.matchMedia?.("(prefers-color-scheme: light)")?.addEventListener?.("change", () => {
  if (state.settings.theme === "auto") applySettings();
});

class AuthError extends Error {}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      default: return "&#39;";
    }
  });
}

function toast(message, isError = false) {
  const element = $("#toast");
  element.textContent = String(message);
  element.classList.toggle("error", isError);
  element.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.add("hidden"), 4500);
}

function setOnline(value) {
  const dot = $("#connection-dot");
  dot.classList.toggle("online", value === true);
  dot.classList.toggle("offline", value === false);
}

function setHostStatus(text) {
  $("#host-sub").textContent = text;
}

function formatCny(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    minimumFractionDigits: 2,
  }).format(number);
}

function renderDeepSeek() {
  const data = state.deepseek;
  const balance = data?.balance?.primary || null;
  const usage = data?.usage || null;
  const balanceNode = $("#deepseek-balance");
  if (!balanceNode) return;

  if (balance) {
    balanceNode.textContent = formatCny(balance.total);
  } else if (state.deepseekLoading && !data) {
    balanceNode.textContent = "—";
  } else if (data?.balanceError === "no_key") {
    balanceNode.textContent = "未配置";
  } else {
    balanceNode.textContent = "不可用";
  }

  $("#deepseek-tokens").textContent = usage ? formatTokens(usage.totalTokens) : "—";
  const cost = Number(usage?.costCny);
  $("#deepseek-cost").textContent = Number.isFinite(cost) && cost > 0
    ? `≈ ${formatCny(cost)}`
    : "";

  const updated = $("#deepseek-updated");
  if (state.deepseekLoading) {
    updated.textContent = "更新中…";
  } else if (state.deepseekError) {
    updated.textContent = "更新失败";
  } else if (data?.updatedAt) {
    const time = new Date(data.updatedAt).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    });
    updated.textContent = `更新于 ${time}`;
  } else {
    updated.textContent = "";
  }
}

async function loadDeepSeek({ force = false } = {}) {
  if (!state.token || state.deepseekLoading) return;
  if (!force && state.deepseekFetchedAt && Date.now() - state.deepseekFetchedAt < 60_000) {
    return;
  }
  state.deepseekLoading = true;
  renderDeepSeek();
  try {
    const data = await api(`/api/deepseek${force ? "?refresh=1" : ""}`, { timeout: 15_000 });
    state.deepseek = data;
    state.deepseekError = "";
    state.deepseekFetchedAt = Date.now();
  } catch (error) {
    if (error instanceof AuthError) return;
    state.deepseekError = error.message;
    state.deepseekFetchedAt = Date.now();
  } finally {
    state.deepseekLoading = false;
    renderDeepSeek();
  }
}

function setAuthVisible(visible) {
  $("#auth-view").classList.toggle("hidden", !visible);
  $("#main-view").classList.toggle("hidden", visible);
  if (visible) {
    setOnline(false);
    $("#host-name").textContent = "未连接";
    setHostStatus("输入访问令牌");
  }
}

async function api(path, options = {}) {
  const { timeout: timeoutMs = 12_000, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers || {});
  if (state.token) headers.set("authorization", `Bearer ${state.token}`);
  if (fetchOptions.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(path, {
      ...fetchOptions,
      headers,
      cache: "no-store",
      signal: controller.signal,
    });
  } catch {
    throw new Error("连接超时，请重试");
  } finally {
    clearTimeout(timeout);
  }
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { error: text };
  }
  if (response.status === 401) {
    localStorage.removeItem(TOKEN_KEY);
    state.token = "";
    state.data = null;
    setAuthVisible(true);
    const authError = $("#auth-error");
    authError.textContent = "访问令牌无效或已过期";
    authError.classList.remove("hidden");
    throw new AuthError("访问令牌无效或已过期");
  }
  if (!response.ok) {
    const error = new Error(body?.error || `请求失败（${response.status}）`);
    error.status = response.status;
    error.code = body?.code;
    throw error;
  }
  return body;
}

function showConnecting() {
  $("#host-name").textContent = "连接中…";
  setHostStatus("正在连接");
  setOnline(null);
  $("#sessions").innerHTML = "";
  const empty = $("#empty-state");
  empty.classList.remove("hidden");
  empty.querySelector(".spinner").classList.remove("hidden");
  $("#empty-message").textContent = "正在连接…";
  $("#empty-detail").classList.add("hidden");
  $("#retry-button").classList.add("hidden");
}

function showConnectionError() {
  setOnline(false);
  $("#host-name").textContent = "未连接";
  setHostStatus("连接失败");
  const empty = $("#empty-state");
  empty.classList.remove("hidden");
  empty.querySelector(".spinner").classList.add("hidden");
  $("#empty-message").textContent = "无法连接电脑";
  $("#empty-detail").textContent = "请检查云端 HTTPS、frp 隧道和电脑端服务。";
  $("#empty-detail").classList.remove("hidden");
  $("#retry-button").classList.remove("hidden");
}

async function loadState({ quiet = false, force = false } = {}) {
  if (!state.token) {
    setAuthVisible(true);
    return;
  }
  if (state.loading) return;
  state.loading = true;
  try {
    const data = await api(`/api/state${force ? "?refresh=1" : ""}`);
    state.data = data;
    state.activeSession = data.activeSession || null;
    setAuthVisible(false);
    setOnline(true);
    render();
    void loadDeepSeek();
    refreshChatLinkIfStale();
    maybeAutoOpenSession();
  } catch (error) {
    if (error instanceof AuthError) return;
    if (state.data) {
      setOnline(false);
      setHostStatus("连接中断");
    } else {
      showConnectionError();
    }
    if (!quiet) toast(error.message, true);
  } finally {
    state.loading = false;
  }
}

function maybeAutoOpenSession() {
  if (!state.settings?.autoResume || state.autoOpened || state.chatSession) return;
  const sessions = state.data?.sessions || [];
  if (!sessions.length) return;
  if (!$("#chat-overlay").classList.contains("hidden")) return;
  const target = state.data?.activeSession || sessions[0]?.name;
  if (!target) return;
  state.autoOpened = true;
  void openChat(target);
}

function updateNewSessionButton() {
  const button = $("#new-session-button");
  if (!button) return;
  button.disabled = state.creatingSession || state.autoStarting || Boolean(state.resumingSession);
  button.textContent = state.creatingSession ? "新建中…" : "＋ 新会话";
}

async function resumeWorkstationSession(session, { quietInUse = false } = {}) {
  if (state.resumingSession || state.creatingSession) return "busy";
  state.resumingSession = session.id;
  render();
  toast("正在电脑上继续这个会话…");
  try {
    const body = await api("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ resume: session.id }),
      timeout: 45_000,
    });
    await loadState({ quiet: true, force: true });
    if (body?.session?.name) {
      closeChat();
      await openChat(body.session.name);
    } else {
      toast("会话已启动");
    }
    return "ok";
  } catch (error) {
    if (error.code === "session_in_use" || error.code === "session_already_running") {
      if (!quietInUse) toast("电脑上的会话还在运行，已先打开只读视图");
      return "in_use";
    }
    if (!(error instanceof AuthError)) toast(error.message, true);
    return "error";
  } finally {
    state.resumingSession = null;
    render();
  }
}

function pathInside(candidate, root) {
  const base = String(root || "").replace(/[\\/]+$/, "");
  const value = String(candidate || "");
  return Boolean(base)
    && (value === base || value.startsWith(`${base}/`) || value.startsWith(`${base}\\`));
}

async function createSession() {
  if (state.creatingSession || state.autoStarting || state.resumingSession) return;
  const roots = state.data?.roots || [];
  const firstCwd = String((state.data?.sessions || [])[0]?.cwd || "");
  const preferred = String(state.settings.cwd || "");
  const insideRoot = roots.some((root) => pathInside(firstCwd, root));
  const preferredRoot = roots.some((root) => pathInside(preferred, root));
  const cwd = preferredRoot ? preferred : insideRoot ? firstCwd : roots[0];
  if (!cwd) {
    toast("没有可用的工作目录", true);
    return;
  }
  state.creatingSession = true;
  updateNewSessionButton();
  try {
    const body = await api("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ cwd }),
      timeout: 45_000,
    });
    await loadState({ quiet: true, force: true });
    if (body?.session?.name) {
      await openChat(body.session.name);
    } else {
      toast("已新建会话");
    }
  } catch (error) {
    if (!(error instanceof AuthError)) toast(error.message, true);
  } finally {
    state.creatingSession = false;
    updateNewSessionButton();
  }
}

async function deleteSession(name) {
  const session = findSession(name);
  if (!session) return;
  const label = displayTitle(session);
  const confirmed = await showConfirm({
    title: "停止电脑会话",
    message: `会停止“${label}”的 tmux 宿主，并中断正在进行的输出。\n\n会话历史保留。`,
    confirmText: "停止",
    tone: "danger",
  });
  if (!confirmed) return;
  try {
    await api(`/api/sessions/${encodeURIComponent(name)}`, { method: "DELETE" });
    if (state.chatSession === name) closeChat();
    toast("已删除会话");
    await loadState({ quiet: true, force: true });
    if ($("#chat-drawer").classList.contains("open")) renderDrawer();
  } catch (error) {
    if (!(error instanceof AuthError)) toast(error.message, true);
  }
}

async function ensureSession() {
  if (state.autoStarting || !state.token) return;
  const cwd = state.data?.roots?.[0];
  state.autoStarting = true;
  state.autoStartError = "";
  render();
  if (!cwd) {
    state.autoStarting = false;
    state.autoStartError = "没有可用的工作目录";
    render();
    return;
  }
  try {
    await api("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ cwd }),
    });
    await loadState({ quiet: true, force: true });
    if (!(state.data?.sessions || []).length) {
      state.autoStartError = "启动后没有发现会话";
    }
  } catch (error) {
    if (!(error instanceof AuthError)) {
      state.autoStartError = error.message || "启动失败";
    }
  } finally {
    state.autoStarting = false;
    render();
  }
}

function readMeta() {
  try {
    const raw = JSON.parse(localStorage.getItem(META_KEY) || "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function writeMeta(meta) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    // Private mode or storage pressure: titles still work for this page load.
  }
}

function sessionMeta(name) {
  const entry = readMeta()[name];
  return entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {};
}

function setSessionMeta(name, patch) {
  const meta = readMeta();
  const current = meta[name] && typeof meta[name] === "object" ? meta[name] : {};
  meta[name] = { ...current, ...patch };
  writeMeta(meta);
}

function formatRelative(timestamp) {
  const diff = Math.max(0, Date.now() - timestamp);
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function lastOpenedText(name) {
  const timestamp = Number(sessionMeta(name).lastOpenedAt) || 0;
  return timestamp ? `最近打开：${formatRelative(timestamp)}` : "尚未打开";
}

function touchSession(name) {
  setSessionMeta(name, { lastOpenedAt: Date.now() });
}

function setNativeSession(name) {
  try {
    if (window.OmpNative && typeof window.OmpNative.setSession === "function") {
      window.OmpNative.setSession(name || "");
    }
  } catch {
    // Browser/PWA: no native bridge.
  }
}

function updateChatTitle() {
  const label = $("#chat-current-title");
  if (!label) return;
  const session = state.chatSession ? findAnySession(state.chatSession) : null;
  const title = session ? displayTitle(session) : "";
  label.textContent = title;
  label.title = title;
}

function modelLabel(model) {
  if (!model) return "";
  if (typeof model === "string") return model;
  if (model.provider && model.id) return `${model.provider}/${model.id}`;
  return model.id || model.provider || "";
}

function contextLabel() {
  const context = state.chatStatus?.context;
  if (context) {
    const percent = context.percentText ?? context.percent;
    return `上下文 ${percent}%${context.window ? ` / ${context.window}` : ""}`;
  }
  return state.chatStatusLoaded ? "上下文 —" : "上下文读取中…";
}

function formatTokens(value) {
  const number = Number(value) || 0;
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (number >= 1_000) return `${Math.round(number / 1_000)}k`;
  return String(number);
}

function parseWindow(value) {
  const match = String(value || "").match(/^([\d.]+)\s*([KMG])?$/i);
  if (!match) return 0;
  const number = Number(match[1]) || 0;
  const unit = (match[2] || "").toUpperCase();
  return number * (unit === "G" ? 1e9 : unit === "M" ? 1e6 : unit === "K" ? 1e3 : 1);
}

function liveContextLabel(context) {
  const tokens = Number(context.promptTokens) || 0;
  if (!tokens) return "";
  const windowText = state.chatStatus?.context?.window || "";
  const windowTokens = parseWindow(windowText);
  const percent = windowTokens ? Math.round((tokens / windowTokens) * 100) : null;
  const head = windowText ? `${formatTokens(tokens)} / ${windowText}` : formatTokens(tokens);
  return percent === null ? `上下文 ${head}` : `上下文 ${head} · ${percent}%`;
}

function readOnlyText(session) {
  if (!session?.readOnly) return { label: "", detail: "" };
  if (session.kind !== "workstation") {
    return {
      label: "只读 · 已被接管",
      detail: "这个会话文件已被另一个 omp 实例接管，手机不能输入。",
    };
  }
  if (session.canMessage) {
    return {
      label: "可发消息",
      detail: "电脑上运行。点“房间”进入 Collab 房间发消息，消息由原 omp 进程处理。",
    };
  }
  if (session.host) {
    return {
      label: "只读 · 仅查看权限",
      detail: "这个会话只共享了查看权限，手机不能发消息。",
    };
  }
  return {
    label: "只读 · 未开启 Collab",
    detail: "这个会话没有开启 Collab。在电脑上的会话里执行 /collab 后，手机才能发消息。",
  };
}

function updateChatMeta() {
  const label = $("#chat-current-meta");
  if (!label) return;
  const session = state.chatSession ? findAnySession(state.chatSession) : null;
  if (!session) {
    label.textContent = "";
    label.title = "";
    return;
  }
  const model = state.chatStatus?.model
    || modelLabel(session.host?.model)
    || state.live?.model
    || "";
  let context = "";
  if (state.live?.context?.promptTokens) {
    context = liveContextLabel(state.live.context);
  } else if (!session.readOnly) {
    context = contextLabel();
  }
  const readOnly = readOnlyText(session);
  const text = [readOnly.label, model, context].filter(Boolean).join(" · ");
  label.textContent = text;
  label.title = readOnly.detail ? `${text}\n${readOnly.detail}` : text;
}

function stopChatStatus() {
  if (state.chatStatusTimer) clearInterval(state.chatStatusTimer);
  state.chatStatusTimer = null;
  state.chatStatus = null;
  state.chatStatusLoaded = false;
  updateChatMeta();
}

function startChatStatus(name) {
  stopChatStatus();
  updateChatMeta();
  if (String(name || "").startsWith("ws:")) return;
  let busy = false;
  const poll = async () => {
    if (busy || state.chatSession !== name) return;
    busy = true;
    try {
      const status = await api(`/api/sessions/${encodeURIComponent(name)}/status`);
      if (state.chatSession !== name) return;
      state.chatStatus = status;
      state.chatStatusLoaded = true;
      updateChatMeta();
    } catch {
      if (state.chatSession !== name) return;
      state.chatStatusLoaded = true;
      updateChatMeta();
    } finally {
      busy = false;
    }
  };
  void poll();
  state.chatStatusTimer = setInterval(poll, 3000);
}

function startLivePoll(name) {
  stopLivePoll();
  let busy = false;
  const poll = async () => {
    if (busy || state.chatSession !== name) return;
    busy = true;
    try {
      const data = await api(`/api/live?session=${encodeURIComponent(name)}`);
      if (state.chatSession !== name) return;
      state.live = data;
      if (data.version !== state.liveVersion) {
        state.liveVersion = data.version;
        renderLive(data);
      }
      syncAsk();
      updateChatMeta();
      const ws = String(name).startsWith("ws:") ? findWorkstation(name) : null;
      if (ws && !ws.running && data.inUse === false && data.ended === true && !state.resumingSession) {
        state.liveIdleTicks += 1;
        if (state.liveIdleTicks >= 2) {
          state.liveIdleTicks = 0;
          void resumeWorkstationSession(ws, { quietInUse: true });
        }
      } else {
        state.liveIdleTicks = 0;
      }
    } catch {
      // Keep the last rendered view; auth failures are handled by api().
    } finally {
      busy = false;
    }
  };
  void poll();
  state.liveTimer = setInterval(poll, 1000);
}

function stopLivePoll() {
  clearInterval(state.liveTimer);
  state.liveTimer = null;
}

function liveTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

const MARKDOWN_TABLE_COLS = 16;
const MARKDOWN_TABLE_ROWS = 100;
const MARKDOWN_SPECIAL_LIMIT = 240;
const markdownCache = new Map();

function inlineMarkdown(value) {
  return escapeHtml(value).replace(/`([^`]+)`/g, "<code>$1</code>");
}

function tableAlign(spec) {
  const value = String(spec || "").trim();
  const left = value.startsWith(":");
  const right = value.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  return "left";
}

function tableCells(line, limit = 0) {
  let value = String(line || "").trim();
  if (value.startsWith("|")) value = value.slice(1);
  if (value.endsWith("|")) value = value.slice(0, -1);
  const cells = value.split("|").map((cell) => cell.trim());
  return limit > 0 ? cells.slice(0, limit) : cells;
}

function codeBlock(text, lang = "") {
  const label = lang ? `<div class="live-code-lang">${escapeHtml(lang)}</div>` : "";
  return `<div class="live-code">${label}<pre class="live-pre"><code>${escapeHtml(text)}</code></pre></div>`;
}

function diagramBlock(text) {
  return `<pre class="live-pre live-diagram"><code>${escapeHtml(text)}</code></pre>`;
}

function renderTable(header, specs, rows) {
  const aligns = header.map((_, index) => tableAlign(specs[index]));
  const head = `<thead><tr>${header
    .map((cell, index) => `<th class="live-align-${aligns[index]}">${inlineMarkdown(cell)}</th>`)
    .join("")}</tr></thead>`;
  const body = rows.length
    ? `<tbody>${rows
        .map((row) => `<tr>${header
          .map((_, index) => `<td class="live-align-${aligns[index]}">${inlineMarkdown(row[index] ?? "")}</td>`)
          .join("")}</tr>`)
        .join("")}</tbody>`
    : "";
  return `<div class="live-table-wrap"><table class="live-table">${head}${body}</table></div>`;
}

function isTableStart(lines, index) {
  if (!/^\s*\|/.test(lines[index] || "")) return false;
  const next = lines[index + 1];
  if (!next || !/^\s*\|/.test(next)) return false;
  const header = tableCells(lines[index]);
  const specs = tableCells(next);
  if (header.length === 0 || header.length > MARKDOWN_TABLE_COLS) return false;
  if (specs.length === 0 || specs.length > MARKDOWN_TABLE_COLS) return false;
  return specs.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function renderMarkdown(text) {
  const lines = String(text ?? "").split("\n");
  const out = [];
  let special = 0;
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const fence = /^\s*```([\w+#.-]*)\s*$/.exec(line);
    if (fence) {
      const lang = fence[1];
      const body = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        body.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      out.push(codeBlock(body.join("\n"), lang));
      special += 1;
      if (special > MARKDOWN_SPECIAL_LIMIT) return escapeHtml(text);
      continue;
    }
    if (isTableStart(lines, index)) {
      const header = tableCells(lines[index], MARKDOWN_TABLE_COLS);
      const specs = tableCells(lines[index + 1], MARKDOWN_TABLE_COLS);
      const table = [lines[index], lines[index + 1]];
      index += 2;
      while (index < lines.length && /^\s*\|/.test(lines[index])) {
        table.push(lines[index]);
        index += 1;
      }
      const rows = table.slice(2);
      if (rows.length > MARKDOWN_TABLE_ROWS) {
        out.push(diagramBlock(table.join("\n")));
      } else {
        out.push(renderTable(header, specs, rows.map((row) => tableCells(row, header.length))));
      }
      special += 1;
      if (special > MARKDOWN_SPECIAL_LIMIT) return escapeHtml(text);
      continue;
    }
    if (/[┌┐└┘├┤┬┴┼│─]/.test(line)) {
      const block = [line];
      index += 1;
      while (index < lines.length && /[┌┐└┘├┤┬┴┼│─]/.test(lines[index])) {
        block.push(lines[index]);
        index += 1;
      }
      out.push(diagramBlock(block.join("\n")));
      special += 1;
      if (special > MARKDOWN_SPECIAL_LIMIT) return escapeHtml(text);
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      out.push(`<div class="live-heading live-h${heading[1].length}">${inlineMarkdown(heading[2])}</div>`);
      special += 1;
      if (special > MARKDOWN_SPECIAL_LIMIT) return escapeHtml(text);
      index += 1;
      continue;
    }
    out.push(escapeHtml(line));
    index += 1;
  }
  return out.join("\n");
}

function renderMarkdownCached(text) {
  const key = String(text ?? "");
  if (markdownCache.has(key)) return markdownCache.get(key);
  let html;
  try {
    html = renderMarkdown(key);
  } catch {
    html = escapeHtml(key);
  }
  markdownCache.set(key, html);
  if (markdownCache.size > 300) {
    markdownCache.delete(markdownCache.keys().next().value);
  }
  return html;
}

function renderLive(data) {
  const view = $("#chat-live");
  const list = $("#chat-live-list");
  if (!view || !list) return;
  const items = Array.isArray(data.items) ? data.items : [];
  if (items.length === 0) {
    list.innerHTML = '<div class="live-empty">等待会话输出…</div>';
  } else {
    list.innerHTML = items
      .map((item) => {
        if (item.kind === "tool") {
          const time = item.ts ? ` · ${liveTime(item.ts)}` : "";
          const label = [item.name, item.intent].filter(Boolean).join(" · ");
          const args = item.args ? `\n${item.args}` : "";
          return `<div class="live-msg assistant"><div class="live-role">tool${time}</div><div class="live-tool">${escapeHtml(label + args)}</div></div>`;
        }
        if (item.kind === "user") {
          const time = item.ts ? ` · ${liveTime(item.ts)}` : "";
          return `<div class="live-msg user"><div class="live-role">你${time}</div><div class="live-text">${escapeHtml(item.text)}</div></div>`;
        }
        const time = item.ts ? ` · ${liveTime(item.ts)}` : "";
        const thinking = item.thinking
          ? `<details class="live-thinking"><summary>thinking</summary><pre>${escapeHtml(item.thinking)}</pre></details>`
          : "";
        const text = item.text ? `<div class="live-text">${renderMarkdownCached(item.text)}</div>` : "";
        const tools = (item.tools || [])
          .map((tool) => {
            const label = [tool.name, tool.intent].filter(Boolean).join(" · ");
            const args = tool.args ? `\n${tool.args}` : "";
            return `<div class="live-tool">${escapeHtml(label + args)}</div>`;
          })
          .join("");
        return `<div class="live-msg assistant"><div class="live-role">agent${time}</div>${thinking}${text}${tools}</div>`;
      })
      .join("");
  }
  if (state.livePinned) view.scrollTop = view.scrollHeight;
}

function displayTitle(session) {
  if (!session) return "omp 会话";
  if (session.readOnly) {
    const own = String(session.title || "").trim();
    if (own) return own;
  }
  const hostTitle = String(session.host?.title || session.host?.sessionName || "").trim();
  if (hostTitle && !/^omp-[A-Za-z0-9]+$/.test(hostTitle)) return hostTitle;
  const parts = String(session.cwd || "").split(/[\\/]/).filter(Boolean);
  return parts.length ? `${parts[parts.length - 1]} 会话` : "omp 会话";
}

function statusFor(session) {
  const host = session.host;
  if (!host) return { label: "未就绪", tone: "muted", ready: false };
  if (host.relayConnected === false) return { label: "未连接", tone: "bad", ready: false };
  if (host.inputRequired) return { label: "等待输入", tone: "warn", ready: true };
  if (host.busy) return { label: "运行中", tone: "ok", ready: true };
  return { label: "空闲", tone: "ok", ready: true };
}

function findSession(name) {
  return (state.data?.sessions || []).find((session) => session.name === name) || null;
}

function findWorkstation(name) {
  return (state.data?.workstationSessions || []).find((session) => session.name === name) || null;
}

function findAnySession(name) {
  if (!name) return null;
  return findSession(name) || findWorkstation(name);
}

function renderSession(session) {
  const active = state.chatSession === session.name ? " active" : "";
  const { label, tone, ready } = statusFor(session);
  const readOnly = Boolean(session.readOnly);
  const stateLabel = readOnly ? "查看" : label;
  const stateTone = readOnly ? "muted" : tone;
  const canOpen = ready || readOnly;
  return `
    <div class="session-card${active}${canOpen ? "" : " disabled"}">
      <button type="button" class="session-open" data-open="${escapeHtml(session.name)}"${canOpen ? "" : " disabled"}>
        <span class="session-main">
          <span class="session-title">${escapeHtml(displayTitle(session))}</span>
          <span class="session-cwd">${escapeHtml(session.cwd)}</span>
          <span class="session-last">${escapeHtml(lastOpenedText(session.name))}</span>
        </span>
        <span class="session-state ${stateTone}">
          <span class="dot ${stateTone}"></span>${stateLabel}
        </span>
        <span class="session-chevron" aria-hidden="true">›</span>
      </button>
      <button type="button" class="session-delete" data-delete="${escapeHtml(session.name)}" title="删除会话" aria-label="删除会话">✕</button>
    </div>`;
}

function renderWorkstationSession(session) {
  const active = state.chatSession === session.name ? " active" : "";
  const updated = session.updatedAt ? formatRelative(session.updatedAt) : "";
  const fork = session.fork ? '<span class="session-fork">fork</span>' : "";
  const resuming = state.resumingSession === session.id;
  const running = Boolean(session.running);
  const tone = resuming ? "warn" : running ? "muted" : "ok";
  const hint = resuming
    ? "正在电脑上启动…"
    : `${updated ? `更新：${escapeHtml(updated)} · ` : ""}${running ? (session.canMessage ? "电脑上运行中 · 可发消息" : "电脑上运行中 · 点击查看") : "点击打开"}`;
  const stateLabel = resuming ? "启动中" : running ? (session.canMessage ? "可发消息" : "查看") : "打开";
  return `
    <div class="session-card workstation${active}${resuming ? " disabled" : ""}">
      <button type="button" class="session-open" data-open="${escapeHtml(session.name)}"${resuming ? " disabled" : ""}>
        <span class="session-main">
          <span class="session-title">${escapeHtml(displayTitle(session))}${fork}</span>
          <span class="session-cwd">${escapeHtml(session.cwd)}</span>
          <span class="session-last">${hint}</span>
        </span>
        <span class="session-state ${tone}">
          <span class="dot ${tone}"></span>${stateLabel}
        </span>
        <span class="session-chevron" aria-hidden="true">›</span>
      </button>
    </div>`;
}

function visibleWorkstationSessions(data) {
  const sessions = data?.sessions || [];
  const managed = new Set(
    sessions.map((session) => session.host?.sessionId).filter(Boolean),
  );
  const all = (data?.workstationSessions || []).filter((session) => {
    const title = String(session.title || "").trim();
    const cwd = String(session.cwd || "").replace(/[\\/]+$/, "");
    if (!title && cwd === "/tmp") return false;
    if (cwd === "/tmp" && title === "tmp 会话") return false;
    return true;
  });
  const byId = new Map(all.map((session) => [session.id, session]));
  const rootOf = (session) => {
    let current = session;
    const seen = new Set();
    while (current?.parent && byId.has(current.parent) && !seen.has(current.id)) {
      seen.add(current.id);
      current = byId.get(current.parent);
    }
    return current?.id || session.id;
  };
  const groups = new Map();
  for (const session of all) {
    const root = rootOf(session);
    const list = groups.get(root) ?? [];
    list.push(session);
    groups.set(root, list);
  }
  const chosen = new Set();
  for (const list of groups.values()) {
    const running = list.filter((session) => session.running && !session.ended);
    const pick = (running.length ? running : list)
      .slice()
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    if (pick) chosen.add(pick.id);
  }
  return all.filter(
    (session) => chosen.has(session.id)
      && !managed.has(session.id)
      && !managed.has(session.parent),
  );
}

function renderDrawer() {
  const list = $("#drawer-sessions");
  const sessions = state.data?.sessions || [];
  const workstation = visibleWorkstationSessions(state.data);
  const all = [...sessions, ...workstation];
  if (!all.length) {
    list.innerHTML = `<p class="drawer-empty">暂无会话</p>`;
    return;
  }
  list.innerHTML = all.map((session) => {
    const active = state.chatSession === session.name ? " active" : "";
    if (session.readOnly && session.kind === "workstation") {
      const fork = session.fork ? '<span class="session-fork">fork</span>' : "";
      const updated = session.updatedAt ? formatRelative(session.updatedAt) : "";
      const resuming = state.resumingSession === session.id;
      const running = Boolean(session.running);
      const meta = resuming ? "启动中…" : running ? (session.canMessage ? "电脑上运行 · 可发消息" : "电脑上运行 · 查看") : "点击打开";
      return `
        <div class="drawer-session${active}">
          <button type="button" class="drawer-open" data-switch="${escapeHtml(session.name)}"${resuming ? " disabled" : ""}>
            <span class="drawer-title">${escapeHtml(displayTitle(session))}${fork}</span>
            <span class="drawer-cwd">${escapeHtml(session.cwd)}</span>
            <span class="drawer-meta"><span class="${resuming ? "warn" : running ? "muted" : "ok"}">${meta}</span>${updated ? ` · ${escapeHtml(updated)}` : ""}</span>
          </button>
        </div>`;
    }
    const { label, tone, ready } = statusFor(session);
    const readOnly = Boolean(session.readOnly);
    const stateLabel = readOnly ? "查看" : label;
    const stateTone = readOnly ? "muted" : tone;
    const canOpen = ready || readOnly;
    return `
      <div class="drawer-session${active}">
        <button type="button" class="drawer-open" data-switch="${escapeHtml(session.name)}"${canOpen ? "" : " disabled"}>
          <span class="drawer-title">${escapeHtml(displayTitle(session))}</span>
          <span class="drawer-cwd">${escapeHtml(session.cwd)}</span>
          <span class="drawer-meta"><span class="${stateTone}">${stateLabel}</span> · ${escapeHtml(lastOpenedText(session.name))}</span>
        </button>
        <button type="button" class="drawer-delete" data-delete="${escapeHtml(session.name)}" title="删除会话" aria-label="删除会话">✕</button>
      </div>`;
  }).join("");
}

function render() {
  const data = state.data;
  if (!data) return;
  $("#host-name").textContent = data.name || "电脑";
  setHostStatus("已连接");

  const sessions = data.sessions || [];
  const workstation = visibleWorkstationSessions(data);
  const total = sessions.length + workstation.length;
  $("#session-count").textContent = total ? `${total} 个` : "";
  $("#sessions").innerHTML = sessions.map(renderSession).join("")
    + workstation.map(renderWorkstationSession).join("");

  const empty = $("#empty-state");
  const showEmpty = total === 0;
  empty.classList.toggle("hidden", !showEmpty);
  if (showEmpty) {
    const spinner = empty.querySelector(".spinner");
    const message = $("#empty-message");
    const detail = $("#empty-detail");
    const retry = $("#retry-button");
    spinner.classList.add("hidden");
    detail.classList.add("hidden");
    retry.classList.remove("hidden");
    message.textContent = "暂无会话";
  }

  if ($("#chat-drawer").classList.contains("open")) renderDrawer();
  updateComposerState();
  syncAsk();
  updateNewSessionButton();
  updateChatTitle();
  updateChatMeta();
  updateChatStop();
  updateChatCollab();
}

function validChatUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === "https:") return url.toString();
    if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
      return url.toString();
    }
  } catch {
    // Fall through.
  }
  return null;
}

let drawerOpenedAt = 0;

function openDrawer() {
  if (!state.chatSession) return;
  renderDrawer();
  drawerOpenedAt = Date.now();
  $("#drawer-backdrop").classList.remove("hidden");
  $("#chat-drawer").classList.add("open");
}

function closeDrawer() {
  $("#chat-drawer").classList.remove("open");
  $("#drawer-backdrop").classList.add("hidden");
}

async function openChat(name) {
  const overlay = $("#chat-overlay");
  stopChatStatus();
  stopLivePoll();
  closeDrawer();
  clearTimeout(state.chatReconnectTimer);
  state.chatReconnectTimer = null;
  touchSession(name);
  const session = findAnySession(name);
  if (session?.kind === "workstation" && session.readOnly && !session.running) {
    const outcome = await resumeWorkstationSession(session);
    if (outcome !== "in_use") return;
  }
  const readOnly = Boolean(session?.readOnly);
  state.collabOpen = false;
  state.sendingPrompt = false;
  state.imageProcessing = false;
  state.sendPhase = "";
  resetAsk();
  resetChatImage();
  overlay.classList.remove("collab");
  overlay.classList.toggle("readonly", readOnly);
  $("#chat-back").title = "返回主页";
  $("#chat-current-title").textContent = session ? displayTitle(session) : "";
  $("#chat-current-title").title = session ? displayTitle(session) : "";
  state.chatSession = name;
  state.chatUrl = null;
  state.chatGeneration = null;
  state.chatLinkRefreshing = false;
  updateChatCollab();
  state.live = null;
  state.liveVersion = "";
  state.liveIdleTicks = 0;
  state.livePinned = true;
  $("#chat-frame").src = "about:blank";
  setNativeSession(readOnly ? "" : name);
  hideChatConnecting();
  $("#chat-live").classList.remove("hidden");
  overlay.classList.remove("hidden");
  setComposerVisible(!readOnly);
  const input = $("#chat-input");
  input.value = "";
  input.style.height = "40px";
  startLivePoll(name);
  if (readOnly) updateChatMeta();
  else startChatStatus(name);
  autoGrowComposer();
  updateComposerState();
  updateComposerHeight();
  scheduleChatViewportSync();
  render();
}

let chatViewportFrame = 0;

function syncChatViewport() {
  chatViewportFrame = 0;
  const overlay = $("#chat-overlay");
  if (!overlay || overlay.classList.contains("hidden")) return;
  const viewport = window.visualViewport;
  const covered = viewport
    ? window.innerHeight - viewport.height - viewport.offsetTop
    : 0;
  if (viewport && covered > 48) {
    overlay.style.top = `${viewport.offsetTop}px`;
    overlay.style.height = `${viewport.height}px`;
    overlay.style.bottom = "auto";
  } else {
    overlay.style.top = "";
    overlay.style.height = "";
    overlay.style.bottom = "";
  }
}

function scheduleChatViewportSync() {
  if (chatViewportFrame) return;
  chatViewportFrame = requestAnimationFrame(syncChatViewport);
}

function setComposerVisible(visible) {
  const form = $("#chat-composer");
  const input = $("#chat-input");
  if (!form) return;
  form.classList.toggle("hidden", !visible);
  if (input) input.disabled = !visible;
  if (!visible) {
    const overlay = $("#chat-overlay");
    if (overlay) overlay.style.removeProperty("--composer-height");
  }
}

function updateComposerHeight() {
  const form = $("#chat-composer");
  const overlay = $("#chat-overlay");
  if (!form || !overlay) return;
  if (
    form.classList.contains("hidden")
    || overlay.classList.contains("readonly")
    || overlay.classList.contains("collab")
  ) {
    overlay.style.removeProperty("--composer-height");
    return;
  }
  const height = Math.ceil(form.getBoundingClientRect().height);
  if (height > 0) overlay.style.setProperty("--composer-height", `${height}px`);
}

function autoGrowComposer() {
  const input = $("#chat-input");
  const form = $("#chat-composer");
  if (!input || !form || form.classList.contains("hidden")) return;
  input.style.height = "auto";
  const viewportHeight = window.visualViewport?.height || window.innerHeight;
  const max = Math.max(40, Math.floor(viewportHeight * 0.34));
  const height = Math.min(Math.max(40, input.scrollHeight), max);
  input.style.height = `${height}px`;
  updateComposerHeight();
}

function pendingAsk() {
  const ask = state.live?.pendingAsk;
  if (!ask || !Array.isArray(ask.questions) || ask.questions.length === 0) return null;
  const session = state.chatSession ? findAnySession(state.chatSession) : null;
  if (!session || session.readOnly || state.collabOpen) return null;
  return ask;
}

function updateAskHeight() {
  const panel = $("#ask-panel");
  const overlay = $("#chat-overlay");
  if (!panel || !overlay) return;
  if (panel.classList.contains("hidden")) {
    overlay.style.removeProperty("--ask-height");
    return;
  }
  const height = Math.ceil(panel.getBoundingClientRect().height);
  if (height > 0) {
    overlay.style.setProperty("--ask-height", `${Math.min(height, Math.round(window.innerHeight * 0.64))}px`);
  }
}

function resetAsk() {
  state.askKey = null;
  state.askAnswers = null;
  state.askSubmitting = false;
  state.askError = "";
  const panel = $("#ask-panel");
  if (panel) {
    panel.classList.add("hidden");
    panel.innerHTML = "";
  }
  const overlay = $("#chat-overlay");
  if (overlay) {
    overlay.classList.remove("asking");
    overlay.style.removeProperty("--ask-height");
  }
}

function renderAskQuestion(question, disabled) {
  const answer = state.askAnswers?.[question.id] || { selected: [], custom: "" };
  const custom = answer.custom || "";
  const options = question.options
    .map((option, index) => {
      const on = answer.selected.includes(index) && (question.multi || !custom);
      const marker = question.multi ? (on ? "☑" : "☐") : (on ? "◉" : "○");
      const description = option.description
        ? `<span class="ask-desc">${escapeHtml(option.description)}</span>`
        : "";
      return `<button type="button" class="ask-option${on ? " on" : ""}" data-ask-q="${escapeHtml(question.id)}" data-ask-i="${index}"${disabled}>
        <span class="ask-marker">${marker}</span>
        <span class="ask-copy">
          <span class="ask-label">${escapeHtml(option.label)}</span>
          ${description}
        </span>
      </button>`;
    })
    .join("");
  const header = question.header
    ? `<div class="ask-chip">${escapeHtml(question.header)}</div>`
    : "";
  return `<div class="ask-question" data-ask-question="${escapeHtml(question.id)}">
    ${header}
    <div class="ask-title">${escapeHtml(question.question)}</div>
    <div class="ask-options">${options}</div>
    <label class="ask-custom-wrap">
      <span>其他</span>
      <input type="text" class="ask-custom" data-ask-custom="${escapeHtml(question.id)}" value="${escapeHtml(custom)}" placeholder="自己输入答案…"${disabled} />
    </label>
  </div>`;
}

function renderAsk(ask) {
  const panel = $("#ask-panel");
  if (!panel) return;
  const disabled = state.askSubmitting ? " disabled" : "";
  const hint = ask.questions.length > 1 ? `${ask.questions.length} 个问题` : "点选后提交";
  const error = state.askError
    ? `<div class="ask-error">${escapeHtml(state.askError)}</div>`
    : "";
  panel.innerHTML = `<div class="ask-head">
      <span class="ask-eyebrow">Agent 提问</span>
      <span class="ask-hint">${hint}</span>
    </div>
    ${ask.questions.map((question) => renderAskQuestion(question, disabled)).join("")}
    ${error}
    <div class="ask-actions">
      <button type="button" class="ask-cancel secondary" data-ask-cancel${disabled}>取消</button>
      <button type="button" class="ask-submit primary" data-ask-submit${disabled}>${state.askSubmitting ? "提交中…" : "提交"}</button>
    </div>`;
  requestAnimationFrame(updateAskHeight);
}

function syncAsk() {
  const panel = $("#ask-panel");
  if (!panel) return;
  const ask = pendingAsk();
  if (!ask) {
    resetAsk();
    return;
  }
  if (state.askKey !== ask.toolCallId) {
    state.askKey = ask.toolCallId;
    state.askAnswers = {};
    for (const question of ask.questions) {
      state.askAnswers[question.id] = { selected: [], custom: "" };
    }
    state.askSubmitting = false;
    state.askError = "";
    renderAsk(ask);
  }
  panel.classList.remove("hidden");
  $("#chat-overlay").classList.add("asking");
  updateComposerState();
  requestAnimationFrame(updateAskHeight);
}

function chooseAskOption(questionId, index) {
  const ask = pendingAsk();
  if (!ask || state.askSubmitting) return;
  const question = ask.questions.find((item) => item.id === questionId);
  const answer = state.askAnswers?.[questionId];
  if (!question || !answer) return;
  if (question.multi) {
    const at = answer.selected.indexOf(index);
    if (at >= 0) answer.selected.splice(at, 1);
    else answer.selected.push(index);
    answer.selected.sort((a, b) => a - b);
  } else {
    answer.selected = [index];
    answer.custom = "";
    const input = $("#ask-panel").querySelector(`[data-ask-custom="${CSS.escape(questionId)}"]`);
    if (input) input.value = "";
  }
  const container = $("#ask-panel").querySelector(`[data-ask-question="${CSS.escape(questionId)}"]`);
  if (!container) return;
  container.querySelectorAll("button[data-ask-i]").forEach((button) => {
    const on = answer.selected.includes(Number(button.dataset.askI));
    button.classList.toggle("on", on);
    const marker = button.querySelector(".ask-marker");
    if (marker) {
      marker.textContent = question.multi ? (on ? "☑" : "☐") : (on ? "◉" : "○");
    }
  });
}

async function submitAsk() {
  const ask = pendingAsk();
  const name = state.chatSession;
  if (!ask || !name || state.askSubmitting) return;
  const answers = [];
  for (const question of ask.questions) {
    const answer = state.askAnswers?.[question.id] || { selected: [], custom: "" };
    const custom = String(answer.custom || "").trim();
    const selected = Array.isArray(answer.selected) ? [...answer.selected] : [];
    if (!question.multi && !custom && selected.length !== 1) {
      state.askError = `「${question.question}」还没有选择`;
      renderAsk(ask);
      return;
    }
    answers.push({
      id: question.id,
      selected: custom && !question.multi ? [] : selected,
      custom: custom || undefined,
    });
  }
  state.askSubmitting = true;
  state.askError = "";
  renderAsk(ask);
  try {
    await api(`/api/sessions/${encodeURIComponent(name)}/ask`, {
      method: "POST",
      body: JSON.stringify({ toolCallId: ask.toolCallId, answers }),
      timeout: 30_000,
    });
    resetAsk();
    void loadState({ quiet: true });
  } catch (error) {
    if (!(error instanceof AuthError)) state.askError = error.message;
    state.askSubmitting = false;
    renderAsk(ask);
  }
}

async function cancelAsk() {
  const ask = pendingAsk();
  const name = state.chatSession;
  if (!ask || !name || state.askSubmitting) return;
  state.askSubmitting = true;
  state.askError = "";
  renderAsk(ask);
  try {
    await api(`/api/sessions/${encodeURIComponent(name)}/ask/cancel`, {
      method: "POST",
      body: JSON.stringify({ toolCallId: ask.toolCallId }),
      timeout: 15_000,
    });
    resetAsk();
    void loadState({ quiet: true });
  } catch (error) {
    if (!(error instanceof AuthError)) state.askError = error.message;
    state.askSubmitting = false;
    renderAsk(ask);
  }
}

function wireAskPanel() {
  const panel = $("#ask-panel");
  if (!panel) return;
  panel.addEventListener("click", (event) => {
    const option = event.target.closest("button[data-ask-i]");
    if (option) {
      chooseAskOption(option.dataset.askQ, Number(option.dataset.askI));
      return;
    }
    if (event.target.closest("[data-ask-cancel]")) {
      void cancelAsk();
      return;
    }
    if (event.target.closest("[data-ask-submit]")) {
      void submitAsk();
    }
  });
  panel.addEventListener("input", (event) => {
    const input = event.target.closest("[data-ask-custom]");
    if (!input) return;
    const ask = pendingAsk();
    if (!ask || state.askSubmitting) return;
    const answer = state.askAnswers?.[input.dataset.askCustom];
    if (!answer) return;
    answer.custom = input.value;
    const question = ask.questions.find((item) => item.id === input.dataset.askCustom);
    if (question && !question.multi && input.value.trim()) {
      answer.selected = [];
      const container = input.closest(".ask-question");
      container?.querySelectorAll("button[data-ask-i]").forEach((button) => {
        button.classList.remove("on");
        const marker = button.querySelector(".ask-marker");
        if (marker) marker.textContent = "○";
      });
    }
  });
}

const IMAGE_MAX_EDGE = 2048;
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_SOURCE_MAX_BYTES = 30 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function resetChatImage() {
  if (state.pendingImage?.url?.startsWith("blob:")) {
    URL.revokeObjectURL(state.pendingImage.url);
  }
  state.pendingImage = null;
  const preview = $("#chat-image-preview");
  if (preview) preview.classList.add("hidden");
  const thumb = $("#chat-image-thumb");
  if (thumb) thumb.removeAttribute("src");
  const input = $("#chat-image-input");
  if (input) input.value = "";
  updateComposerHeight();
}

function encodeImage(canvas, type) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, 0.86));
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("image read failed"));
    reader.readAsDataURL(blob);
  });
}

async function chooseChatImage(file) {
  if (!file) return;
  if (!IMAGE_TYPES.has(file.type)) {
    toast("只支持 JPEG、PNG、WebP 图片", true);
    return;
  }
  if (file.size > IMAGE_SOURCE_MAX_BYTES) {
    toast("图片太大，请换一张", true);
    return;
  }
  state.imageProcessing = true;
  updateComposerState();
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    state.imageProcessing = false;
    updateComposerState();
    toast("图片读取失败，请重试", true);
    return;
  }
  try {
    const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas unavailable");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    let blob = await encodeImage(canvas, "image/webp");
    if (!blob) blob = await encodeImage(canvas, "image/jpeg");
    if (!blob) throw new Error("image encode failed");
    if (blob.size > IMAGE_MAX_BYTES) {
      toast("图片压缩后仍然太大，请换一张", true);
      return;
    }
    const url = await blobToDataUrl(blob);
    resetChatImage();
    state.pendingImage = { blob, url };
    const thumb = $("#chat-image-thumb");
    if (thumb) thumb.src = url;
    const preview = $("#chat-image-preview");
    if (preview) preview.classList.remove("hidden");
    autoGrowComposer();
    updateComposerState();
  } catch {
    toast("图片处理失败，请换一张", true);
  } finally {
    bitmap.close?.();
    state.imageProcessing = false;
    updateComposerState();
  }
}

async function uploadChatImage(blob, name) {
  const result = await api(`/api/sessions/${encodeURIComponent(name)}/image`, {
    method: "POST",
    headers: { "content-type": blob.type || "image/jpeg" },
    body: blob,
    timeout: 60_000,
  });
  if (!result?.image?.path) throw new Error("图片上传失败");
  return result.image;
}

function composerStatusText() {
  if (state.imageProcessing) return "正在压缩图片…";
  if (state.sendPhase === "upload") return "正在上传图片…";
  if (state.sendPhase === "prompt") return "正在发送提示词…";
  const session = state.chatSession ? findSession(state.chatSession) : null;
  if (!session || session.readOnly || state.collabOpen) return "";
  if (pendingAsk() || session.host?.inputRequired) return "";
  if (session.host?.busy) return "会话忙，等待当前回合结束…";
  return "";
}

function renderComposerStatus() {
  const status = $("#chat-status");
  const text = $("#chat-status-text");
  if (!status || !text) return;
  const value = composerStatusText();
  if (text.textContent !== value) text.textContent = value;
  status.classList.toggle("hidden", !value);
  updateComposerHeight();
}

function updateComposerState() {
  const input = $("#chat-input");
  const send = $("#chat-send");
  const imageButton = $("#chat-image");
  if (!input || !send) return;
  const session = state.chatSession ? findSession(state.chatSession) : null;
  const ask = pendingAsk();
  const waiting = Boolean(session?.host?.inputRequired) || Boolean(ask);
  const visible = Boolean(session) && !session.readOnly && !state.collabOpen;
  input.placeholder = ask
    ? "请先回答上方问题"
    : waiting
      ? "会话等待确认，请打开 Collab"
      : "输入提示词…";
  input.disabled = !visible || waiting || state.sendingPrompt;
  send.disabled = !visible
    || waiting
    || state.sendingPrompt
    || state.imageProcessing
    || (!input.value.trim() && !state.pendingImage);
  send.classList.toggle("sending", Boolean(state.sendingPrompt));
  if (imageButton) imageButton.disabled = !visible
    || waiting
    || state.sendingPrompt
    || state.imageProcessing;
  renderComposerStatus();
}

async function sendChatPrompt() {
  if (!state.chatSession || state.collabOpen || state.sendingPrompt) return;
  const name = state.chatSession;
  const input = $("#chat-input");
  const text = input.value;
  const image = state.pendingImage;
  if (!text.trim() && !image) return;
  const session = findSession(name);
  if (!session || session.host?.inputRequired) return;
  state.sendingPrompt = true;
  state.sendPhase = image ? "upload" : "prompt";
  updateComposerState();
  try {
    let imagePath = null;
    if (image) {
      const uploaded = await uploadChatImage(image.blob, name);
      imagePath = uploaded.path;
      if (state.chatSession === name) {
        state.sendPhase = "prompt";
        updateComposerState();
      }
    }
    await api(`/api/sessions/${encodeURIComponent(name)}/prompt`, {
      method: "POST",
      body: JSON.stringify({ text, ...(imagePath ? { image: imagePath } : {}) }),
      timeout: 20_000,
    });
    if (state.chatSession !== name) return;
    resetChatImage();
    input.value = "";
    autoGrowComposer();
    state.livePinned = true;
    void loadState({ quiet: true });
  } catch (error) {
    if (!(error instanceof AuthError) && state.chatSession === name) toast(error.message, true);
  } finally {
    if (state.chatSession === name) {
      state.sendPhase = "";
      state.sendingPrompt = false;
      updateComposerState();
      input.focus();
    }
  }
}

function collabAccess(session) {
  if (!session) return "view";
  return session.canMessage || !session.readOnly ? "control" : "view";
}

function updateChatCollab() {
  const button = $("#chat-collab");
  if (!button) return;
  const session = state.chatSession ? findAnySession(state.chatSession) : null;
  const visible = Boolean(session && (session.canMessage || state.collabOpen));
  button.classList.toggle("hidden", !visible);
  button.classList.toggle("active", state.collabOpen);
  button.textContent = state.collabOpen ? "实时" : "房间";
  button.title = state.collabOpen ? "回到实时消息" : "打开 Collab 房间发送消息";
}

async function openCollabView() {
  const name = state.chatSession;
  const session = name ? findAnySession(name) : null;
  if (!name || !session) return;
  if (state.collabOpen) {
    closeCollabView();
    return;
  }
  state.collabOpen = true;
  state.chatUrl = null;
  state.chatGeneration = null;
  resetAsk();
  resetChatImage();
  const overlay = $("#chat-overlay");
  overlay.classList.add("collab");
  $("#chat-back").title = "返回实时消息";
  updateChatCollab();
  $("#chat-frame").src = "about:blank";
  showChatConnecting(false);
  updateComposerState();
  updateComposerHeight();
  try {
    const access = collabAccess(session);
    const link = await api(`/api/sessions/${encodeURIComponent(name)}/link?access=${access}`);
    if (!state.collabOpen || state.chatSession !== name) return;
    const url = validChatUrl(link.url);
    if (!url) throw new Error("无效的会话链接");
    state.chatUrl = url;
    state.chatGeneration = Number(link.generation) || null;
    loadChatFrame();
  } catch (error) {
    if (state.collabOpen && state.chatSession === name) closeCollabView();
    if (!(error instanceof AuthError)) toast(error.message, true);
  }
}

function closeCollabView() {
  if (!state.collabOpen) return;
  state.collabOpen = false;
  state.chatUrl = null;
  state.chatGeneration = null;
  clearTimeout(state.chatReconnectTimer);
  state.chatReconnectTimer = null;
  $("#chat-frame").src = "about:blank";
  hideChatConnecting();
  $("#chat-overlay").classList.remove("collab");
  $("#chat-back").title = "返回主页";
  updateChatCollab();
  const session = state.chatSession ? findAnySession(state.chatSession) : null;
  setComposerVisible(Boolean(session) && !session.readOnly);
  if (session && !session.readOnly) autoGrowComposer();
  syncAsk();
  updateComposerState();
  updateComposerHeight();
  const live = $("#chat-live");
  if (live && state.livePinned) live.scrollTop = live.scrollHeight;
}

function handleChatResize() {
  scheduleChatViewportSync();
  autoGrowComposer();
  updateComposerHeight();
  updateAskHeight();
}

function updateChatStop() {
  const button = $("#chat-stop");
  if (!button) return;
  const session = state.chatSession ? findSession(state.chatSession) : null;
  const visible = Boolean(session && !session.readOnly);
  button.classList.toggle("hidden", !visible);
  button.disabled = !visible;
}

async function stopChatSession() {
  const name = state.chatSession;
  if (!name) return;
  const session = findSession(name);
  if (!session || session.readOnly) {
    toast("只能停止手机端启动的 tmux 会话", true);
    return;
  }
  const confirmed = await showConfirm({
    title: "停止电脑会话",
    message: "会停止手机启动的 tmux 宿主。\n\n会话历史保留，电脑之后仍可 resume。",
    confirmText: "停止",
    tone: "danger",
  });
  if (!confirmed) return;
  const button = $("#chat-stop");
  if (button) button.disabled = true;
  try {
    await api(`/api/sessions/${encodeURIComponent(name)}/stop`, { method: "POST" });
    closeChat();
    await loadState({ quiet: true, force: true });
    toast("已停止电脑上的会话");
  } catch (error) {
    if (!(error instanceof AuthError)) toast(error.message, true);
  } finally {
    updateChatStop();
  }
}

function closeChat() {
  closeDrawer();
  stopChatStatus();
  stopLivePoll();
  clearTimeout(state.chatReconnectTimer);
  state.chatReconnectTimer = null;
  state.collabOpen = false;
  state.sendingPrompt = false;
  state.imageProcessing = false;
  state.sendPhase = "";
  resetAsk();
  resetChatImage();
  $("#chat-frame").src = "about:blank";
  hideChatConnecting();
  const overlay = $("#chat-overlay");
  overlay.classList.add("hidden");
  overlay.classList.remove("readonly", "collab");
  overlay.style.top = "";
  overlay.style.height = "";
  overlay.style.bottom = "";
  overlay.style.removeProperty("--composer-height");
  $("#chat-back").title = "返回主页";
  $("#chat-input").value = "";
  $("#chat-input").style.height = "";
  setComposerVisible(false);
  $("#chat-live").classList.add("hidden");
  state.chatSession = null;
  state.chatUrl = null;
  state.chatGeneration = null;
  state.chatLinkRefreshing = false;
  setNativeSession("");
  state.live = null;
  state.liveVersion = "";
  state.liveIdleTicks = 0;
  state.livePinned = true;
  updateChatTitle();
  updateChatMeta();
  updateChatCollab();
  render();
}

function switchSession(name) {
  if (!name) return;
  closeDrawer();
  if (name === state.chatSession) return;
  void openChat(name);
}

function refreshChatLinkIfStale() {
  if (!state.collabOpen || !state.chatSession || state.chatLinkRefreshing) return;
  const session = findAnySession(state.chatSession);
  const generation = Number(session?.host?.generation) || 0;
  if (!generation || !state.chatGeneration) return;
  if (generation > state.chatGeneration) void refreshChatLink(false);
}

async function refreshChatLink(force) {
  if (!state.collabOpen || !state.chatSession || state.chatLinkRefreshing) return;
  const name = state.chatSession;
  const access = collabAccess(findAnySession(name));
  state.chatLinkRefreshing = true;
  try {
    const link = await api(`/api/sessions/${encodeURIComponent(name)}/link?access=${access}`);
    if (state.chatSession !== name || !state.collabOpen) return;
    const url = validChatUrl(link.url);
    if (!url) return;
    const changed = url !== state.chatUrl;
    state.chatUrl = url;
    state.chatGeneration = Number(link.generation) || state.chatGeneration;
    if (changed || force) reloadChatFrame();
  } catch {
    if (state.chatSession === name && state.collabOpen) reloadChatFrame();
  } finally {
    state.chatLinkRefreshing = false;
  }
}

let chatHiddenAt = 0;

let chatConnectTimer = null;

function showChatConnecting(retry = false) {
  const loading = $("#chat-loading");
  if (!loading) return;
  const text = $("#chat-loading-text");
  if (text) text.textContent = "正在连接…";
  $("#chat-retry")?.classList.toggle("hidden", !retry);
  loading.classList.remove("hidden");
}

function hideChatConnecting() {
  clearTimeout(chatConnectTimer);
  chatConnectTimer = null;
  $("#chat-loading")?.classList.add("hidden");
  $("#chat-retry")?.classList.add("hidden");
}

function startChatConnectWatch() {
  clearTimeout(chatConnectTimer);
  showChatConnecting(false);
  const name = state.chatSession;
  const startedAt = Date.now();
  setTimeout(() => {
    if (state.chatSession === name) hideChatConnecting();
  }, 750);
  const tick = async () => {
    if (!name || state.chatSession !== name) return;
    try {
      const data = await api("/api/state");
      if (state.chatSession !== name) return;
      const session = (data.sessions || []).find((entry) => entry.name === name)
        || (data.workstationSessions || []).find((entry) => entry.name === name);
      const participants = Number(session?.host?.participants) || 0;
      const relayConnected = session?.host?.relayConnected !== false;
      if (relayConnected && participants >= 2) {
        hideChatConnecting();
        return;
      }
    } catch {
      // Keep the connecting hint and try again.
    }
    if (Date.now() - startedAt >= 12_000) {
      showChatConnecting(true);
      return;
    }
    chatConnectTimer = setTimeout(tick, 1500);
  };
  chatConnectTimer = setTimeout(tick, 1500);
}

function loadChatFrame() {
  if (!state.chatSession || !state.chatUrl) return;
  const frame = $("#chat-frame");
  const target = new URL(state.chatUrl);
  target.searchParams.set("_open", String(Date.now()));
  showChatConnecting(false);
  startChatConnectWatch();
  frame.src = target.toString();
}

function reloadChatFrame() {
  loadChatFrame();
}

function scheduleChatReconnect() {
  if (!state.collabOpen || !state.chatSession) return;
  clearTimeout(state.chatReconnectTimer);
  state.chatReconnectTimer = setTimeout(() => {
    if (state.collabOpen && state.chatSession) void refreshChatLink(true);
  }, 250);
}

window.ompMobileOnResume = (elapsed) => {
  if (!state.collabOpen || !state.chatSession) return;
  if (Number.isFinite(elapsed) && elapsed >= 1500) {
    scheduleChatReconnect();
  } else if (chatHiddenAt > 0 && Date.now() - chatHiddenAt >= 1500) {
    scheduleChatReconnect();
  }
};

function nativeApi() {
  const api = window.OmpNative;
  return api && typeof api.getConfig === "function" ? api : null;
}

function readNativeConfig() {
  const api = nativeApi();
  if (!api) return null;
  try {
    const value = JSON.parse(api.getConfig());
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function minutesToTime(value, fallback) {
  const minutes = Number.isInteger(value) && value >= 0 && value < 24 * 60 ? value : fallback;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function timeToMinutes(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || ""));
  if (!match) return -1;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 0 && minutes < 24 * 60 ? minutes : -1;
}

function setTestResult(text, isError = false) {
  const node = $("#settings-test-result");
  node.textContent = text;
  node.classList.toggle("error", isError);
  node.classList.remove("hidden");
}

function populateNotificationSettings(cfg) {
  const enabled = Boolean(cfg);
  $("#settings-notify").checked = enabled ? cfg.notifications !== false : true;
  const poll = $("#settings-poll");
  const pollMs = enabled && Number(cfg.pollIntervalMs) > 0 ? String(cfg.pollIntervalMs) : "2000";
  if (![...poll.options].some((option) => option.value === pollMs)) {
    const option = document.createElement("option");
    option.value = pollMs;
    option.textContent = `${Math.round(Number(pollMs) / 1000)} 秒`;
    poll.append(option);
  }
  poll.value = pollMs;
  const dnd = enabled && Number.isInteger(cfg.dndStart) && cfg.dndStart >= 0
    && Number.isInteger(cfg.dndEnd) && cfg.dndEnd >= 0;
  $("#settings-dnd").checked = dnd;
  $("#settings-dnd-start").value = minutesToTime(enabled ? cfg.dndStart : -1, 22 * 60);
  $("#settings-dnd-end").value = minutesToTime(enabled ? cfg.dndEnd : -1, 8 * 60);
  for (const selector of ["#settings-notify", "#settings-poll", "#settings-dnd", "#settings-dnd-start", "#settings-dnd-end"]) {
    $(selector).disabled = !enabled;
  }
  $("#settings-notify-hint").textContent = enabled
    ? "后台轮询读取当前会话状态，回合结束后发系统通知。"
    : "PWA 没有后台轮询，通知只在 APK 中生效。";
  updateDndEnabled();
}

function updateDndEnabled() {
  const off = !nativeApi() || !$("#settings-dnd").checked;
  $("#settings-dnd-start").disabled = off;
  $("#settings-dnd-end").disabled = off;
}

function applyNotificationSettings() {
  const api = nativeApi();
  if (!api) return;
  const dnd = $("#settings-dnd").checked;
  try {
    api.setNotificationsEnabled($("#settings-notify").checked);
    api.setPollIntervalMs(Number($("#settings-poll").value) || 2000);
    api.setDnd(
      dnd ? timeToMinutes($("#settings-dnd-start").value) : -1,
      dnd ? timeToMinutes($("#settings-dnd-end").value) : -1,
    );
  } catch {
    // Older APKs may not expose every setter.
  }
}

function populateAppearanceSettings() {
  $("#settings-font").value = state.settings.font;
  $("#settings-theme").value = state.settings.theme;
  $("#settings-density").value = state.settings.density;
}

function populateBehaviorSettings() {
  $("#settings-auto-resume").checked = state.settings.autoResume;
  $("#settings-send").value = state.settings.send;
  const select = $("#settings-cwd");
  const roots = state.data?.roots || [];
  const current = String(state.settings.cwd || "");
  const known = roots.includes(current);
  select.innerHTML = `<option value="">跟随最近会话所在目录</option>`
    + roots.map((root) => `<option value="${escapeHtml(root)}">${escapeHtml(root)}</option>`).join("")
    + (!known && current ? `<option value="${escapeHtml(current)}">${escapeHtml(current)}</option>` : "");
  select.value = known || current ? current : "";
}

const BRIDGE_FIELDS = [
  { key: "displayName", label: "主机显示名", type: "text" },
  { key: "roots", label: "工作目录白名单（每行一个）", type: "lines" },
  { key: "sessionDir", label: "会话目录", type: "text" },
  { key: "terminal", label: "启用 Shell 终端", type: "checkbox" },
  { key: "startTimeoutMs", label: "启动超时（毫秒）", type: "number" },
  { key: "linkTimeoutMs", label: "取链接超时（毫秒）", type: "number" },
  { key: "maxUploadBytes", label: "图片上传上限（字节）", type: "number" },
  { key: "relayUrl", label: "Collab 中继地址", type: "text" },
  { key: "collabWebUrl", label: "Collab Web 地址", type: "text" },
  { key: "ompBin", label: "omp 可执行文件", type: "text" },
  { key: "tmuxBin", label: "tmux 可执行文件", type: "text" },
  { key: "deepseekApiKey", label: "DeepSeek API key", type: "password" },
  { key: "deepseekBaseUrl", label: "DeepSeek API 地址", type: "text" },
  { key: "usdCnyRate", label: "美元兑人民币汇率", type: "number" },
  { key: "sessionEnv.OMP_PROFILE", label: "OMP_PROFILE", type: "text" },
  { key: "sessionEnv.PI_CODING_AGENT_DIR", label: "PI_CODING_AGENT_DIR", type: "text" },
];

const BRIDGE_SOURCE_LABELS = {
  env: "环境变量",
  file: "配置文件",
  default: "默认值",
};

function bridgeConfigValue(config, key) {
  if (key.startsWith("sessionEnv.")) {
    return config.values.sessionEnv?.[key.slice("sessionEnv.".length)] ?? "";
  }
  return config.values[key];
}

function bridgeConfigSource(config, key) {
  if (key.startsWith("sessionEnv.")) {
    return config.sources[key] || config.sources.sessionEnv || "default";
  }
  return config.sources[key] || "default";
}

function renderBridgeConfig() {
  const form = $("#bridge-config-form");
  const config = state.bridgeConfig;
  if (!config) {
    form.innerHTML = "";
    $("#bridge-config-status").textContent = state.bridgeConfigError || "读取失败";
    return;
  }
  $("#bridge-config-status").textContent = "环境变量优先于这里的值。改动需要重启 bridge 后生效。";
  form.innerHTML = BRIDGE_FIELDS.map((field) => {
    const source = bridgeConfigSource(config, field.key);
    const locked = source === "env";
    const value = bridgeConfigValue(config, field.key);
    const label = `${escapeHtml(field.label)}<span class="source-badge source-${source}">${BRIDGE_SOURCE_LABELS[source] || source}</span>`;
    const disabled = locked ? " disabled" : "";
    if (field.type === "checkbox") {
      return `<label class="switch-row"><input type="checkbox" data-bridge-key="${escapeHtml(field.key)}"${value ? " checked" : ""}${disabled} /><span>${label}</span></label>`;
    }
    if (field.type === "lines") {
      const text = Array.isArray(value) ? value.join("\n") : String(value ?? "");
      return `<label>${label}<textarea rows="3" data-bridge-key="${escapeHtml(field.key)}"${disabled}>${escapeHtml(text)}</textarea></label>`;
    }
    if (field.type === "password") {
      const placeholder = config.hasDeepseekApiKey ? "已配置，留空不改" : "未配置";
      const clear = config.hasDeepseekApiKey && !locked
        ? `<label class="switch-row"><input type="checkbox" data-bridge-clear="${escapeHtml(field.key)}" /><span>清除已保存的 key</span></label>`
        : "";
      return `<label>${label}<input type="password" autocomplete="off" spellcheck="false" placeholder="${placeholder}" data-bridge-key="${escapeHtml(field.key)}"${disabled} /></label>${clear}`;
    }
    const inputType = field.type === "number" ? "number" : "text";
    return `<label>${label}<input type="${inputType}" autocomplete="off" spellcheck="false" value="${escapeHtml(String(value ?? ""))}" data-bridge-key="${escapeHtml(field.key)}"${disabled} /></label>`;
  }).join("");
}

async function loadBridgeConfig() {
  const loadId = (state.bridgeLoadId || 0) + 1;
  state.bridgeLoadId = loadId;
  state.bridgeConfigError = "";
  $("#bridge-config-status").textContent = "读取中…";
  try {
    const config = await api("/api/config");
    if (state.bridgeLoadId !== loadId) return;
    state.bridgeConfig = config;
    renderBridgeConfig();
  } catch (error) {
    if (state.bridgeLoadId !== loadId) return;
    if (error instanceof AuthError) return;
    state.bridgeConfig = null;
    state.bridgeConfigError = `读取失败：${error.message}`;
    renderBridgeConfig();
  }
}

function sameBridgeValue(field, input, config) {
  if (field.type === "password") return false;
  const original = bridgeConfigValue(config, field.key);
  if (field.type === "checkbox") return input.checked === Boolean(original);
  if (field.type === "lines") {
    const next = input.value.split("\n").map((line) => line.trim()).filter(Boolean);
    const previous = Array.isArray(original)
      ? original
      : [String(original ?? "")].filter(Boolean);
    return next.length === previous.length && next.every((value, index) => value === previous[index]);
  }
  if (field.type === "number") return Number(input.value) === Number(original);
  return input.value.trim() === String(original ?? "");
}

function collectBridgePatch() {
  const patch = {};
  for (const field of BRIDGE_FIELDS) {
    const input = $(`[data-bridge-key="${field.key}"]`);
    if (!input) continue;
    if (field.type === "password" && $(`[data-bridge-clear="${field.key}"]`)?.checked) {
      patch[field.key] = "";
      continue;
    }
    if (input.disabled) continue;
    if (field.type === "password" && !input.value.trim()) {
      // 留空表示保持当前 key。
      continue;
    }
    if (sameBridgeValue(field, input, state.bridgeConfig)) continue;
    if (field.type === "checkbox") {
      patch[field.key] = input.checked;
      continue;
    }
    if (field.type === "lines") {
      patch[field.key] = input.value.split("\n").map((line) => line.trim()).filter(Boolean);
      continue;
    }
    if (field.type === "number") {
      if (String(input.value).trim() === "") continue;
      patch[field.key] = Number(input.value);
      continue;
    }
    patch[field.key] = input.value.trim();
  }
  const nested = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!key.startsWith("sessionEnv.")) continue;
    delete patch[key];
    nested[key.slice("sessionEnv.".length)] = value;
  }
  if (Object.keys(nested).length) patch.sessionEnv = nested;
  return patch;
}

async function saveBridgeConfig() {
  if (state.bridgeConfigSaving) return;
  const patch = collectBridgePatch();
  if (!Object.keys(patch).length) {
    toast("没有可保存的参数", true);
    return;
  }
  state.bridgeConfigSaving = true;
  const button = $("#bridge-config-save");
  button.disabled = true;
  button.textContent = "保存中…";
  try {
    const result = await api("/api/config", {
      method: "PUT",
      body: JSON.stringify(patch),
    });
    const ignored = result.ignoredByEnv?.length
      ? `。${result.ignoredByEnv.join("、")} 由环境变量控制，未生效`
      : "";
    await loadBridgeConfig();
    $("#bridge-config-status").textContent = `已保存${ignored}。重启 bridge 后生效。`;
    $("#bridge-restart").classList.remove("hidden");
    toast("参数已保存");
  } catch (error) {
    if (!(error instanceof AuthError)) toast(error.message, true);
  } finally {
    state.bridgeConfigSaving = false;
    button.disabled = false;
    button.textContent = "保存参数";
  }
}

async function restartBridge() {
  const confirmed = await showConfirm({
    title: "重启 bridge",
    message: "重启会中断当前连接，手机页面会在 bridge 回来后自动刷新。没有守护进程时 bridge 不会自行回来。",
    confirmText: "重启",
    tone: "danger",
  });
  if (!confirmed) return;
  try {
    await api("/api/config/restart", {
      method: "POST",
      body: JSON.stringify({ confirm: true }),
    });
  } catch (error) {
    if (!(error instanceof AuthError)) toast(error.message, true);
    return;
  }
  $("#bridge-config-status").textContent = "正在重启…";
  const started = Date.now();
  const timer = setInterval(async () => {
    try {
      const response = await fetch(`/healthz?t=${Date.now()}`, { cache: "no-store" });
      if (response.ok) {
        clearInterval(timer);
        location.reload();
        return;
      }
    } catch {
      // Still restarting.
    }
    if (Date.now() - started > 40_000) {
      clearInterval(timer);
      $("#bridge-config-status").textContent = "bridge 没有重新上线，请检查守护进程。";
    }
  }, 1000);
}

async function testConnection() {
  const token = $("#settings-token").value.trim();
  if (!token) {
    setTestResult("先填访问令牌", true);
    return;
  }
  const native = nativeApi();
  if (native && typeof native.testConnection === "function") {
    setTestResult("测试中…");
    try {
      native.testConnection($("#settings-url").value.trim(), token);
    } catch {
      setTestResult("测试失败：原生桥接不可用", true);
    }
    return;
  }
  setTestResult("测试中…");
  try {
    const response = await fetch("/api/health", {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    const body = await response.json().catch(() => ({}));
    if (response.ok) {
      setTestResult(`连接正常，bridge ${body.version || ""}`.trim());
    } else if (response.status === 401) {
      setTestResult("令牌无效", true);
    } else {
      setTestResult(`连接失败（${response.status}）`, true);
    }
  } catch {
    setTestResult("连接失败，请检查地址与网络", true);
  }
}

window.ompNativeConnectionTest = (result) => {
  let value = result;
  try {
    value = typeof result === "string" ? JSON.parse(result) : result;
  } catch {
    value = null;
  }
  if (value?.ok) {
    setTestResult(`连接正常，bridge ${value.version || ""}`.trim());
  } else {
    setTestResult(`连接失败：${value?.error || "无法访问"}`, true);
  }
};

function openSettings() {
  const cfg = readNativeConfig();
  state.nativeConfig = cfg;
  $("#settings-token").value = state.token;
  const urlInput = $("#settings-url");
  if (cfg) {
    urlInput.value = cfg.url || `${location.origin}/`;
    urlInput.disabled = false;
    $("#settings-url-hint").classList.add("hidden");
    $("#native-setup-button").classList.remove("hidden");
  } else {
    const legacySetup = typeof window.OmpNative?.openSetup === "function";
    urlInput.value = `${location.origin}/`;
    urlInput.disabled = true;
    const hint = $("#settings-url-hint");
    hint.textContent = legacySetup
      ? "当前 APK 版本较旧，改地址请用下方原生设置页。"
      : "PWA 的地址由当前页面决定。要换地址，直接用浏览器打开新地址。";
    hint.classList.remove("hidden");
    $("#native-setup-button").classList.toggle("hidden", !legacySetup);
  }
  $("#settings-test-result").classList.add("hidden");
  populateNotificationSettings(cfg);
  populateAppearanceSettings();
  populateBehaviorSettings();
  $("#settings-overlay").scrollTop = 0;
  $("#settings-overlay").classList.remove("hidden");
  void loadBridgeConfig();
}

function closeSettings() {
  $("#settings-overlay").classList.add("hidden");
}

let confirmResolve = null;

function showConfirm({
  title = "确认",
  message = "",
  confirmText = "确定",
  tone = "primary",
} = {}) {
  if (confirmResolve) {
    const previous = confirmResolve;
    confirmResolve = null;
    previous(false);
  }
  $("#confirm-title").textContent = title;
  $("#confirm-message").textContent = message;
  const ok = $("#confirm-ok");
  ok.textContent = confirmText;
  ok.className = tone === "danger" ? "danger" : "primary";
  $("#confirm-overlay").classList.remove("hidden");
  $("#confirm-cancel").focus();
  return new Promise((resolve) => {
    confirmResolve = resolve;
  });
}

function closeConfirm(value) {
  const resolve = confirmResolve;
  confirmResolve = null;
  $("#confirm-overlay").classList.add("hidden");
  if (resolve) resolve(value);
}

function closeTopOverlay() {
  if (!$("#confirm-overlay").classList.contains("hidden")) {
    closeConfirm(false);
    return true;
  }
  if ($("#chat-drawer").classList.contains("open")) {
    closeDrawer();
    return true;
  }
  if (!$("#settings-overlay").classList.contains("hidden")) {
    closeSettings();
    return true;
  }
  if (!$("#chat-overlay").classList.contains("hidden")) {
    closeChat();
    return true;
  }
  return false;
}

function saveToken(token) {
  const value = String(token || "").trim();
  if (!value) {
    toast("访问令牌不能为空", true);
    return;
  }
  closeChat();
  localStorage.setItem(TOKEN_KEY, value);
  try {
    if (window.OmpNative && typeof window.OmpNative.setToken === "function") {
      window.OmpNative.setToken(value);
    }
  } catch {
    // Browser/PWA: no native bridge.
  }
  const authError = $("#auth-error");
  authError.textContent = "";
  authError.classList.add("hidden");
  state.token = value;
  state.data = null;
  state.autoStarting = false;
  state.autoOpened = false;
  state.autoStartAttempted = false;
  state.autoStartError = "";
  state.creatingSession = false;
  state.deepseek = null;
  state.deepseekFetchedAt = 0;
  state.deepseekError = "";
  setAuthVisible(false);
  showConnecting();
  void loadState({ force: true });
}

function logout() {
  closeChat();
  localStorage.removeItem(TOKEN_KEY);
  try {
    if (window.OmpNative && typeof window.OmpNative.setToken === "function") {
      window.OmpNative.setToken("");
    }
  } catch {
    // Browser/PWA: no native bridge.
  }
  const authError = $("#auth-error");
  authError.textContent = "";
  authError.classList.add("hidden");
  state.token = "";
  state.data = null;
  state.autoStarting = false;
  state.autoOpened = false;
  state.autoStartAttempted = false;
  state.autoStartError = "";
  state.creatingSession = false;
  state.deepseek = null;
  state.deepseekFetchedAt = 0;
  state.deepseekError = "";
  closeSettings();
  setAuthVisible(true);
}

function refresh() {
  if (!state.autoStarting) {
    state.autoStartAttempted = false;
    state.autoStartError = "";
  }
  void loadState({ force: true });
  void loadDeepSeek({ force: true });
}

function wireDrawerGesture() {
  const edge = $("#drawer-edge");
  let gesture = null;
  edge.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    gesture = { x: event.clientX, y: event.clientY, moved: false };
    try {
      edge.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a convenience; swipes still work without it.
    }
  });
  edge.addEventListener("pointermove", (event) => {
    if (!gesture) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) gesture.moved = true;
    if (dx > 44 && Math.abs(dx) > Math.abs(dy) * 1.15) {
      gesture = null;
      openDrawer();
    }
  });
  edge.addEventListener("pointerup", () => {
    const current = gesture;
    gesture = null;
    if (current && !current.moved) openDrawer();
  });
  edge.addEventListener("pointercancel", () => {
    gesture = null;
  });
  edge.addEventListener("click", () => {
    if (!gesture && state.chatSession) openDrawer();
  });
}

function wireEvents() {
  $("#auth-form").addEventListener("submit", (event) => {
    event.preventDefault();
    saveToken($("#token-input").value);
  });

  $("#refresh-button").addEventListener("click", refresh);
  $("#new-session-button").addEventListener("click", createSession);

  $("#settings-button").addEventListener("click", openSettings);
  $("#settings-close").addEventListener("click", closeSettings);
  $("#settings-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const token = $("#settings-token").value.trim();
    if (!token) {
      setTestResult("访问令牌不能为空", true);
      return;
    }
    const cfg = state.nativeConfig;
    if (cfg) {
      const url = $("#settings-url").value.trim();
      try {
        if (typeof window.OmpNative.setToken === "function") {
          window.OmpNative.setToken(token);
        }
        if (url && url !== cfg.url && typeof window.OmpNative.setUrl === "function") {
          localStorage.setItem(TOKEN_KEY, token);
          window.OmpNative.setUrl(url);
          return;
        }
      } catch {
        // Fall through to the web-only save.
      }
    }
    saveToken(token);
    closeSettings();
  });
  $("#settings-test").addEventListener("click", () => void testConnection());
  $("#native-setup-button").addEventListener("click", () => {
    try {
      window.OmpNative?.openSetup?.();
    } catch {
      // Browser/PWA: no native bridge.
    }
  });
  $("#logout-button").addEventListener("click", logout);

  $("#settings-font").addEventListener("change", (event) => {
    updateSettings({ font: event.target.value });
  });
  $("#settings-theme").addEventListener("change", (event) => {
    updateSettings({ theme: event.target.value });
  });
  $("#settings-density").addEventListener("change", (event) => {
    updateSettings({ density: event.target.value });
  });
  $("#settings-auto-resume").addEventListener("change", (event) => {
    updateSettings({ autoResume: event.target.checked });
    if (event.target.checked) {
      state.autoOpened = false;
      maybeAutoOpenSession();
    } else {
      state.autoOpened = false;
    }
  });
  $("#settings-send").addEventListener("change", (event) => {
    updateSettings({ send: event.target.value });
  });
  $("#settings-cwd").addEventListener("change", (event) => {
    updateSettings({ cwd: event.target.value });
  });
  $("#settings-notify").addEventListener("change", applyNotificationSettings);
  $("#settings-poll").addEventListener("change", applyNotificationSettings);
  $("#settings-dnd").addEventListener("change", () => {
    updateDndEnabled();
    applyNotificationSettings();
  });
  $("#settings-dnd-start").addEventListener("change", applyNotificationSettings);
  $("#settings-dnd-end").addEventListener("change", applyNotificationSettings);
  $("#bridge-config-form").addEventListener("change", (event) => {
    const key = event.target.dataset?.bridgeClear;
    if (!key) return;
    const input = $(`[data-bridge-key="${key}"]`);
    if (!input) return;
    input.value = "";
    input.disabled = event.target.checked;
  });
  $("#bridge-config-save").addEventListener("click", () => void saveBridgeConfig());
  $("#bridge-restart").addEventListener("click", () => void restartBridge());

  $("#sessions").addEventListener("click", (event) => {
    const remove = event.target.closest("button[data-delete]");
    if (remove) {
      void deleteSession(remove.dataset.delete);
      return;
    }
    const open = event.target.closest("button[data-open]");
    if (open && !open.disabled) void openChat(open.dataset.open);
  });

  $("#chat-drawer").addEventListener("click", (event) => {
    const remove = event.target.closest("button[data-delete]");
    if (remove) {
      void deleteSession(remove.dataset.delete);
      return;
    }
    const open = event.target.closest("button[data-switch]");
    if (open && !open.disabled) switchSession(open.dataset.switch);
  });

  $("#chat-back").addEventListener("click", () => {
    if (state.collabOpen) {
      closeCollabView();
      return;
    }
    closeChat();
  });
  $("#chat-collab")?.addEventListener("click", () => {
    void openCollabView();
  });
  $("#chat-stop")?.addEventListener("click", () => {
    void stopChatSession();
  });
  $("#confirm-cancel").addEventListener("click", () => closeConfirm(false));
  $("#confirm-ok").addEventListener("click", () => closeConfirm(true));
  $("#confirm-overlay").addEventListener("click", (event) => {
    if (event.target.id === "confirm-overlay") closeConfirm(false);
  });
  $("#chat-composer").addEventListener("submit", (event) => {
    event.preventDefault();
    void sendChatPrompt();
  });
  const imageButton = $("#chat-image");
  if (imageButton) {
    imageButton.addEventListener("click", () => {
      $("#chat-image-input")?.click();
    });
  }
  const imageInput = $("#chat-image-input");
  if (imageInput) {
    imageInput.addEventListener("change", (event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void chooseChatImage(file);
    });
  }
  const imageRemove = $("#chat-image-remove");
  if (imageRemove) {
    imageRemove.addEventListener("click", () => {
      resetChatImage();
      updateComposerState();
    });
  }
  $("#chat-input").addEventListener("input", () => {
    autoGrowComposer();
    updateComposerState();
  });
  $("#chat-input").addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    if (state.settings.send === "ctrl") {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      void sendChatPrompt();
      return;
    }
    event.preventDefault();
    void sendChatPrompt();
  });
  $("#chat-retry").addEventListener("click", () => {
    if (!state.chatSession) return;
    showChatConnecting(false);
    void refreshChatLink(true);
  });
  window.addEventListener("message", (event) => {
    if (event.origin !== "https://my.omp.sh") return;
    if (event.data?.type === "omp-collab-ready") hideChatConnecting();
  });
  $("#chat-live").addEventListener("scroll", () => {
    const live = $("#chat-live");
    if (!live) return;
    state.livePinned = live.scrollHeight - live.scrollTop - live.clientHeight < 80;
  });
  $("#drawer-close").addEventListener("click", closeDrawer);
  $("#drawer-backdrop").addEventListener("click", () => {
    // The click that follows the opening pointerup lands on the fresh backdrop.
    if (Date.now() - drawerOpenedAt < 800) return;
    closeDrawer();
  });

  wireDrawerGesture();
  wireAskPanel();

  window.addEventListener("resize", handleChatResize);
  window.addEventListener("orientationchange", () => {
    setTimeout(handleChatResize, 150);
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", handleChatResize);
    window.visualViewport.addEventListener("scroll", handleChatResize);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      chatHiddenAt = Date.now();
      return;
    }
    if (state.chatSession && chatHiddenAt > 0 && Date.now() - chatHiddenAt >= 1500) {
      scheduleChatReconnect();
    }
    void loadState({ quiet: true });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && closeTopOverlay()) event.preventDefault();
  });
}

function startPolling() {
  clearInterval(state.poll);
  state.poll = setInterval(() => {
    if (!document.hidden) void loadState({ quiet: true });
  }, 3000);
}

function showClientVersion() {
  if (!APP_VERSION) return;
  const badge = $("#client-version-badge");
  if (badge) {
    badge.textContent = `v${APP_VERSION}`;
    badge.classList.remove("hidden");
  }
  const line = $("#client-version");
  if (line) {
    line.textContent = `客户端版本 ${APP_VERSION}`;
    line.classList.remove("hidden");
  }
}

async function init() {
  wireEvents();
  showClientVersion();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  if (state.token) {
    setAuthVisible(false);
    showConnecting();
    await loadState({ quiet: true });
  } else {
    setAuthVisible(true);
  }
  const bootRemaining = BOOT_MIN_MS - (Date.now() - bootShownAt);
  if (bootRemaining > 0) {
    await new Promise((resolve) => setTimeout(resolve, bootRemaining));
  }
  $("#boot-view").classList.add("hidden");
  startPolling();
}

void init();
