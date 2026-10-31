import { AppError } from "./util.js";

const ANSWER_TEXT_LIMIT = 2000;
const KEY = {
  up: "Up",
  down: "Down",
  space: "Space",
  enter: "Enter",
  escape: "Escape",
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function compact(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function bare(value) {
  return String(value ?? "")
    .replace(/[│╭╮╰╯─┌┐└┘├┤┬┴┼█▌▐]/g, " ")
    .replace(/\s+/g, "");
}

/**
 * Parse the visible ask dialog out of a tmux pane.
 *
 * The dialog is always the last full ask box in the pane. Option rows carry a
 * cursor marker plus a radio/checkbox glyph; description/blank rows are skipped.
 * Returns null when no dialog is present.
 */
export function parseAskDialog(output) {
  const lines = String(output ?? "").split("\n");
  let start = -1;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (/╭─\s*Ask\b/.test(lines[index])) {
      start = index;
      break;
    }
  }
  if (start < 0) return null;
  const options = [];
  let cursor = -1;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (/╰/.test(line)) {
      end = index;
      break;
    }
    const match = /^│\s*(❯)?\s*([○◉☐☑])\s*(.*?)\s*│\s*$/.exec(line);
    if (!match) continue;
    if (match[1]) cursor = options.length;
    options.push(match[3].replace(/\s*█+\s*$/, "").trim());
  }
  if (options.length === 0) return null;
  return {
    options,
    cursor,
    text: compact(lines.slice(start, end).join("\n")),
  };
}

export function planAskAnswers(ask, answers) {
  const byId = new Map();
  for (const answer of Array.isArray(answers) ? answers : []) {
    if (!answer || typeof answer !== "object") continue;
    const id = String(answer.id ?? "");
    if (id) byId.set(id, answer);
  }
  return ask.questions.map((question) => {
    const answer = byId.get(question.id);
    if (!answer) {
      throw new AppError(`缺少问题 ${question.id} 的回答`, 400, "ask_answer_missing");
    }
    const custom = typeof answer.custom === "string"
      ? answer.custom.trim().slice(0, ANSWER_TEXT_LIMIT)
      : "";
    const selected = [];
    for (const raw of Array.isArray(answer.selected) ? answer.selected : []) {
      const index = Number(raw);
      if (!Number.isInteger(index) || index < 0 || index >= question.options.length) continue;
      if (!selected.includes(index)) selected.push(index);
    }
    selected.sort((a, b) => a - b);
    if (!question.multi && !custom && selected.length !== 1) {
      throw new AppError(`问题 ${question.id} 需要选择一个选项`, 400, "ask_answer_invalid");
    }
    if (question.multi) {
      return { id: question.id, custom, selected };
    }
    return { id: question.id, custom, selected: custom ? [] : selected };
  });
}

/**
 * Drive the host TUI through an ask dialog with arrow keys.
 *
 * Context:
 * - adapter: host adapter exposing captureVisible/capture/sendKeys/pasteText
 * - name: tmux session name
 * - ask: pending ask ({ toolCallId, questions })
 * - answers: [{ id, selected?: number[], custom?: string }]
 * - isPending: async () => boolean, reads the session log for the tool call
 */
