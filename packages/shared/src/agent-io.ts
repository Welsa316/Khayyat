import { z } from "zod";
import {
  COMPENSATION_ASSESSMENTS,
  EMPLOYMENT_TYPES,
  HEALTH_BENEFITS,
  INTERACTION_LOADS,
  LOCATION_ELIGIBILITY,
  REMOTE_SCOPES,
  SALARY_PERIODS,
  STABILITY_LEVELS,
  TIERS,
  VERDICTS,
  WORKPLACE_TYPES,
  REQUIREMENT_STATUSES,
  EMPLOYER_LEGITIMACY,
} from "./constants.js";

// Agent contracts. Output schemas are converted to JSON Schema and passed to
// `claude -p --json-schema`, then re-validated here before anything is saved.
// Keep them flat and explicit: small models follow simple shapes best.

const evidenceItem = z.object({
  requirement: z.string(),
  evidence: z.string(),
});

// ---------------------------------------------------------------------------
// Recruiter triage
// ---------------------------------------------------------------------------

export const triageJobInputSchema = z.object({
  jobId: z.string().uuid(),
  title: z.string(),
  employer: z.string(),
  locationText: z.string().nullable(),
  workplaceType: z.string(),
  remoteScope: z.string(),
  employmentType: z.string(),
  salaryText: z.string().nullable(),
  postedAt: z.string().nullable(),
  description: z.string(),
});

export const recruiterTriageInputSchema = z.object({
  categoryKey: z.string(),
  categoryLabel: z.string(),
  evaluationStandard: z.string(),
  candidateSnapshot: z.string(),
  jobs: z.array(triageJobInputSchema).min(1),
});
export type RecruiterTriageInput = z.infer<typeof recruiterTriageInputSchema>;

export const triageDecisionSchema = z.object({
  jobId: z.string(),
  decision: z.enum(["advance", "reject"]),
  reason: z.string(),
  workplaceType: z.enum(WORKPLACE_TYPES),
  remoteScope: z.enum(REMOTE_SCOPES),
  remoteRestrictions: z.string().nullable(),
  employmentType: z.enum(EMPLOYMENT_TYPES),
  salaryMin: z.number().nullable(),
  salaryMax: z.number().nullable(),
  salaryPeriod: z.enum(SALARY_PERIODS).nullable(),
  requiredQualifications: z.array(z.string()),
  preferredQualifications: z.array(z.string()),
  responsibilities: z.array(z.string()),
  knockouts: z.array(z.string()),
  benefitsMentioned: z.array(z.string()),
  healthInsuranceMentioned: z.boolean().nullable(),
  interactionLoad: z.enum(INTERACTION_LOADS),
  classYearGate: z.string().nullable(),
  /** Minimum years of experience the posting states, or null if it states none. */
  yearsExperienceRequired: z.number().nullable(),
  educationRequired: z.string().nullable(),
  certificationsRequired: z.array(z.string()),
  technologies: z.array(z.string()),
  /** low: the decision is a close call; the software recruiter escalates these to Opus. */
  confidence: z.enum(["high", "medium", "low"]),
});
export type TriageDecision = z.infer<typeof triageDecisionSchema>;

export const recruiterTriageOutputSchema = z.object({
  jobs: z.array(triageDecisionSchema),
});
export type RecruiterTriageOutput = z.infer<typeof recruiterTriageOutputSchema>;

// ---------------------------------------------------------------------------
// Eligibility audit
// ---------------------------------------------------------------------------

export const evaluationJobInputSchema = z.object({
  jobId: z.string().uuid(),
  title: z.string(),
  employer: z.string(),
  locationText: z.string().nullable(),
  workplaceType: z.string(),
  remoteScope: z.string(),
  remoteRestrictions: z.string().nullable(),
  employmentType: z.string(),
  salaryText: z.string().nullable(),
  sourceUrl: z.string(),
  description: z.string(),
  requirements: z.object({
    required: z.array(z.string()),
    preferred: z.array(z.string()),
    knockouts: z.array(z.string()),
    responsibilities: z.array(z.string()),
    benefits: z.array(z.string()),
  }),
  triage: z.object({
    interactionLoad: z.string(),
    healthInsuranceMentioned: z.boolean().nullable(),
    classYearGate: z.string().nullable(),
  }),
});

