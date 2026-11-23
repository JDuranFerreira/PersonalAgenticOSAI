/* ==========================================================================
   Agent registry — one source of truth for every agent.
   AGENTS is built from raw definitions run through defineAgent (validated at
   load time), so a bad definition fails loudly on startup instead of
   misbehaving mid-chat. renderSystem composes the full system prompt from
   shared fragments + the tool registry, so prompts can never drift from what
   the parser and the guard actually enforce.
   ========================================================================== */
import { defineAgent, effectiveTools } from "./schema.js";
import { ZAZU, ZAZU_FAST_MODELS, FUTURE_AGENTS } from "./zazu.js";
import {
  makeContext, contextBlock, TOOL_PROTOCOL, toolSection, BASH_RULES, RETURN_CONTRACT,
} from "./prompts/shared.js";
import { parseTurn } from "../protocol/parse.js";

/* Model chains: free fast models only. Tiny local models (qwen3:0.6b, qwen3.5:4b,
   bonsai-8b) are excluded — they cannot emit tool tags reliably. */
const DEFAULT_CHAIN = Object.freeze(ZAZU_FAST_MODELS.map((m) => m.id));
const withModels = (agent) => Object.freeze({ ...agent, models: Object.freeze({ chain: DEFAULT_CHAIN }) });

export const AGENTS = Object.freeze({
  zazu: withModels(ZAZU),
  ...Object.fromEntries(FUTURE_AGENTS.map((a) => [a.id, withModels(defineAgent(a))])),
});

export const listSpecialists = () => Object.values(AGENTS).filter((a) => a.id !== "zazu");

/* Lookup by id or display name, case-insensitive: getAgent("Coder") -> coder. */
export function getAgent(idOrName) {
  const key = String(idOrName ?? "").trim().toLowerCase();
  if (!key) return undefined;
  return Object.values(AGENTS).find((a) => a.id === key || a.name.toLowerCase() === key);
}

const DELEGATED_MODE = `DELEGATED MODE
Zazu delegated this task to you. The user is not watching live and cannot answer questions — work autonomously with what you were given, and return your result through the contract below instead of chatting.`;

/**
 * Compose the full system prompt for an agent turn.
 * opts.mode: "direct" (default) | "delegated"
 * opts.now / opts.root / opts.tz: override the render context (tests, routines).
 */
export function renderSystem(agent, opts = {}) {
  const mode = opts.mode === "delegated" ? "delegated" : "direct";
  const over = { mode };
  if (opts.now) over.now = opts.now;
  if (opts.root) over.root = opts.root;
  if (opts.tz) over.tz = opts.tz;
  if (opts.task) over.task = opts.task;
  const ctx = makeContext(over);
  const tools = effectiveTools(agent, mode);
  const blocks = [
    contextBlock(ctx),
    TOOL_PROTOCOL,
    toolSection(agent, tools),
    tools.includes("BASH") ? BASH_RULES : "",
    mode === "delegated" ? DELEGATED_MODE : "",
    mode === "delegated" ? RETURN_CONTRACT : "",
    agent.system({ ...ctx, specialists: listSpecialists(), mode }),
    // Task-specific guidance (e.g. Coder's Unity vs non-Unity branches) is
    // injected here so it still applies when a saved persona overrides system.
    typeof agent.taskPrompt === "function" ? agent.taskPrompt(ctx) : "",
  ];
  return blocks.filter(Boolean).join("\n\n");
}

/* parseTurn with the delegation roster wired from the registry. */
export const parseAgentTurn = (text, agent) => parseTurn(text, agent, { delegates: listSpecialists() });