export async function answerAsk({
  adapter,
  name,
  ask,
  answers,
  isPending,
  timeoutMs = 15_000,
}) {
  const questions = ask.questions;
  const plans = planAskAnswers(ask, answers);
  const deadline = Date.now() + Math.max(1_000, Number(timeoutMs) || 15_000);
  const remaining = () => deadline - Date.now();

  const capture = async () => {
    if (typeof adapter.captureVisible === "function") return adapter.captureVisible(name);
    return adapter.capture(name, 40);
  };

  const pending = async () => {
    try {
      return Boolean(await isPending());
    } catch {
      return true;
    }
  };

  const waitForQuestion = async (question) => {
    const needle = bare(question.question);
    while (remaining() > 0) {
      const info = parseAskDialog(await capture());
      if (info && bare(info.text).includes(needle)) return true;
      if (!info && !(await pending())) return false;
      await sleep(100);
    }
    throw new AppError("ask 弹窗没有切到预期问题", 409, "ask_question_mismatch");
  };

  const press = async (key) => {
    await adapter.sendKeys(name, [key]);
    await sleep(110);
  };

  const atLabel = async (label) => {
    const info = parseAskDialog(await capture());
    if (!info || info.cursor < 0) return false;
    const expected = bare(label).slice(0, 10);
    return bare(info.options[info.cursor]).startsWith(expected);
  };

  const moveTo = async (question, target, start) => {
    const label = target === question.options.length
      ? "Other (type your own)"
      : question.options[target]?.label || "";
    if (!label) return;
    const delta = target - start;
    const direction = delta >= 0 ? KEY.down : KEY.up;
    for (let step = 0; step < Math.abs(delta); step += 1) {
      await press(direction);
    }
    if (await atLabel(label)) return;
    // Long dialogs scroll; the visible index is not stable. Walk until the
    // highlighted label matches, then try the other direction.
    for (let step = 0; step < 30 && remaining() > 0; step += 1) {
      await press(KEY.down);
      if (await atLabel(label)) return;
    }
    for (let step = 0; step < 60 && remaining() > 0; step += 1) {
      await press(KEY.up);
      if (await atLabel(label)) return;
    }
    throw new AppError("无法定位 ask 选项", 409, "ask_cursor_unknown");
  };

  const waitForText = async (text, message, code) => {
    while (remaining() > 0) {
      if (compact(await capture()).includes(text)) return true;
      await sleep(100);
    }
    throw new AppError(message, 409, code);
  };

  // Wait for the dialog to open; a fast answer can arrive before the TUI draws.
  let shown = false;
  while (remaining() > 0) {
    if (parseAskDialog(await capture())) {
      shown = true;
      break;
    }
    if (!(await pending())) return { answered: false, settled: true };
    await sleep(120);
  }
  if (!shown) {
    throw new AppError("没有找到等待回答的 ask 弹窗", 409, "ask_dialog_missing");
  }

  if (!(await waitForQuestion(questions[0]))) {
    return { answered: false, settled: true };
  }

  for (let index = 0; index < questions.length; index += 1) {
    const question = questions[index];
    const plan = plans[index];
    if (index > 0 && !(await waitForQuestion(question))) {
      return { answered: false, settled: true };
    }
    let cursor = Number.isInteger(question.recommended)
      && question.recommended >= 0
      && question.recommended < question.options.length
      ? question.recommended
      : 0;
    if (plan.custom) {
      await moveTo(question, question.options.length, cursor);
      await press(KEY.enter);
      await waitForText("Custom answer:", "没有找到自定义回答输入框", "ask_custom_missing");
      await adapter.pasteText(name, plan.custom);
      await sleep(60);
      await press(KEY.enter);
    } else if (question.multi) {
      for (const selected of plan.selected) {
        await moveTo(question, selected, cursor);
        cursor = selected;
        await press(KEY.space);
      }
      await press(KEY.enter);
    } else {
      await moveTo(question, plan.selected[0], cursor);
      await press(KEY.enter);
    }
    await sleep(120);
  }

  if (questions.length > 1) {
    let reviewed = true;
    try {
      await waitForText("Review answers", "没有进入回答确认页", "ask_review_missing");
    } catch (error) {
      if (await pending()) throw error;
      reviewed = false;
    }
    if (reviewed) await press(KEY.enter);
  }

  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (!(await pending())) return { answered: true };
    await sleep(150);
  }
  throw new AppError("回答已发送，但会话仍未恢复；请在电脑端确认", 504, "ask_not_settled");
}

export async function cancelAsk({ adapter, name, isPending, timeoutMs = 6_000 }) {
  const deadline = Date.now() + Math.max(1_000, Number(timeoutMs) || 6_000);
  await adapter.sendKeys(name, [KEY.escape]);
  while (Date.now() < deadline) {
    try {
      if (!(await isPending())) return { cancelled: true };
    } catch {
      return { cancelled: true };
    }
    await sleep(120);
  }
  throw new AppError("取消失败；请在电脑端关闭弹窗", 504, "ask_cancel_failed");
}
