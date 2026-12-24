// The fit decision, made in code from verified quotes and the early deals (never by the AI).
// - not_fit: a quote says consumer only, only Series A or later, or limited to one region.
// - fit: none of those, pre-seed/seed shown by a quote or an early deal, AI focus yes, B2B yes,
//   and geography global or multi-region.
// - review: everything else, with the missing points in the reason.
// "Not stated" is never treated as yes.

import type { FitStatus } from "../../../shared/constants.ts";
import type { CheckedFit } from "./answers.ts";

const EARLY = new Set(["pre_seed", "seed"]);

export interface FitChecks {
  early_stage: "quote" | "early_deal" | "later_only" | "not_shown";
  ai_focus: boolean;
  b2b: "yes" | "consumer_only" | "not_stated";
  geo_scope: "global" | "multi_region" | "limited" | "not_stated";
}

export interface FitDecision {
  status: Exclude<FitStatus, "unchecked">;
  reason: string;
  checks: FitChecks | null;
}

const short = (quote: string) => (quote.length > 120 ? `${quote.slice(0, 117)}...` : quote);

/** siteProblem: why the website could not be read (then the answer is review). */
export function decideFit(input: { answers: CheckedFit | null; earlyDealCount: number; siteProblem: string | null }): FitDecision {
  if (input.siteProblem || !input.answers) {
    return { status: "review", reason: `website could not be read: ${input.siteProblem ?? "no answer"}`, checks: null };
  }
  const a = input.answers;
  const stagesEarly = a.stages?.value.some((s) => EARLY.has(s)) ?? false;
  const laterOnly = !!a.stages && a.stages.only && !stagesEarly;
  const checks: FitChecks = {
    early_stage: laterOnly ? "later_only" : stagesEarly ? "quote" : input.earlyDealCount > 0 ? "early_deal" : "not_shown",
    ai_focus: a.aiFocus !== null,
    b2b: a.b2b?.value ?? "not_stated",
    geo_scope: a.geoScope?.value ?? "not_stated",
  };

  const notFit: string[] = [];
  if (a.b2b?.value === "consumer_only") notFit.push(`consumer only ("${short(a.b2b.quote)}")`);
  if (laterOnly && a.stages) notFit.push(`only Series A or later ("${short(a.stages.quote)}")`);
  if (a.geoScope?.value === "limited") {
    notFit.push(`limited to one region${a.geoNote ? `: ${a.geoNote.value}` : ""} ("${short(a.geoScope.quote)}")`);
  }
  if (notFit.length > 0) return { status: "not_fit", reason: `not fit: ${notFit.join("; ")}`, checks };

  const missing: string[] = [];
  if (checks.early_stage === "not_shown") missing.push("pre-seed or seed not shown (no quote, no early deal)");
  if (!checks.ai_focus) missing.push("AI focus not stated");
  if (checks.b2b !== "yes") missing.push("B2B not stated");
  if (checks.geo_scope !== "global" && checks.geo_scope !== "multi_region") missing.push("geography not stated (global or several regions)");
  if (missing.length > 0) return { status: "review", reason: `missing: ${missing.join("; ")}`, checks };

  const stage = checks.early_stage === "quote" ? "pre-seed/seed on its website" : `pre-seed/seed from ${input.earlyDealCount} early deal(s)`;
  const geo = checks.geo_scope === "global" ? "global" : "several regions";
  return { status: "fit", reason: `fit: ${stage}; AI; B2B; ${geo}`, checks };
}
