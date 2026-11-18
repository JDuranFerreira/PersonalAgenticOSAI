/* ==========================================================================
   Guard — permission checks over parsed tool calls.
   The registry documents intent; this module enforces it: tool availability,
   writable roots, MOVE containment, and confirmation flags.
   ========================================================================== */
import { TOOLS } from "./tools.js";

const normRoot = (r) => String(r).replace(/\\/g, "/").replace(/^\.?\/+/, "").replace(/\/*$/, "/");

/* Roots any agent may move files within (relative to the AIAccess root). */
export const MOVE_ROOTS = Object.freeze(["vault/", "projects/", "skills/", "agenticos/"]);

/* Normalize a virtual path (relative to the AIAccess root).
   Rejects absolute paths and anything that escapes via "..". */
export function normVirtual(rawPath) {
  let t = String(rawPath ?? "").trim().replace(/\\/g, "/");
  if (/^[a-z]:/i.test(t) || t.startsWith("/")) return { absolute: true };
  const segs = [];
  for (const seg of t.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (!segs.length) return { escape: true };
      segs.pop();
      continue;
    }
    segs.push(seg);
  }
  return { path: segs.join("/") + (segs.length ? "/" : "") };
}

/* WRITE paths must land inside one of the agent's writable roots.
   Comparison is case-insensitive and segment-aware, so "Vault/NotesEvil"
   never counts as "Vault/Notes". */
export function checkWritePath(agent, rawPath) {
  const n = normVirtual(rawPath);
  if (n.absolute) return { ok: false, reason: "absolute paths are not allowed" };
  if (n.escape) return { ok: false, reason: "path traversal is not allowed" };
  if (!n.path) return { ok: false, reason: "empty path" };
  const roots = (agent.writeRoots ?? []).map((r) => normRoot(r).toLowerCase());
  const p = n.path.toLowerCase();
  if (!roots.some((r) => p.startsWith(r))) {
    return { ok: false, reason: `outside writable folders (${(agent.writeRoots ?? []).join(", ")})` };
  }
  return { ok: true, path: n.path };
}

function withinMoveRoots(rawPath) {
  const n = normVirtual(rawPath);
  if (n.absolute || n.escape || !n.path) return false;
  const p = n.path.toLowerCase();
  return MOVE_ROOTS.some((r) => p.startsWith(r));
}

/**
 * Check a parsed tool call against the agent's permissions.
 * Returns { ok, needsConfirm?, reason? }.
 */
export function authorize(call, agent) {
  if (!call || call.type !== "tool") return { ok: false, reason: "not a tool call" };
  const def = TOOLS[call.name];
  if (!def) return { ok: false, reason: `unknown tool "${call.name}"` };
  if (!agent.tools.includes(call.name)) {
    return { ok: false, reason: `${call.name} is not available to ${agent.name}` };
  }
  if (call.name === "WRITE") {
    const w = checkWritePath(agent, call.arg);
    if (!w.ok) return { ok: false, reason: w.reason };
  }
  if (call.name === "MOVE") {
    const [src, dst] = String(call.arg).split("->");
    if (!withinMoveRoots(src) || !withinMoveRoots(dst)) {
      return { ok: false, reason: "MOVE paths must stay within Vault/, Projects/, Skills/ or AgenticOS/" };
    }
  }
  return { ok: true, needsConfirm: Boolean(def.confirm), tool: call.name };
}
