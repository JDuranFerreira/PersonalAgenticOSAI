/* ==========================================================================
   Specialist outcome — decide whether a delegated task really succeeded.
   Reaching the tool-step cap is not itself a failure: a specialist that
   confirmed real tool work and did not report "blocked" did the job.
   ========================================================================== */
import { parseReturn } from "./parse.js";

const FAILED_STEP = /^TOOL ERROR|^This (?:LIST|READ) request was already completed/i;

export function specialistOutcome({ finalText = "", steps = [], reachedStepLimit = false } = {}) {
  const ret = parseReturn(finalText);
  const confirmedWork = steps.some((step) => step.output && !FAILED_STEP.test(String(step.output).trim()));
  const ok = ret.status === "blocked" ? false
    : ret.status === "needs_input" ? true
    : (!reachedStepLimit || confirmedWork);
  return { ...ret, ok, confirmedWork };
}