export const candidateDossierSchema = z.object({
  /** WALID-CAREER-SOURCE-OF-TRUTH.md, verbatim. */
  truthFile: z.string().min(1),
  /** ATS-AUTOMATED-SCREENING-RULES.md, verbatim. */
  atsRules: z.string(),
  /** Knockout facts; status 'unknown' must never be guessed. */
  attributes: z.array(z.object({ key: z.string(), value: z.string().nullable(), status: z.string(), note: z.string().nullable() })),
  locationRules: z.string(),
});
export type CandidateDossier = z.infer<typeof candidateDossierSchema>;

export const eligibilityInputSchema = z.object({
  rubricVersion: z.string(),
  candidate: candidateDossierSchema,
  category: z.object({
    key: z.string(),
    label: z.string(),
    evaluationStandard: z.string(),
    masterResumeLabel: z.string(),
    compensationRules: z.string(),
  }),
  jobs: z.array(evaluationJobInputSchema).min(1),
});
export type EligibilityInput = z.infer<typeof eligibilityInputSchema>;

export const jobEvaluationSchema = z.object({
  jobId: z.string(),
  verdict: z.enum(VERDICTS),
  tier: z.enum(TIERS).nullable(),
  fitScore: z.number().int().min(0).max(100),
  hardDisqualifiers: z.array(evidenceItem),
  confirmedQualifications: z.array(evidenceItem),
  transferableQualifications: z.array(evidenceItem),
  preferredQualifications: z.array(
    z.object({ requirement: z.string(), met: z.boolean(), evidence: z.string() }),
  ),
  gaps: z.array(evidenceItem),
  missingInformation: z.array(z.object({ item: z.string(), howToResolve: z.string() })),
  interactionLoad: z.enum(INTERACTION_LOADS),
  healthBenefits: z.enum(HEALTH_BENEFITS),
  stability: z.enum(STABILITY_LEVELS),
  locationEligibility: z.enum(LOCATION_ELIGIBILITY),
  compensationAssessment: z.enum(COMPENSATION_ASSESSMENTS),
  /**
   * Every listed requirement, classified against the Candidate Truth File.
   * A mandatory requirement that is clearly not met belongs in
   * hardDisqualifiers too; a missing preferred qualification never does.
   */
  requirementAssessments: z.array(
    z.object({
      requirement: z.string(),
      kind: z.enum(["mandatory", "preferred"]),
      status: z.enum(REQUIREMENT_STATUSES),
      evidence: z.string(),
    }),
  ),
  employerLegitimacy: z.enum(EMPLOYER_LEGITIMACY),
  /** Would a recruiter see Walid as a credible candidate, and why (one or two sentences). */
  credibility: z.string(),
  summary: z.string(),
});
export type JobEvaluation = z.infer<typeof jobEvaluationSchema>;

export const eligibilityOutputSchema = z.object({
  evaluations: z.array(jobEvaluationSchema),
});
export type EligibilityOutput = z.infer<typeof eligibilityOutputSchema>;

// ---------------------------------------------------------------------------
// Chief of Staff daily report
// ---------------------------------------------------------------------------

export const dailyReportInputSchema = z.object({
  reportDate: z.string(),
  timezone: z.string(),
  // Every number below is computed deterministically from the database.
  metrics: z.record(z.string(), z.number()),
  shortlist: z.array(
    z.object({
      title: z.string(),
      employer: z.string(),
      tier: z.string().nullable(),
      verdict: z.string(),
      fitScore: z.number(),
      location: z.string().nullable(),
      salary: z.string().nullable(),
      healthBenefits: z.string(),
      interactionLoad: z.string(),
      summary: z.string(),
      url: z.string(),
    }),
  ),
  failures: z.array(z.object({ task: z.string(), error: z.string() })),
  openHumanActions: z.array(z.object({ title: z.string(), priority: z.string() })),
  sourceHealth: z.array(z.object({ source: z.string(), status: z.string(), detail: z.string() })),
});
export type DailyReportInput = z.infer<typeof dailyReportInputSchema>;

export const dailyReportOutputSchema = z.object({
  headline: z.string(),
  summaryMarkdown: z.string(),
  priorities: z.array(z.string()),
  risks: z.array(z.string()),
});
export type DailyReportOutput = z.infer<typeof dailyReportOutputSchema>;
