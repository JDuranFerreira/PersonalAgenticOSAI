/* ==========================================================================
   defineAgent() — one shape for every agent, validated at load time.
   A bad definition fails loudly on startup instead of misbehaving mid-chat.
   ========================================================================== */
import { TOOLS, TOOL_NAMES } from "../protocol/tools.js";

export const MODES = Object.freeze(["direct", "delegated"]);

/**
 * Tools an agent can really use in a given mode.
 * When Zazu delegates, nobody is there to answer ASK — the specialist returns
 * STATUS: needs_input instead (see RETURN_CONTRACT).
 */
export function effectiveTools(agent, mode = "direct") {
  return mode === "delegated" ? agent.tools.filter((t) => t !== "ASK") : agent.tools;
}

const normRoot = (r) => String(r).replace(/\\/g, "/").replace(/^\.?\/+/, "").replace(/\/*$/, "/");

export function defineAgent(def) {
  const errors = [];
  for (const k of ["id", "name", "role", "tools", "system"]) if (!def[k]) errors.push(`missing "${k}"`);
  if (def.id && !/^[a-z][a-z0-9-]*$/.test(def.id)) errors.push(`id "${def.id}" must be lower-case kebab`);
  if (def.tools && !Array.isArray(def.tools)) errors.push(`"tools" must be an array`);
  const unknown = (def.tools ?? []).filter((t) => !TOOL_NAMES.includes(t));
  if (unknown.length) errors.push(`unknown tools: ${unknown.join(", ")}`);
  if (def.system && typeof def.system !== "string" && typeof def.system !== "function")
    errors.push(`"system" must be a string or a function(ctx) -> string`);

  const writeRoots = (def.writeRoots ?? []).map(normRoot);
  if ((def.tools ?? []).includes("WRITE") && !writeRoots.length) errors.push("has WRITE but no writeRoots");
  if (writeRoots.length && !(def.tools ?? []).includes("WRITE")) errors.push("has writeRoots but no WRITE tool");

  if (errors.length) throw new Error(`Invalid agent "${def.id ?? def.name ?? "?"}": ${errors.join("; ")}`);

  const tools = Object.freeze([...def.tools]);
  const toolScope =
    def.toolScope ??
    `Tools: ${tools.join(", ")}.` + (writeRoots.length ? ` Writes only to: ${writeRoots.join(", ")}.` : " Cannot write files.");

  return Object.freeze({
    promptVersion: 1,       // bump when `system` changes so persisted prompt overrides can migrate
    icon: "bot",
    status: "ready",
    description: "",
    canDelegate: false,
    delegateHint: "",
    ...def,
    tools,
    writeRoots: Object.freeze(writeRoots),
    defaultSkills: Object.freeze([...(def.defaultSkills ?? [])]),
    toolScope,
    system: typeof def.system === "function" ? def.system : () => def.system,
  });
}

/** Tool risk summary, handy for the Agents tab UI. */
export const describeTools = (agent, mode = "direct") =>
  effectiveTools(agent, mode).map((n) => ({ name: n, risk: TOOLS[n].risk, confirm: TOOLS[n].confirm }));
