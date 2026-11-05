import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { createServer } from "../src/server.js";
import { createSessionLog } from "../src/session-log.js";
import { answerAsk, parseAskDialog, planAskAnswers } from "../src/ask-driver.js";

const PANE_FIXTURE = `
  ⎋ Choosing offline access approach

╭─ Ask ──────────────────────────────────────────────────────────────╮
│ 你需要在哪种场景下用手机访问 omp-mobile？                          │
├────────────────────────────────────────────────────────────────────┤
│ ❯ ○ 只在家里同一 Wi-Fi (Recommended)                               │
│       完全不走外网。bridge 绑局域网 IP，手机用局域网地址。         │
│   ○ 在外面也要用                                                   │
│       自建 WireGuard 或 Headscale。                                │
│   ○ 只通过 USB 连手机                                              │
│       adb reverse。                                                │
│   ○ 先不改                                                         │
│       继续用现有方案。                                              │
├────────────────────────────────────────────────────────────────────┤
│ ⏎ select · n note · ↑/↓ move · ↓ scroll · ⎋ cancel                 │
╰────────────────────────────────────────────────────────────────────╯
 ⠹ 8m · DeepSeek-V4.1-Flash · collab:1 · $3.72
`;

test("parseAskDialog extracts options and cursor from a real pane", () => {
  const dialog = parseAskDialog(PANE_FIXTURE);
  assert.ok(dialog);
  assert.equal(dialog.cursor, 0);
  assert.deepEqual(dialog.options, [
    "只在家里同一 Wi-Fi (Recommended)",
    "在外面也要用",
    "只通过 USB 连手机",
    "先不改",
  ]);
});

test("parseAskDialog ignores the compact result card", () => {
  const pane = `
╭─── ? Ask ─────────────────────────────────────╮
│  Pick a color                                 │
│  ○ red                                        │
│  ◉ green                                      │
╰───────────────────────────────────────────────╯
`;
  assert.equal(parseAskDialog(pane), null);
});

test("planAskAnswers validates selection and custom answers", () => {
  const ask = {
    questions: [
      {
        id: "color",
        question: "Pick",
        options: [{ label: "red" }, { label: "green" }],
      },
      {
        id: "many",
        question: "Many",
        multi: true,
        options: [{ label: "a" }, { label: "b" }],
      },
    ],
  };
  assert.deepEqual(
    planAskAnswers(ask, [
      { id: "color", selected: [1] },
      { id: "many", selected: [0, 1] },
    ]),
    [
      { id: "color", custom: "", selected: [1] },
      { id: "many", custom: "", selected: [0, 1] },
    ],
  );
  assert.throws(
    () => planAskAnswers(ask, [{ id: "color", selected: [3] }, { id: "many" }]),
    (error) => error.code === "ask_answer_invalid",
  );
  assert.throws(
    () => planAskAnswers(ask, [{ id: "many" }]),
    (error) => error.code === "ask_answer_missing",
  );
  assert.deepEqual(
    planAskAnswers(ask, [
      { id: "color", custom: "  orange  " },
      { id: "many", selected: [], custom: "anything" },
    ]),
    [
      { id: "color", custom: "orange", selected: [] },
      { id: "many", custom: "anything", selected: [] },
    ],
  );
});

function fakeState(questions) {
  return {
    questions,
    active: 0,
    cursor: questions[0].recommended ?? 0,
    selected: new Set(),
    answers: {},
    custom: {},
    done: false,
    review: false,
    editor: false,
    editorValue: "",
  };
}

function advance(state) {
  const question = state.questions[state.active];
  if (question.multi) {
    state.answers[question.id] = [...state.selected].sort((a, b) => a - b);
  }
  if (state.active >= state.questions.length - 1) {
    if (state.questions.length > 1) state.review = true;
    else state.done = true;
    return;
  }
  state.active += 1;
  state.cursor = state.questions[state.active].recommended ?? 0;
  state.selected = new Set();
}

