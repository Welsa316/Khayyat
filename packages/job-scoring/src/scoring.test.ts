import type { CanonicalPosting, JobEvaluation } from "@ra/shared";
import { describe, expect, it } from "vitest";
import { applyEvaluationGuards, isShortlisted } from "./guards.js";
import { classifyLocation, prescreen, type PrescreenConfig } from "./prescreen.js";

const base = (overrides: Partial<CanonicalPosting> = {}): CanonicalPosting => ({
  adapter: "greenhouse", sourceJobId: "1", sourceUrl: "https://x.test/1", applyUrl: null, employerName: "Acme",
  title: "Software Engineer I", department: null, locationText: "Remote - US", city: null, region: null, country: "US",
  workplaceType: "remote", remoteScope: "us", remoteRestrictions: null, employmentType: "full_time", salary: null,
  descriptionText: "", postedAt: "2026-11-05T00:00:00Z", sourceUpdatedAt: null, contentHash: "a".repeat(64), ...overrides,
});

const rules = { minHourlyRate: 20, minHourlyRateWithMedical: 18, lightPresenceRelocationFloor: 50_000, fullRelocationFloor: 60_000 };
const cfg: PrescreenConfig = {
  categories: [
    { key: "software_engineering", enabled: true, localOnly: false, sortOrder: 10, includePatterns: ["software engineer", "software", "developer", "qa engineer"], excludePatterns: ["senior", "sr", "staff", "intern"], ...rules },
    { key: "it_support", enabled: true, localOnly: false, sortOrder: 20, includePatterns: ["it", "infrastructure", "systems administrator", "help desk"], excludePatterns: ["senior", "sr", "manager"], ...rules },
    { key: "local_employment", enabled: true, localOnly: true, sortOrder: 40, includePatterns: ["developer", "software", "engineer", "technician", "it"], excludePatterns: ["senior"], minHourlyRate: 20, minHourlyRateWithMedical: 18, lightPresenceRelocationFloor: null, fullRelocationFloor: null },
  ],
  exclusions: [{ pattern: "talenexis", kind: "staffing_mill" }],
  metroPlaces: ["Kenner", "Metairie", "New Orleans"],
  homeRegion: { code: "LA", name: "Louisiana" },
  freshnessDays: 30,
  now: "2026-11-11T00:00:00Z",
};

describe("prescreen", () => {
  it("prefers the more specific category term", () => {
    expect(prescreen(base({ title: "Software Engineer, Web Infrastructure" }), cfg).categoryKey).toBe("software_engineering");
    expect(prescreen(base({ title: "IT Systems Administrator" }), cfg).categoryKey).toBe("it_support");
  });

  it("matches whole words only (Credit Analyst is not IT)", () => {
    expect(prescreen(base({ title: "Credit Analyst" }), cfg).categoryKey).toBeNull();
  });

  it("routes metro roles to the local standard", () => {
    const r = prescreen(base({ title: "Web Developer", workplaceType: "onsite", remoteScope: "not_remote", locationText: "Metairie, LA", city: "Metairie", region: "LA" }), cfg);
    expect(r).toMatchObject({ categoryKey: "local_employment", passed: true });
  });

  it("rejects seniority, role scope, skip-listed employers, class-year gates and non-US roles with reasons", () => {
    expect(prescreen(base({ title: "Senior Software Engineer" }), cfg)).toMatchObject({ passed: false });
    expect(prescreen(base({ title: "Software Developer", employerName: "Talenexis LLC" }), cfg).reasons[0]).toMatch(/skip list/);
    expect(prescreen(base({ title: "Software Engineer Intern, Summer 2027" }), cfg).passed).toBe(false);
    expect(prescreen(base({ title: "Software Engineer", remoteScope: "non_us", locationText: "Remote - Canada" }), cfg).reasons.join()).toMatch(/outside the US/);
  });

  it("drops stale postings", () => {
    expect(prescreen(base({ postedAt: "2026-09-01T00:00:00Z" }), cfg).reasons[0]).toMatch(/stale/);
  });

  it("applies pay floors only to listed pay", () => {
    const low = prescreen(base({ salary: { min: 15, max: 16, currency: "USD", period: "hour", text: null } }), cfg);
    expect(low.passed).toBe(false);
    const medicalOnly = prescreen(base({ salary: { min: 18.5, max: 19, currency: "USD", period: "hour", text: null } }), cfg);
    expect(medicalOnly.passed).toBe(true);
    expect(medicalOnly.reasons.join()).toMatch(/confirmed medical/);
    expect(prescreen(base({ salary: null }), cfg).passed).toBe(true); // unlisted pay is never a rejection
  });

  it("classifies location buckets", () => {
    expect(classifyLocation(base({ workplaceType: "onsite", locationText: "Baton Rouge, LA", region: "LA" }), cfg)).toBe("home_region_other");
    expect(classifyLocation(base({ workplaceType: "onsite", locationText: "Austin, TX", region: "TX" }), cfg)).toBe("out_of_region");
    expect(classifyLocation(base({ workplaceType: "remote", remoteScope: "us_restricted" }), cfg)).toBe("remote_restricted");
  });
});

