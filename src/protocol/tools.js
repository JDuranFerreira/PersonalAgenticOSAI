/* ==========================================================================
   Tool registry — the single source of truth.
   Prompts, the parser and the permission checks are all generated from this
   table, so documentation can never drift from what is actually enforced.

   risk:        read | write | exec | destructive | external | ui | memory | schedule
   confirm:     true  -> the runner should ask the user before executing
   body:        true  -> the tag is followed by a multi-line body and a [[/WRITE]]-style closer
   optionalArg: the tag may be sent with an empty argument
   ========================================================================== */

const tool = (usage, risk, doc, extra = {}) =>
  Object.freeze({ usage, risk, doc, confirm: false, body: false, optionalArg: false, ...extra });

export const TOOLS = Object.freeze({
  LIST:     tool("[[LIST: path]]", "read", "list a folder. Paths are relative to the AIAccess root (Vault/..., Projects/..., Skills/..., AgenticOS/src/...)."),
  READ:     tool("[[READ: path]]", "read", "read a file (first ~60 KB)."),
  RECALL:   tool("[[RECALL: search query]]", "read", "semantic search over the whole Vault (notes, reports, research, logs, memory). Returns the best passages with their sources. Use it before redoing work that may already exist."),
  ASK:      tool("[[ASK: your question?]]", "ui", "ask the user ONE crisp question and wait for the answer. Include your recommended default when you have one."),
  LEARN:    tool("[[LEARN: fact]]", "memory", "persist one durable fact (under 30 words) that is reloaded every session. Only from things the user said or results you verified."),
  MOVE:     tool("[[MOVE: source -> destination]]", "destructive", "move a file or folder within Vault/, Projects/, Skills/ or AgenticOS/. Separate source and destination with ' -> '.", { confirm: true }),
  NAVIGATE: tool("[[NAVIGATE: tab | vault:path]]", "ui", 'switch the UI. Tabs: chat, agents, health, routines, vault, calendar, skills, projects, settings. "vault:Notes/x.md" opens that note in the reader (path relative to Vault). "projects" opens the project dashboard.'),
  CALENDAR: tool("[[CALENDAR: upcoming]]", "read", "list the user's upcoming calendar events.", { optionalArg: true }),
  REMIND:   tool("[[REMIND: <ISO-8601 datetime with offset> | <title> | <optional description>]]", "schedule", "create a reminder/event. If the date or time is ambiguous, ASK first; never guess."),
  PROJECTS: tool("[[PROJECTS: list]]", "read", "read project summaries (version, latest commit, TODO/FIXME/BUG counts) from the Projects dashboard.", { optionalArg: true }),
  ROUTINE:  tool("[[ROUTINE: plain-language description]]", "schedule", 'create a scheduled routine. Say what to do and when, e.g. "Every day at 7 and 19, scan Vault/Notes for open TODOs and write a digest into Vault/Reports". The system turns it into a saved routine and returns the first run time.'),
  SYNC:     tool("[[SYNC: free models]]", "external", "re-fetch each provider's live free-model catalog; returns per-provider counts with added/removed diffs.", { optionalArg: true }),
  BASH:     tool("[[BASH: command]]", "exec", "run ONE simple Windows cmd.exe command (not bash). Prefer LIST/READ for file work."),
  SEARCH:   tool("[[SEARCH: query]]", "external", "search the public web; returns titles, URLs and snippets."),
  FETCH:    tool("[[FETCH: https://example.com/page]]", "external", "retrieve a public web page as readable text."),
  IMAGE:    tool("[[IMAGE: detailed image prompt]]", "external", "generate an image with the selected Cloudflare Workers AI model and save it to Vault/Images."),
  WRITE:    tool("[[WRITE: path]] then the COMPLETE file contents, then [[/WRITE]]", "write", "create or replace a file (whole file every time). Only inside your writable folders. Never claim a save unless the result confirms it.", { body: true }),
});

export const TOOL_NAMES = Object.freeze(Object.keys(TOOLS));
export const isTool = (name) => Object.prototype.hasOwnProperty.call(TOOLS, name);

/** Render prompt documentation for a list of tool names. */
export const toolDocs = (names) =>
  names.map((n) => `- ${TOOLS[n].usage} — ${TOOLS[n].doc}`).join("\n");
