import { toAnnual, toHourly, type JobEvaluation, type Tier, type Verdict } from "@ra/shared";

// Deterministic guard rails applied to every eligibility-auditor verdict.
// The model judges qualifications; these rules make sure its verdict can never
// contradict Walid's stated floors, whatever the model wrote.

export interface GuardJobFacts {
  employmentType: string;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryPeriod: "hour" | "year" | "month" | "week" | null;
}

export interface GuardCategoryRules {
  minHourlyRate: number | null;
  minHourlyRateWithMedical: number | null;
  lightPresenceRelocationFloor: number | null;
  fullRelocationFloor: number | null;
}

export interface GuardedVerdict {
  verdict: Verdict;
  tier: Tier | null;
  adjustments: string[];
}

const TIER_ORDER: Tier[] = ["S", "A", "B", "C"];
function capTier(tier: Tier | null, cap: Tier): Tier | null {
  if (!tier) return tier;
  return TIER_ORDER.indexOf(tier) < TIER_ORDER.indexOf(cap) ? cap : tier;
}

export function applyEvaluationGuards(e: JobEvaluation, job: GuardJobFacts, rules: GuardCategoryRules): GuardedVerdict {
  let verdict: Verdict = e.verdict;
  let tier: Tier | null = e.tier;
  const adjustments: string[] = [];
  const exclude = (why: string, as: Verdict = "excluded") => {
    if (verdict !== as) adjustments.push(why);
    verdict = as;
    tier = null;
  };
  const cap = (to: Tier, why: string) => {
    const capped = capTier(tier, to);
    if (capped !== tier) adjustments.push(why);
    tier = capped;
  };

  const top = job.salaryMax ?? job.salaryMin;
  const hourly = top != null && job.salaryPeriod ? toHourly(top, job.salaryPeriod) : null;
  const annual = top != null && job.salaryPeriod ? toAnnual(top, job.salaryPeriod) : null;

  if (e.hardDisqualifiers.length > 0 && (verdict === "qualified" || verdict === "stretch")) {
    exclude("hard disqualifier present — cannot be qualified", "not_qualified");
  }
  if (e.interactionLoad === "very_high") exclude("interaction load VERY HIGH is excluded");
  if (e.interactionLoad === "high") cap("B", "interaction load HIGH caps the tier at B");
  if (e.locationEligibility === "ineligible") exclude("location ineligible");
  if (e.compensationAssessment === "below_floor") exclude("below the compensation floor");
  if (e.compensationAssessment === "admitted_on_confirmed_medical" && e.healthBenefits !== "confirmed") {
    exclude("admitted on medical, but medical is not confirmed", "needs_research");
  }

  // Pay floors re-checked from the stored salary, independent of the model.
  if (hourly != null && rules.minHourlyRateWithMedical != null && hourly < rules.minHourlyRateWithMedical) {
    exclude(`listed pay $${hourly.toFixed(2)}/hr is under the absolute floor`);
  } else if (hourly != null && rules.minHourlyRate != null && hourly < rules.minHourlyRate && e.healthBenefits !== "confirmed") {
    exclude(`listed pay $${hourly.toFixed(2)}/hr needs CONFIRMED medical to qualify`, "needs_research");
  }

  if (job.employmentType === "part_time") {
    if (e.healthBenefits === "no") exclude("part-time without employer medical");
    else if (e.healthBenefits !== "confirmed") cap("B", "part-time with unconfirmed medical caps the tier at B");
  }

  if (e.locationEligibility === "relocation_required") {
    if (annual != null && rules.fullRelocationFloor != null && annual < rules.fullRelocationFloor) {
      exclude("relocation required below the full relocation floor");
    } else cap("B", "relocation required ranks below local and remote roles");
  }
  if (e.locationEligibility === "light_presence_out_of_state") {
    if (annual != null && rules.lightPresenceRelocationFloor != null && annual < rules.lightPresenceRelocationFloor) {
      exclude("out-of-state presence below the light-presence floor");
    } else cap("A", "out-of-state presence ranks below an equivalent local or remote role");
  }

  if ((verdict === "qualified" || verdict === "stretch") && tier === null) {
    tier = "C";
    adjustments.push("qualified without a tier — defaulted to C");
  }
  if (verdict !== "qualified" && verdict !== "stretch") tier = null;

  return { verdict, tier, adjustments };
}

export function isShortlisted(g: Pick<GuardedVerdict, "verdict" | "tier">): boolean {
  return (g.verdict === "qualified" || g.verdict === "stretch") && (g.tier === "S" || g.tier === "A" || g.tier === "B");
}
