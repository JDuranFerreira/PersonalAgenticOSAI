// Run with:  node --test tests/
import test from "node:test";
import assert from "node:assert/strict";

import { parseTurn, splitReport, parseReturn, stripMarkup, visibleText, stripFabricatedToolOutput } from "../src/protocol/parse.js";
import { authorize, checkWritePath } from "../src/protocol/guard.js";
import { defineAgent, effectiveTools } from "../src/agents/schema.js";
import { makeContext } from "../src/agents/prompts/shared.js";
import { AGENTS, renderSystem, parseAgentTurn, getAgent, listSpecialists } from "../src/agents/index.js";
import { specialistOutcome } from "../src/protocol/outcome.js";

const zazu = AGENTS.zazu, coder = AGENTS.coder, scout = AGENTS.scout, artist = AGENTS.artist;
const D = ["coder", "scout", "scriber"];

/* ---------------- parser ---------------- */
test("plain text", () => assert.equal(parseTurn("Hello Sir.", zazu).type, "text"));

test("single tool tag, prose before it is kept", () => {
  const r = parseTurn("Let me look.\n[[LIST: Vault/Notes]]", zazu);
  assert.deepEqual([r.type, r.name, r.arg, r.prose], ["tool", "LIST", "Vault/Notes", "Let me look."]);
});

test("only the first tag runs; extras are counted", () => {
  const r = parseTurn("[[LIST: a]]\n[[READ: b]]\n[[READ: c]]", zazu);
  assert.equal(r.name, "LIST");
  assert.equal(r.dropped.tools, 2);
});

test("tags in code fences and backticks are ignored", () => {
  assert.equal(parseTurn("Syntax is `[[LIST: path]]`.\n```\n[[READ: x]]\n```", zazu).type, "text");
});

test("tool not allowed for the agent is an error that names the allowed tools", () => {
  const r = parseTurn("[[IMAGE: a cat]]", zazu);
  assert.equal(r.type, "error");
  assert.match(r.message, /not available to Zazu/);
  assert.equal(parseTurn("[[BASH: dir]]", artist).type, "error");
  assert.equal(parseTurn("[[BASH: dir]]", zazu).type, "error");   // orchestrator never runs shell
});

test("']' inside arguments survives", () => {
  assert.equal(parseTurn("[[BASH: echo [x]]]", coder).arg, "echo [x]");
  assert.equal(parseTurn("[[REMIND: 2026-11-18T09:00:00+01:00 | Call [urgent]]]", zazu).arg, "2026-11-18T09:00:00+01:00 | Call [urgent]");
});

test("single-bracket and single-closer sloppiness is tolerated", () => {
  assert.equal(parseTurn("[LIST: a]", zazu).arg, "a");
  assert.equal(parseTurn("[[LIST: a]", zazu).arg, "a");
});

test("unclosed tag is an error, not a guess", () => assert.equal(parseTurn("[[LIST: Vault/No", zazu).type, "error"));

test("optional-arg tools accept empty argument", () => assert.equal(parseTurn("[[CALENDAR: ]]", zazu).type, "tool"));

test("WRITE body, including ']' and code fences inside", () => {
  const r = parseTurn("[[WRITE: Vault/Notes/a.md]]\n# T\n```js\nx[0]]\n```\n[[/WRITE]]", AGENTS.scriber);
  assert.equal(r.type, "tool");
  assert.equal(r.body, "# T\n```js\nx[0]]\n```");
});

test("truncated WRITE is refused (nothing half-saved)", () => {
  const r = parseTurn("[[WRITE: Vault/Notes/a.md]]\n# half a fi", AGENTS.scriber);
  assert.equal(r.type, "error");
  assert.match(r.message, /Nothing was saved/);
});

test("WRITE tags inside the body are not counted as extra tools", () => {
  const r = parseTurn("[[WRITE: Vault/Notes/p.md]]\nUse [[LIST: x]] to list.\n[[/WRITE]]", AGENTS.scriber);
  assert.equal(r.dropped.tools, 0);
});

test("WRITE body may start on the tag line", () => {
  const r = parseTurn("[[WRITE: Vault/Reports/a.html]]<!DOCTYPE html>\n<h1>Hi</h1>\n[[/WRITE]]", AGENTS.coder);
  assert.equal(r.type, "tool");
  assert.equal(r.name, "WRITE");
  assert.equal(r.arg, "Vault/Reports/a.html");
  assert.equal(r.body, "<!DOCTYPE html>\n<h1>Hi</h1>");
});

test("fence wrapped around the whole file is unwrapped", () => {
  const r = parseTurn("[[WRITE: Projects/a/x.js]]\n```js\nconst a = 1;\n```\n[[/WRITE]]", coder);
  assert.equal(r.body, "const a = 1;");
  assert.equal(r.notes.length, 1);
});