function renderPane(state) {
  if (state.done) {
    return "╭─── ? Ask ───╮\n│  DONE  │\n╰───╯\n❯";
  }
  if (state.editor) {
    return `╭─ Custom answer: ${state.questions[state.active].question} ─╮\n│ > │\n╰──╯`;
  }
  if (state.review) {
    return [
      "╭─ Ask (45s) ─────────────────────────╮",
      "│ Review answers                       │",
      "│ 1. first: one                       │",
      "│ ❯ Submit                             │",
      "╰──────────────────────────────────────╯",
    ].join("\n");
  }
  const question = state.questions[state.active];
  const lines = [
    "╭─ Ask (45s) ─────────────────────────╮",
    `│ ${question.id}    Submit             │`,
    `│ ${question.question}                 │`,
    "├──────────────────────────────────────┤",
  ];
  question.options.forEach((option, index) => {
    const label = typeof option === "string" ? option : option.label;
    const cursor = state.cursor === index ? "❯ " : "  ";
    const checked = question.multi
      ? (state.selected.has(index) ? "☑" : "☐")
      : (state.cursor === index ? "◉" : "○");
    lines.push(`│ ${cursor}${checked} ${label} │`);
  });
  lines.push(`│ ${state.cursor === question.options.length ? "❯ " : "  "}○ Other (type your own) │`);
  lines.push("│ ␣ toggle · ⏎ select · ↑/↓ move       │");
  lines.push("╰──────────────────────────────────────╯");
  return lines.join("\n");
}

function applyKey(state, key) {
  if (state.done) return;
  if (key === "Up") {
    state.cursor = Math.max(0, state.cursor - 1);
    return;
  }
  if (key === "Down") {
    const max = state.questions[state.active].options.length;
    state.cursor = Math.min(max, state.cursor + 1);
    return;
  }
  if (key === "Space") {
    const question = state.questions[state.active];
    if (!question.multi || state.cursor >= question.options.length) return;
    if (state.selected.has(state.cursor)) state.selected.delete(state.cursor);
    else state.selected.add(state.cursor);
    return;
  }
  if (key !== "Enter") return;
  if (state.review) {
    state.done = true;
    return;
  }
  if (state.editor) {
    state.custom[state.questions[state.active].id] = state.editorValue;
    state.editor = false;
    advance(state);
    return;
  }
  const question = state.questions[state.active];
  if (state.cursor === question.options.length) {
    state.editor = true;
    state.editorValue = "";
    return;
  }
  if (question.multi) {
    advance(state);
    return;
  }
  state.answers[question.id] = [state.cursor];
  advance(state);
}

function fakeAdapter(state) {
  return {
    async captureVisible() {
      return renderPane(state);
    },
    async capture() {
      return renderPane(state);
    },
    async sendKeys(_name, keys) {
      for (const key of keys) applyKey(state, key);
    },
    async pasteText(_name, text) {
      state.editorValue = text;
    },
  };
}

async function drive(questions, answers) {
  const state = fakeState(questions);
  const result = await answerAsk({
    adapter: fakeAdapter(state),
    name: "omp-test",
    ask: { toolCallId: "call-1", questions },
    answers,
    isPending: async () => !state.done,
    timeoutMs: 3_000,
  });
  return { state, result };
}

test("answerAsk selects a single option", async () => {
  const questions = [{
    id: "color",
    question: "Pick a color",
    options: [{ label: "red" }, { label: "green" }, { label: "blue" }],
    recommended: 0,
  }];
  const { state, result } = await drive(questions, [{ id: "color", selected: [2] }]);
  assert.equal(result.answered, true);
  assert.deepEqual(state.answers.color, [2]);
});

test("answerAsk toggles multiple options", async () => {
  const questions = [{
    id: "picks",
    question: "Pick many",
    multi: true,
    options: [{ label: "alpha" }, { label: "beta" }, { label: "gamma" }],
    recommended: 0,
  }];
  const { state, result } = await drive(questions, [{ id: "picks", selected: [0, 2] }]);
  assert.equal(result.answered, true);
  assert.deepEqual(state.answers.picks, [0, 2]);
});

