import { toAnnual, type JobEvaluation, type Routing, type Verdict } from "@ra/shared";

// The configurable 100-point qualification score. It is a prioritization
// heuristic, not a predicted interview probability. It is computed
// deterministically from the auditor's structured classification, so every
// point traces to a stated reason, and a hard disqualifier always routes to
// "rejected" whatever the total.

export interface ScoreWeights {
  hardQualifications: number;
  skillAlignment: number;
  location: number;
  compensation: number;
  opportunityQuality: number;
}

export const DEFAULT_WEIGHTS: ScoreWeights = { hardQualifications: 25, skillAlignment: 20, location: 20, compensation: 20, opportunityQuality: 15 };

export interface ScoreThresholds {
  priority: number;
  secondary: number;
}

export interface CompensationTargets {
  /** At or above this annual figure the compensation dimension scores in full. */
  preferredAnnualTarget: number | null;
  /** Acceptable floor when benefits are confirmed. */
  flexibleAnnualMinimum: number | null;
  flexibleRequiresBenefits: boolean;
}

export interface ScoreJobFacts {
  salaryMin: number | null;
  salaryMax: number | null;
  salaryPeriod: "hour" | "year" | "month" | "week" | null;
  postedAt: Date | null;
}

export type ScoreEvaluation = Pick<
  JobEvaluation,
  | "hardDisqualifiers"
  | "requirementAssessments"
  | "locationEligibility"
  | "healthBenefits"
  | "stability"
  | "interactionLoad"
  | "employerLegitimacy"
  | "compensationAssessment"
>;

export interface ScoreComponent {
  key: keyof ScoreWeights;
  label: string;
  points: number;
  max: number;
  reasons: string[];
}

export interface QualificationScore {
  score: number;
  routing: Routing;
  components: ScoreComponent[];
  flags: string[];
}

const REQUIREMENT_CREDIT = { confirmed: 1, partial: 0.6, unverified: 0.25, not_met: 0 } as const;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function hardQualifications(e: ScoreEvaluation): { ratio: number; reasons: string[] } {
  const mandatory = e.requirementAssessments.filter((r) => r.kind === "mandatory");
  if (e.hardDisqualifiers.length > 0) {
    return { ratio: 0, reasons: e.hardDisqualifiers.map((d) => `Hard disqualifier: ${d.requirement}`) };
  }
  if (mandatory.length === 0) return { ratio: 0.8, reasons: ["No mandatory requirements were listed; scored as mostly met pending review"] };
  const credit = mandatory.reduce((sum, r) => sum + REQUIREMENT_CREDIT[r.status], 0);
  const counts = (s: keyof typeof REQUIREMENT_CREDIT) => mandatory.filter((r) => r.status === s).length;
  const reasons = [`${counts("confirmed")} of ${mandatory.length} mandatory requirements confirmed`];
  if (counts("partial")) reasons.push(`${counts("partial")} partially or transferably met`);
  if (counts("unverified")) reasons.push(`${counts("unverified")} unverified`);
  if (counts("not_met")) reasons.push(`${counts("not_met")} not met`);
  return { ratio: credit / mandatory.length, reasons };
}

function skillAlignment(e: ScoreEvaluation): { ratio: number; reasons: string[] } {
  const all = e.requirementAssessments;
  if (all.length === 0) return { ratio: 0.5, reasons: ["No requirements to compare against"] };
  // Preferred items count half: missing preferred experience lowers the score
  // a little and never rejects.
  let earned = 0;
  let possible = 0;
  for (const r of all) {
    const weight = r.kind === "mandatory" ? 1 : 0.5;
    possible += weight;
    earned += weight * REQUIREMENT_CREDIT[r.status];
  }
  const preferredMissing = all.filter((r) => r.kind === "preferred" && (r.status === "not_met" || r.status === "unverified")).length;
  const reasons = [`${Math.round((earned / possible) * 100)}% of weighted requirements supported by the truth file`];
  if (preferredMissing) reasons.push(`${preferredMissing} preferred qualification(s) not shown (lowers, never rejects)`);
  return { ratio: earned / possible, reasons };
}

const LOCATION_CREDIT: Record<JobEvaluation["locationEligibility"], [number, string]> = {
  local: [1, "Within the commute area"],
  us_remote: [1, "US remote, Louisiana eligible"],
  light_presence_out_of_state: [0.6, "Occasional travel out of state"],
  relocation_required: [0.3, "Requires relocation"],
  unknown: [0.4, "Location eligibility unverified"],
  ineligible: [0, "Location ineligible"],
};

