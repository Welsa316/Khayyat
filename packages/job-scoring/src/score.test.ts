import { describe, expect, it } from "vitest";
import { DEFAULT_WEIGHTS, scoreQualification, type ScoreEvaluation, type ScoreJobFacts } from "./score.js";

const now = new Date("2026-11-11T12:00:00Z");
const opts = {
  weights: DEFAULT_WEIGHTS,
  thresholds: { priority: 85, secondary: 70 },
  compensation: { preferredAnnualTarget: 60000, flexibleAnnualMinimum: 48000, flexibleRequiresBenefits: true },
  now,
};

const job = (over: Partial<ScoreJobFacts> = {}): ScoreJobFacts => ({
  salaryMin: 70000, salaryMax: 90000, salaryPeriod: "year", postedAt: new Date("2026-11-08T00:00:00Z"), ...over,
});

const evaluation = (over: Partial<ScoreEvaluation> = {}): ScoreEvaluation => ({
  hardDisqualifiers: [],
  requirementAssessments: [
    { requirement: "JavaScript", kind: "mandatory", status: "confirmed", evidence: "RewardsDesk" },
    { requirement: "SQL", kind: "mandatory", status: "confirmed", evidence: "PostgreSQL on client work" },
    { requirement: "Vue or React", kind: "mandatory", status: "confirmed", evidence: "Vue 3 production apps" },
  ],
  locationEligibility: "us_remote",
  healthBenefits: "confirmed",
  stability: "good",
  interactionLoad: "low",
  employerLegitimacy: "verified",
  compensationAssessment: "meets_floor",
  ...over,
});

describe("qualification score", () => {
  it("routes a strong, well-paid, confirmed match to priority", () => {
    const s = scoreQualification(evaluation(), "qualified", job(), opts);
    expect(s.score).toBeGreaterThanOrEqual(85);
    expect(s.routing).toBe("priority");
    expect(s.components.map((c) => c.max)).toEqual([25, 20, 20, 20, 15]);
  });

  it("a high score never overrides a hard disqualifier", () => {
    const s = scoreQualification(
      evaluation({ hardDisqualifiers: [{ requirement: "3+ years of professional software employment", evidence: "Freelance since 2025 only" }] }),
      "qualified",
      job(),
      opts,
    );
    expect(s.routing).toBe("rejected");
    expect(s.components[0]!.points).toBe(0);
    expect(s.components[0]!.reasons.join()).toMatch(/3\+ years/);
  });

  it("missing preferred experience lowers the score but never rejects", () => {
    const base = evaluation();
    const withPreferredGaps = evaluation({
      requirementAssessments: [
        ...base.requirementAssessments,
        { requirement: "Kubernetes", kind: "preferred", status: "not_met", evidence: "Not in the truth file" },
        { requirement: "AWS certification", kind: "preferred", status: "not_met", evidence: "None held" },
      ],
    });
    const a = scoreQualification(base, "qualified", job(), opts);
    const b = scoreQualification(withPreferredGaps, "qualified", job(), opts);
    expect(b.score).toBeLessThan(a.score);
    expect(b.routing).not.toBe("rejected");
    expect(b.components[0]!.points).toBe(a.components[0]!.points); // hard qualifications untouched
  });

  it("an unrelated project does not count as a mandatory requirement met", () => {
    const s = scoreQualification(
      evaluation({
        requirementAssessments: [
          { requirement: "2 years as a professional software engineer", kind: "mandatory", status: "not_met", evidence: "Freelance work is not employment" },
          { requirement: "JavaScript", kind: "mandatory", status: "confirmed", evidence: "RewardsDesk" },
        ],
      }),
      "stretch",
      job(),
      opts,
    );
    expect(s.components[0]!.points).toBeCloseTo(12.5, 1);
    expect(s.routing).not.toBe("priority");
  });

  it("annualizes hourly pay and applies the flexible minimum only with benefits", () => {
    const hourly = job({ salaryMin: 25, salaryMax: 25, salaryPeriod: "hour" }); // $52,000/yr
    const confirmed = scoreQualification(evaluation(), "qualified", hourly, opts);
    const unconfirmed = scoreQualification(evaluation({ healthBenefits: "unverified" }), "qualified", hourly, opts);
    expect(confirmed.components[3]!.reasons[0]).toMatch(/52,000.*hourly/);
    expect(confirmed.components[3]!.points).toBe(14);
    expect(unconfirmed.components[3]!.points).toBe(7);
    expect(unconfirmed.flags).toContain("benefits_unconfirmed");
  });

  it("flags missing compensation instead of inventing it", () => {
    const s = scoreQualification(evaluation(), "qualified", job({ salaryMin: null, salaryMax: null, salaryPeriod: null }), opts);
    expect(s.flags).toContain("compensation_missing");
    expect(s.components[3]!.points).toBe(10);
  });

  it("uses the configured weights and thresholds", () => {
    const weights = { hardQualifications: 50, skillAlignment: 10, location: 10, compensation: 20, opportunityQuality: 10 };
    const s = scoreQualification(evaluation(), "qualified", job(), { ...opts, weights, thresholds: { priority: 100, secondary: 60 } });
    expect(s.components.map((c) => c.max)).toEqual([50, 10, 10, 20, 10]);
    expect(s.routing).toBe("secondary");
  });

  it("routes a weak but eligible job to archive, not rejection", () => {
    const s = scoreQualification(
      evaluation({ locationEligibility: "relocation_required", stability: "low", healthBenefits: "unverified", employerLegitimacy: "unclear" }),
      "stretch",
      job({ salaryMin: 40000, salaryMax: 44000, postedAt: new Date("2026-09-01") }),
      opts,
    );
    expect(s.routing).toBe("archive");
  });

  it("rejects an ineligible location regardless of score", () => {
    expect(scoreQualification(evaluation({ locationEligibility: "ineligible" }), "qualified", job(), opts).routing).toBe("rejected");
  });
});