test("think markup is stripped before parsing", () => {
  assert.equal(stripMarkup("<think>[[READ: x]]</think>hi"), "hi");
  assert.equal(parseTurn("<think>[[BASH: del *]]</think>\n[[LIST: a]]", zazu).name, "LIST");
  assert.equal(stripMarkup("<think>reasoning</think>answer"), "answer");
});

test("fabricated tool scaffolding and results never reach parsing or display", () => {
  const raw = [
    "[[IMAGE: a red cube]]",
    "<tool_call>",
    "<tool_call>",
    '<<<TOOL_RESULT: {"ok":true,"path":"Vault/Images/fake.png","model":"cloudflare-workers-ai"}>>>',
    "<tool_call>",
    "TOOL RESULT (IMAGE: a red cube): fake success at Vault/Images/fake.png",
  ].join("\n");
  assert.equal(stripMarkup(raw), "[[IMAGE: a red cube]]");
  assert.equal(visibleText(raw), "");
  const r = parseTurn(raw, artist);
  assert.equal(r.type, "tool");
  assert.equal(r.name, "IMAGE");
  assert.equal(r.arg, "a red cube");
});

test("fabricated output is removed without touching real tool tags", () => {
  const raw = 'Draft:\n<tool_call>{"name":"WRITE"}</tool_call>\n[[READ: Vault/Notes/real.md]]\n<<<TOOL_RESULT: {"ok":false}>>>';
  const cleaned = stripFabricatedToolOutput(raw);
  assert.match(cleaned, /\[\[READ: Vault\/Notes\/real\.md\]\]/);
  assert.doesNotMatch(cleaned, /tool_call|TOOL_RESULT|fake/);
  assert.equal(parseTurn(raw, zazu).name, "READ");
});

test("delegation: several in one turn, validated, shared regex has no state", () => {
  const txt = "Plan.\n[DELEGATE: Coder — fix the bug in Projects/A]\n[DELEGATE: Scout — find docs [v2]]";
  for (let i = 0; i < 3; i++) {
    const r = parseTurn(txt, zazu, { delegates: D });
    assert.equal(r.type, "delegate");
    assert.deepEqual(r.delegations.map((d) => d.agent), ["coder", "scout"]);
    assert.equal(r.delegations[1].task, "find docs [v2]");
  }
  assert.equal(parseTurn("[DELEGATE: Wizard — x]", zazu, { delegates: D }).type, "error");
  assert.equal(parseTurn("[DELEGATE: Coder — x]", scout, { delegates: D }).type, "error");
});

test("ASK disappears in delegated mode", () => {
  assert.equal(parseTurn("[[ASK: where?]]", coder, { mode: "direct" }).type, "tool");
  assert.equal(parseTurn("[[ASK: where?]]", coder, { mode: "delegated" }).type, "error");
});

/* ---------------- reports ---------------- */
test("splitReport", () => {
  assert.deepEqual(splitReport("**Brief:** ok\n[[DETAILS]]\n- a"), { brief: "**Brief:** ok", details: "- a" });
  assert.equal(splitReport("only brief").details, "");
});

test("parseReturn reads the last block and strips it from the body", () => {
  const r = parseReturn("Lesson text.\nSTATUS: needs_input\nSUMMARY: Drafted.\nARTIFACTS: none\nQUESTION: Save to Vault/Notes?");
  assert.equal(r.status, "needs_input");
  assert.equal(r.question, "Save to Vault/Notes?");
  assert.deepEqual(r.artifacts, []);
  assert.equal(r.body, "Lesson text.");
  const d = parseReturn("STATUS: done\nSUMMARY: ok\nARTIFACTS:\n- Vault/Notes/a.md\n- Vault/Notes/b.md");
  assert.deepEqual(d.artifacts, ["Vault/Notes/a.md", "Vault/Notes/b.md"]);
  assert.equal(parseReturn("no block").status, "unknown");
});

/* ---------------- guard ---------------- */
test("write roots are enforced, traversal and absolute paths rejected", () => {
  const sc = AGENTS.scriber;
  assert.ok(checkWritePath(sc, "Vault/Notes/x.md").ok);
  assert.ok(checkWritePath(sc, "vault\\notes\\x.md").ok);
  assert.ok(checkWritePath(sc, "Vault/Search/index.md").ok);
  assert.ok(!checkWritePath(sc, "Projects/x.cs").ok);
  assert.ok(!checkWritePath(sc, "Vault/Notes/../../AgenticOS/src/App.jsx").ok);
  assert.ok(!checkWritePath(sc, "C:\\Windows\\x").ok);
  assert.ok(!checkWritePath(sc, "Vault/NotesEvil/x.md").ok);
});

test("MOVE needs confirmation and valid roots", () => {
  const call = parseTurn("[[MOVE: Vault/Notes/a.md -> Vault/Reports/a.md]]", zazu);
  const a = authorize(call, zazu);
  assert.ok(a.ok && a.needsConfirm);
  assert.ok(!authorize(parseTurn("[[MOVE: Vault/a -> Windows/b]]", zazu), zazu).ok);
});