function compensation(job: ScoreJobFacts, e: ScoreEvaluation, targets: CompensationTargets): { ratio: number; reasons: string[]; flags: string[] } {
  const top = job.salaryMax ?? job.salaryMin;
  if (top == null || !job.salaryPeriod) {
    return { ratio: 0.5, reasons: ["Compensation not listed; scored neutral"], flags: ["compensation_missing"] };
  }
  const annual = Math.round(toAnnual(top, job.salaryPeriod));
  const label = `$${annual.toLocaleString("en-US")}/yr${job.salaryPeriod === "hour" ? " (hourly × 2,080)" : ""}`;
  if (e.compensationAssessment === "below_floor") return { ratio: 0, reasons: [`${label} is below the hard floor`], flags: [] };
  if (targets.preferredAnnualTarget != null && annual >= targets.preferredAnnualTarget) {
    return { ratio: 1, reasons: [`${label} meets the $${targets.preferredAnnualTarget.toLocaleString("en-US")} target`], flags: [] };
  }
  if (targets.flexibleAnnualMinimum != null && annual >= targets.flexibleAnnualMinimum) {
    const benefits = e.healthBenefits;
    if (benefits === "confirmed") return { ratio: 0.7, reasons: [`${label}: above the flexible minimum with benefits confirmed`], flags: [] };
    if (!targets.flexibleRequiresBenefits) return { ratio: 0.6, reasons: [`${label}: above the flexible minimum`], flags: [] };
    return {
      ratio: benefits === "likely_verify" ? 0.5 : 0.35,
      reasons: [`${label}: above the flexible minimum, but benefits are ${benefits === "likely_verify" ? "likely, not confirmed" : "not confirmed"}`],
      flags: ["benefits_unconfirmed"],
    };
  }
  return { ratio: 0.1, reasons: [`${label} is below the flexible minimum; strategic exceptions need manual review`], flags: ["below_flexible_minimum"] };
}

const STABILITY = { excellent: 1, good: 0.8, moderate: 0.5, low: 0.2, unknown: 0.5 } as const;
const BENEFITS = { confirmed: 1, likely_verify: 0.6, unverified: 0.4, no: 0 } as const;
const LEGITIMACY = { verified: 1, likely: 0.8, unclear: 0.4, concerns: 0 } as const;
const INTERACTION = { low: 1, moderate: 0.8, high: 0.4, very_high: 0, unknown: 0.6 } as const;

function opportunityQuality(e: ScoreEvaluation, job: ScoreJobFacts, now: Date): { ratio: number; reasons: string[]; flags: string[] } {
  const ageDays = job.postedAt ? (now.getTime() - job.postedAt.getTime()) / 86_400_000 : null;
  const freshness = ageDays == null ? 0.5 : ageDays <= 7 ? 1 : ageDays <= 14 ? 0.8 : ageDays <= 30 ? 0.5 : 0.2;
  const ratio =
    STABILITY[e.stability] * 0.35 +
    BENEFITS[e.healthBenefits] * 0.25 +
    freshness * 0.2 +
    LEGITIMACY[e.employerLegitimacy] * 0.1 +
    INTERACTION[e.interactionLoad] * 0.1;
  const reasons = [
    `stability ${e.stability}`,
    `health benefits ${e.healthBenefits.replace("_", " ")}`,
    ageDays == null ? "posting date unknown" : `posted ${Math.round(ageDays)} day(s) ago`,
    `employer legitimacy ${e.employerLegitimacy}`,
    `interaction load ${e.interactionLoad.replace("_", " ")}`,
  ];
  const flags = e.employerLegitimacy === "concerns" ? ["employer_legitimacy_concerns"] : [];
  return { ratio, reasons, flags };
}

export function scoreQualification(
  e: ScoreEvaluation,
  guardedVerdict: Verdict,
  job: ScoreJobFacts,
  opts: { weights: ScoreWeights; thresholds: ScoreThresholds; compensation: CompensationTargets; now?: Date },
): QualificationScore {
  const now = opts.now ?? new Date();
  const w = opts.weights;
  const hard = hardQualifications(e);
  const skills = skillAlignment(e);
  const [locRatio, locReason] = LOCATION_CREDIT[e.locationEligibility];
  const comp = compensation(job, e, opts.compensation);
  const quality = opportunityQuality(e, job, now);

  const components: ScoreComponent[] = [
    { key: "hardQualifications", label: "Hard qualifications", max: w.hardQualifications, points: round1(hard.ratio * w.hardQualifications), reasons: hard.reasons },
    { key: "skillAlignment", label: "Skill alignment", max: w.skillAlignment, points: round1(skills.ratio * w.skillAlignment), reasons: skills.reasons },
    { key: "location", label: "Location eligibility", max: w.location, points: round1(locRatio * w.location), reasons: [locReason] },
    { key: "compensation", label: "Compensation", max: w.compensation, points: round1(comp.ratio * w.compensation), reasons: comp.reasons },
    { key: "opportunityQuality", label: "Opportunity quality", max: w.opportunityQuality, points: round1(quality.ratio * w.opportunityQuality), reasons: quality.reasons },
  ];
  const total = components.reduce((sum, c) => sum + c.points, 0);
  const possible = components.reduce((sum, c) => sum + c.max, 0) || 1;
  const score = Math.max(0, Math.min(100, Math.round((total / possible) * 100)));

  const disqualified =
    e.hardDisqualifiers.length > 0 ||
    e.locationEligibility === "ineligible" ||
    guardedVerdict === "excluded" ||
    guardedVerdict === "not_qualified";
  const routing: Routing = disqualified
    ? "rejected"
    : score >= opts.thresholds.priority
      ? "priority"
      : score >= opts.thresholds.secondary
        ? "secondary"
        : "archive";
  return { score, routing, components, flags: [...comp.flags, ...quality.flags] };
}
