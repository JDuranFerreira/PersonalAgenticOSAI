/* ==========================================================================
   Turn parser — the single front door for everything an agent says.
   Turns plain model output into a typed instruction: text, one tool call,
   or one or more delegations. Sloppiness (single brackets, missing closers,
   thinking markup, code-fenced examples) is handled here, not by callers.
   ========================================================================== */
import { TOOLS, isTool } from "./tools.js";
import { effectiveTools } from "../agents/schema.js";

const FENCE_RE = /^\s*(`{3,}|~{3,})/;

/* Some models imitate tool plumbing instead of using [[NAME: arg]] tags:
   <tool_call> scaffolding and invented results such as
   <<<TOOL_RESULT: {"path": "...", "model": "..."}>>>. That text is neither a
   real tool call nor a real result — the interface itself writes results as
   separate "TOOL RESULT (...)" messages. Remove it before parsing/displaying
   so a hallucinated success can never be shown to the user or fed back to the
   model as if it had happened. */
const FABRICATED_RESULT_RE = /<{2,}\s*TOOL_RESULT\b[\s\S]*?>{2,}/gi;
const TOOL_CALL_BLOCK_RE = /<(tool_call|tool_calls|function_call)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const TOOL_CALL_TAG_RE = /<\/?(tool_call|tool_calls|function_call|tool_result|function_result)\b[^>]*>/gi;
const FABRICATED_RESULT_LINE_RE = /^[ \t]*TOOL RESULT \([^\n]*/gim;

export function stripFabricatedToolOutput(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(FABRICATED_RESULT_RE, "")
    .replace(TOOL_CALL_BLOCK_RE, "")
    .replace(TOOL_CALL_TAG_RE, "")
    .replace(FABRICATED_RESULT_LINE_RE, "")
    .replace(/\n{3,}/g, "\n\n");
}

/* Remove model scratch markup (<think>…</think>) before any parsing.
   An unclosed <think> swallows the rest of the message. */
export function stripMarkup(text) {
  if (typeof text !== "string") return "";
  let t = stripFabricatedToolOutput(text).replace(/<think>[\s\S]*?<\/think>/gi, "");
  const lower = t.toLowerCase();
  const open = lower.lastIndexOf("<think>");
  const close = lower.lastIndexOf("</think>");
  if (open > close) t = t.slice(0, open); // unclosed: everything after is reasoning
  return t.trim();
}

/* Hide inline code spans so their contents can never be parsed as tags. */
const hideInlineCode = (line) => line.replace(/`[^`\n]*`/g, (m) => " ".repeat(m.length));

/* A tool tag occupies a whole line: [[NAME: arg]] (bracket-tolerant).
   The closer's bracket count mirrors the opener's: [[..]] closes with "]]",
   [..] closes with "]". Anything deeper inside the argument survives. */
function matchToolLine(rawLine) {
  const line = hideInlineCode(rawLine);
  const m = line.match(/^\s*(\[{1,2})\s*([A-Z][A-Z0-9]*)\s*:(.*)$/);
  if (!m) return null;
  const content = m[3].replace(/\s+$/, "");
  // Find the FIRST closer, not only trailing brackets: models often start a
  // WRITE body on the same line, e.g. [[WRITE: path]]<!DOCTYPE html>.
  const closer = content.match(/\]+/);
  if (!closer) return { name: m[2], arg: "", unclosed: true };
  const strip = Math.min(m[1].length, closer[0].length);
  // Extra brackets in the closer belong to the argument (echo [x]]] -> echo [x]).
  const arg = (content.slice(0, closer.index) + "]".repeat(closer[0].length - strip)).trim();
  const inlineBody = content.slice(closer.index + closer[0].length).trim();
  return { name: m[2], arg, inlineBody: inlineBody || undefined };
}

/**
 * User-visible text of a turn: tool/delegate lines (and WRITE bodies) removed.
 * Fenced code and inline code are preserved verbatim, so a tag shown as an
 * example is never executed or silently deleted from the transcript.
 * Used by the streaming UI for display only — parseTurn is the single front
 * door for *actions*.
 */
export function visibleText(rawText) {
  const text = stripMarkup(rawText);
  const lines = text.split(/\r?\n/);
  const out = [];
  let inFence = false;
  let inWriteBody = false;
  for (const raw of lines) {
    if (FENCE_RE.test(raw)) {
      inFence = !inFence;
      out.push(raw);
      continue;
    }
    if (inFence) { out.push(raw); continue; }
    if (inWriteBody) {
      if (MATCH_CLOSER.test(raw)) inWriteBody = false;
      continue;
    }
    if (matchDelegate(raw)) continue;
    const t = matchToolLine(raw);
    if (t) {
      if (isTool(t.name) && TOOLS[t.name].body) inWriteBody = true;
      continue;
    }
    out.push(raw);
  }
  return out.join("\n").trim();
}

/* A delegation tag occupies a whole line: [DELEGATE: Name — task]. */
function matchDelegate(rawLine) {
  const line = hideInlineCode(rawLine);
  const m = line.match(/^\s*(\[{1,2})\s*DELEGATE\s*:\s*(.+?)\s*[—–-]\s*(.+)$/i);
  if (!m) return null;
  let task = m[3].replace(/\s+$/, "");
  const trailing = task.match(/\]+$/);
  const strip = Math.min(m[1].length, trailing ? trailing[0].length : 0);
  if (strip) task = task.slice(0, task.length - strip);
  return { name: m[2].trim(), task: task.trim() };
}


const MATCH_CLOSER = /^\s*\[?\[?\s*\/\s*WRITE\s*\]?\]?\s*$/i;

function error(message) {
  return { type: "error", message, body: undefined, dropped: { tools: 0 }, notes: [] };
}

const emptyResult = (type) => ({ type, dropped: { tools: 0 }, notes: [] });

/**
 * Parse one agent turn.
 * opts.mode:      "direct" | "delegated" (delegated removes ASK)
 * opts.delegates: specialist list — ids ("coder") or {id, name} objects
 */
export function parseTurn(rawText, agent, opts = {}) {
  const mode = opts.mode === "delegated" ? "delegated" : "direct";
  const allowed = effectiveTools(agent, mode);
  const text = stripMarkup(rawText);
  const lines = text.split(/\r?\n/);

  const proseLines = [];
  const toolLines = [];   // { index, name, arg, unclosed }
  const delegateLines = []; // { index, name, task }
  let inFence = false;

  lines.forEach((raw, index) => {
    if (FENCE_RE.test(raw)) { inFence = !inFence; return; }
    if (inFence) return;
    const d = matchDelegate(raw);
    if (d) { delegateLines.push({ index, ...d }); return; }
    const t = matchToolLine(raw);
    if (t) { toolLines.push({ index, ...t }); return; }
    proseLines.push(raw);
  });

  const prose = proseLines.join("\n").trim();

  // ---- delegation turn ----
  if (delegateLines.length) {
    if (!agent.canDelegate) return error(`${agent.name} cannot delegate tasks; only the orchestrator can.`);
    const delegations = [];
    for (const d of delegateLines) {
      const target = resolveDelegate(d.name, opts.delegates ?? []);
      if (!target) return error(`Unknown specialist "${d.name}" — check the roster.`);
      delegations.push({ agent: target, task: d.task });
    }
    return { ...emptyResult("delegate"), delegations, prose };
  }

  // ---- tool turn ----
  if (toolLines.length) {
    const first = toolLines[0];
    if (first.unclosed) return error(`The ${first.name} tag was never closed — finish it with "]" and put it on its own line.`);
    if (!isTool(first.name)) return error(`Unknown tool "${first.name}".`);
    if (!allowed.includes(first.name)) {
      return error(`${first.name} is not available to ${agent.name}. Available tools: ${allowed.join(", ")}.`);
    }
    const def = TOOLS[first.name];
    const notes = [];

    let body;
    let extraFrom = first.index + 1;
    if (def.body) {
      const closerIdx = lines.findIndex((l, i) => i > first.index && MATCH_CLOSER.test(l));
      if (closerIdx === -1) {
        return error(`The WRITE tag was truncated and no [[/WRITE]] closer followed — Nothing was saved. Re-send the complete file.`);
      }
      body = [...(first.inlineBody ? [first.inlineBody] : []), ...lines.slice(first.index + 1, closerIdx)].join("\n");
      // A fence wrapped around the whole file is packaging, not content.
      if (/^\s*`{3,}[^\n]*\n?/.test(body) && /`{3,}\s*$/.test(body)) {
        body = body.replace(/^\s*`{3,}[^\n]*\n/, "").replace(/\n?`{3,}\s*$/, "");
        notes.push("unwrapped a code fence around the file body");
        extraFrom = closerIdx + 1;
      }
      extraFrom = Math.max(extraFrom, closerIdx + 1);
    } else if (!first.arg && !def.optionalArg) {
      return error(`${first.name} requires an argument.`);
    }

    const dropped = { tools: toolLines.filter((t) => t.index >= extraFrom).length };
    return { type: "tool", name: first.name, arg: first.arg, body, prose, dropped, notes, needConfirm: def.confirm };
  }

  return { ...emptyResult("text"), text: prose, prose };
}

/* delegates: ids ("coder") or agent objects {id, name}. Name or id, case-insensitive. */
function resolveDelegate(name, delegates) {
  const map = new Map();
  for (const d of delegates) {
    if (typeof d === "string") map.set(d.toLowerCase(), d);
    else { map.set(d.id.toLowerCase(), d.id); if (d.name) map.set(d.name.toLowerCase(), d.id); }
  }
  return map.get(String(name).toLowerCase()) ?? null;
}

/* --------------------------------------------------------------------------
   Reports: **Brief:** + optional [[DETAILS]] marker.
   -------------------------------------------------------------------------- */
export function splitReport(text = "") {
  const t = String(text);
  const m = t.match(/\n?[ \t]*\[?\[?\s*DETAILS\s*\]?\]?[ \t]*\n?/i);
  if (!m) return { brief: t.trim(), details: "" };
  return { brief: t.slice(0, m.index).trim(), details: t.slice(m.index + m[0].length).trim() };
}

/* --------------------------------------------------------------------------
   Delegated results: the STATUS/SUMMARY/ARTIFACTS/QUESTION block at the end.
   The block is stripped from the body; artifacts may be inline, "none", or
   "- path" list items.
   -------------------------------------------------------------------------- */
const pickField = (lines, name) => {
  const line = lines.find((l) => new RegExp(`^\\s*${name}\\s*:`, "i").test(l));
  return line === undefined ? undefined : line.replace(new RegExp(`^\\s*${name}\\s*:\\s*`, "i"), "").trim();
};

export function parseReturn(text = "") {
  const lines = String(text).replace(/\r\n/g, "\n").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(/^\s*STATUS\s*:\s*(done|blocked|needs_input)\s*$/i);
    if (!m) continue;
    const rest = lines.slice(i + 1);
    const summary = pickField(rest, "SUMMARY");
    if (summary === undefined) continue; // a STATUS mention in prose, not a block

    const artifacts = [];
    const ai = rest.findIndex((l) => /^\s*ARTIFACTS\s*:/i.test(l));
    if (ai !== -1) {
      const inline = rest[ai].replace(/^\s*ARTIFACTS\s*:\s*/i, "").trim();
      if (inline && inline.toLowerCase() !== "none") artifacts.push(...inline.split(/\s*[,;]\s*/).filter(Boolean));
      for (const l of rest.slice(ai + 1)) {
        const item = l.match(/^\s*[-*]\s*(.+)$/);
        if (item) artifacts.push(item[1].trim());
        else if (l.trim()) break;
      }
    }
    const question = pickField(rest, "QUESTION") ?? "";
    return {
      status: m[1].toLowerCase(),
      summary,
      artifacts,
      question,
      body: lines.slice(0, i).join("\n").trim(),
    };
  }
  return { status: "unknown", summary: "", artifacts: [], question: "", body: String(text).trim() };
}