/* ---------------- schema / registry ---------------- */
test("defineAgent rejects inconsistent definitions", () => {
  assert.throws(() => defineAgent({ id: "x", name: "X", role: "r", tools: ["WRITE"], system: "s" }), /no writeRoots/);
  assert.throws(() => defineAgent({ id: "x", name: "X", role: "r", tools: ["NOPE"], system: "s" }), /unknown tools/);
  assert.throws(() => defineAgent({ id: "X", name: "X", role: "r", tools: ["LIST"], system: "s" }), /kebab/);
});

test("registry: 7 agents, 6 specialists, no tagSafe=false model in any chain", () => {
  assert.equal(Object.keys(AGENTS).length, 7);
  assert.equal(listSpecialists().length, 6);
  for (const a of Object.values(AGENTS))
    for (const m of a.models.chain) assert.ok(!/qwen3:0\.6b|qwen3\.5:4b|bonsai/.test(m), `${a.id} has ${m}`);
  assert.equal(getAgent("Coder").id, "coder");
});

test("prompts: no stale date, backslashes survive, roster generated, tools match permissions", () => {
  const z = renderSystem(zazu, { now: new Date("2026-11-17T12:00:00Z") });
  assert.match(z, /17 November 2026/);
  assert.doesNotMatch(z, /2026-11-13T09:00:00-08:00/);
  assert.match(z, /C:\\AIAssistant\\AIAccess/);
  assert.match(z, /UTC\+01:00/);
  for (const s of listSpecialists()) assert.match(z, new RegExp(`- ${s.name} —`));
  assert.doesNotMatch(z, /\[\[(WRITE|BASH):/);                  // Zazu coordinates, it does not execute
  const c = renderSystem(coder, { mode: "delegated" });
  assert.doesNotMatch(c, /\[\[ASK:/);                           // delegated: ASK removed
  assert.match(c, /RETURN CONTRACT/);
  assert.match(renderSystem(coder), /\[\[ASK:/);
  assert.match(renderSystem(AGENTS.tutor, { mode: "delegated" }), /DELEGATED MODE/);
  for (const a of Object.values(AGENTS))                        // every documented tool is really allowed
    for (const t of effectiveTools(a)) assert.match(renderSystem(a), new RegExp(`\\[\\[${t}:`));
});

test("parseAgentTurn wires delegates from the registry", () => {
  assert.equal(parseAgentTurn("[DELEGATE: Reviewer — review Projects/A/Foo.cs]", zazu).delegations[0].agent, "reviewer");
});

test("specialist outcome: a confirmed write at the step cap is still success", () => {
  const steps = [{ label: "Saved", output: "Saved 120 bytes to Vault/Notes/a.md" }];
  assert.equal(specialistOutcome({ finalText: "", steps, reachedStepLimit: true }).ok, true);
  assert.equal(specialistOutcome({ finalText: "STATUS: done\nSUMMARY: ok", steps: [], reachedStepLimit: false }).ok, true);
});

test("specialist outcome: no confirmed work, blocked, and needs_input", () => {
  const failed = [{ label: "Saved", output: "TOOL ERROR: path rejected" }];
  assert.equal(specialistOutcome({ finalText: "", steps: failed, reachedStepLimit: true }).ok, false);
  assert.equal(specialistOutcome({ finalText: "STATUS: blocked\nSUMMARY: no access", steps: [], reachedStepLimit: false }).ok, false);
  const needs = specialistOutcome({ finalText: "STATUS: needs_input\nSUMMARY: drafting\nQUESTION: Save to Vault/Notes?", steps: [], reachedStepLimit: true });
  assert.equal(needs.ok, true);
  assert.equal(needs.question, "Save to Vault/Notes?");
});

test("Coder prompt is task-aware and survives a saved persona", () => {
  const web = renderSystem(AGENTS.coder, { task: "Build a styled HTML page from the GDD, save to Vault/Reports/a.html" });
  assert.match(web, /NON-UNITY TASK/);
  assert.doesNotMatch(web, /UNITY WORKFLOW/);
  const unity = renderSystem(AGENTS.coder, { task: "Fix a C# script and the scene in the Unity project" });
  assert.match(unity, /UNITY WORKFLOW/);
  assert.doesNotMatch(unity, /NON-UNITY TASK/);
  const saved = { ...AGENTS.coder, system: () => "You are my custom Coder." };
  assert.match(renderSystem(saved, { task: "Write an HTML report" }), /NON-UNITY TASK/);
});

test("timezone offset follows the date (DST)", () => {
  assert.equal(makeContext({ now: new Date("2026-07-01T12:00:00Z") }).offset, "+02:00");
  assert.equal(makeContext({ now: new Date("2026-12-01T12:00:00Z") }).offset, "+01:00");
});