test("answerAsk types a custom answer", async () => {
  const questions = [{
    id: "custom",
    question: "What else?",
    options: [{ label: "a" }, { label: "b" }],
    recommended: 0,
  }];
  const { state, result } = await drive(questions, [{ id: "custom", custom: "helloworld" }]);
  assert.equal(result.answered, true);
  assert.equal(state.custom.custom, "helloworld");
});

test("answerAsk answers batched questions and submits the review", async () => {
  const questions = [
    {
      id: "first",
      question: "First?",
      options: [{ label: "one" }, { label: "two" }],
      recommended: 0,
    },
    {
      id: "second",
      question: "Second?",
      multi: true,
      options: [{ label: "three" }, { label: "four" }],
      recommended: 1,
    },
  ];
  const { state, result } = await drive(questions, [
    { id: "first", selected: [1] },
    { id: "second", selected: [0, 1] },
  ]);
  assert.equal(result.answered, true);
  assert.deepEqual(state.answers.first, [1]);
  assert.deepEqual(state.answers.second, [0, 1]);
});

function writeSession(dir, lines) {
  fs.writeFileSync(
    path.join(dir, "session.jsonl"),
    `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
  );
}

test("session log exposes a pending ask and clears it on tool result", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-ask-log-"));
  try {
    const assistant = {
      type: "message",
      id: "m1",
      timestamp: new Date().toISOString(),
      message: {
        role: "assistant",
        content: [{
          type: "toolCall",
          id: "call_ask",
          name: "ask",
          arguments: {
            questions: [{
              id: "color",
              question: "Pick a color",
              options: [{ label: "red" }, { label: "green" }],
              recommended: 0,
            }],
          },
        }],
      },
    };
    writeSession(dir, [
      { type: "session", id: "s1", cwd: "/tmp" },
      assistant,
      { type: "custom", customType: "tool_execution_start", data: { toolCallId: "call_ask", toolName: "ask" } },
    ]);
    const log = createSessionLog(dir);
    const file = log.fileFor("s1");
    const first = log.read(file);
    assert.equal(first.pendingAsk.toolCallId, "call_ask");
    assert.equal(first.pendingAsk.questions[0].question, "Pick a color");

    fs.appendFileSync(
      file,
      `${JSON.stringify({
        type: "message",
        id: "m2",
        message: { role: "toolResult", toolCallId: "call_ask", toolName: "ask", content: [] },
      })}\n`,
    );
    const second = log.read(file);
    assert.equal(second.pendingAsk, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("POST ask route delegates to the manager", async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-ask-state-"));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omp-ask-root-"));
  const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-ask-sessions-"));
  const config = loadConfig({
    OMP_REMOTE_STATE_DIR: stateDir,
    OMP_REMOTE_TOKEN: "test-token",
    OMP_REMOTE_ROOTS: root,
    OMP_REMOTE_SESSION_DIR: sessionDir,
    OMP_REMOTE_PORT: "0",
    OMP_REMOTE_TERMINAL: "0",
  });
  let received = null;
  const manager = {
    async refresh() {
      return [];
    },
    async answerAsk(name, body) {
      received = { name, body };
      return { answered: true };
    },
  };
  const adapter = { name: "fake", config, pty: null };
  const app = await createServer(config, { adapter, manager });
  const addr = await app.start();
  try {
    const response = await fetch(`http://127.0.0.1:${addr.port}/api/sessions/omp-test/ask`, {
      method: "POST",
      headers: {
        authorization: "Bearer test-token",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        toolCallId: "call-ask",
        answers: [{ id: "color", selected: [0] }],
      }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(received, {
      name: "omp-test",
      body: {
        toolCallId: "call-ask",
        answers: [{ id: "color", selected: [0] }],
      },
    });
    assert.equal((await response.json()).answered, true);
  } finally {
    await app.stop();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(sessionDir, { recursive: true, force: true });
  }
});