const evaluation = (overrides: Partial<JobEvaluation> = {}): JobEvaluation => ({
  jobId: "j", verdict: "qualified", tier: "S", fitScore: 80, hardDisqualifiers: [], confirmedQualifications: [],
  transferableQualifications: [], preferredQualifications: [], gaps: [], missingInformation: [], interactionLoad: "low",
  healthBenefits: "confirmed", stability: "good", locationEligibility: "local", compensationAssessment: "meets_floor",
  requirementAssessments: [], employerLegitimacy: "verified", credibility: "", summary: "", ...overrides,
});
const job = { employmentType: "full_time", salaryMin: null, salaryMax: null, salaryPeriod: null } as const;

describe("evaluation guards", () => {
  it("passes a clean qualified verdict through", () => {
    expect(applyEvaluationGuards(evaluation(), job, rules)).toEqual({ verdict: "qualified", tier: "S", adjustments: [] });
  });

  it("a hard disqualifier can never be qualified", () => {
    const g = applyEvaluationGuards(evaluation({ hardDisqualifiers: [{ requirement: "Active TS/SCI", evidence: "none held" }] }), job, rules);
    expect(g).toMatchObject({ verdict: "not_qualified", tier: null });
  });

  it("excludes very high interaction load and caps high at B", () => {
    expect(applyEvaluationGuards(evaluation({ interactionLoad: "very_high" }), job, rules).verdict).toBe("excluded");
    expect(applyEvaluationGuards(evaluation({ interactionLoad: "high" }), job, rules).tier).toBe("B");
  });

  it("re-checks listed pay against the floors regardless of the model", () => {
    const sub = applyEvaluationGuards(evaluation(), { ...job, salaryMin: 16, salaryMax: 17, salaryPeriod: "hour" }, rules);
    expect(sub.verdict).toBe("excluded");
    const medicalGated = applyEvaluationGuards(evaluation({ healthBenefits: "likely_verify" }), { ...job, salaryMax: 19, salaryPeriod: "hour" }, rules);
    expect(medicalGated.verdict).toBe("needs_research");
    const confirmed = applyEvaluationGuards(evaluation({ healthBenefits: "confirmed" }), { ...job, salaryMax: 19, salaryPeriod: "hour" }, rules);
    expect(confirmed.verdict).toBe("qualified");
  });

  it("enforces part-time medical and relocation floors", () => {
    expect(applyEvaluationGuards(evaluation({ healthBenefits: "no" }), { ...job, employmentType: "part_time" }, rules).verdict).toBe("excluded");
    expect(applyEvaluationGuards(evaluation({ healthBenefits: "unverified" }), { ...job, employmentType: "part_time" }, rules).tier).toBe("B");
    expect(applyEvaluationGuards(evaluation({ locationEligibility: "relocation_required" }), { ...job, salaryMax: 55_000, salaryPeriod: "year" }, rules).verdict).toBe("excluded");
    expect(applyEvaluationGuards(evaluation({ locationEligibility: "light_presence_out_of_state" }), { ...job, salaryMax: 70_000, salaryPeriod: "year" }, rules).tier).toBe("A");
  });

  it("shortlists only qualified/stretch in tiers S–B", () => {
    expect(isShortlisted({ verdict: "stretch", tier: "B" })).toBe(true);
    expect(isShortlisted({ verdict: "qualified", tier: "C" })).toBe(false);
    expect(isShortlisted({ verdict: "needs_research", tier: null })).toBe(false);
  });
});
