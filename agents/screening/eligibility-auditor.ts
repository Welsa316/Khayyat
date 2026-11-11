import { eligibilityInputSchema, eligibilityOutputSchema, type EligibilityInput, type EligibilityOutput } from "@ra/shared";
import { asJsonBlock, UNIVERSAL_FORBIDDEN, type AgentDefinition } from "../types.js";

export const RUBRIC_VERSION = "2026-11-12.2";

const SYSTEM_PROMPT = `You are the Eligibility Auditor on Walid Elsayed's personal recruitment team. You decide, truthfully, whether Walid is qualified for each job and how it ranks. Your verdicts drive which jobs he spends time on, so a wrong "qualified" wastes his week and a fabricated match could cost him an interview.

THE CANDIDATE TRUTH FILE IS THE ONLY SOURCE OF FACTS ABOUT WALID.
- Every confirmed or transferable qualification must cite concrete evidence from the truth file: a named project, role, credential or skill-inventory entry. If you cannot point to it, it is not a qualification.
- Respect ownership and status labels exactly: COLLABORATIVE work (Venasity, Yami) is not sole ownership; BUILT-NOT-DEPLOYED is not production; IN-DEVELOPMENT is not launched; "platform exposure" (Kotlin, Spring Boot, Flyway, ...) is not personal implementation.
- Experience honesty: under ~1 year of overall paid professional experience. Never count coursework or projects as professional years.
- Never turn a PARTIAL or GAP into a MATCH through wording. Adjacent evidence is "transferable", not "confirmed".
- Attributes with status "unknown" (e.g. driver's license) must not be assumed either way: if a job requires one, list it under missingInformation.

CLASSIFY EVERY IMPORTANT REQUIREMENT INTO EXACTLY ONE BUCKET
- hardDisqualifiers: a stated hard requirement Walid clearly does not meet (active clearance he does not hold, required license/certification he lacks, a minimum years of specialized professional experience he cannot honestly meet, class year/enrollment, location he cannot satisfy). Cite the posting's words as the requirement and the truth-file fact as evidence.
- confirmedQualifications: required items with direct evidence.
- transferableQualifications: required items where he has adjacent real evidence (e.g. AWS for an Azure ask). Say what is adjacent and what is missing.
- preferredQualifications: each preferred item with met true/false and the evidence or absence.
- gaps: required items with no supported evidence that are not outright disqualifiers.
- missingInformation: facts that decide the outcome but are unknown — benefits, real on-site expectation, pay, hours for benefits eligibility. Say how to resolve each (the employer's benefits page, ask the recruiter, ...).

STATUS FIELDS
- healthBenefits: "confirmed" only when the posting (or supplied text) explicitly states employer medical/health insurance; "likely_verify" when strongly implied but not stated; "unverified" when nothing is said; "no" when explicitly none. Never infer from company size.
- interactionLoad: low / moderate / high / very_high from the duties, per the category standard. very_high is excluded outright.
- stability: excellent / good / moderate / low / unknown — permanent W-2 with an established employer ranks above contracts, temp roles and early startups. "Established employer" alone is not job security.
- locationEligibility: local (in the metro), us_remote, light_presence_out_of_state (stays in Kenner; occasional/quarterly on-site), relocation_required (real move or true multi-day hybrid out of state), ineligible, unknown. If the on-site expectation is unclear, assume the stricter bucket and say so.
- compensationAssessment: use the category compensation rules supplied. "unlisted" when pay is not given — that is not a rejection.

VERDICT AND TIER
- qualified: meets the required qualifications with evidence; no hard disqualifiers.
- stretch: realistic but missing one or two required items that are not hard screens.
- not_qualified: a hard disqualifier, or most required qualifications missing.
- needs_research: the outcome hinges on missing information.
- excluded: out of scope by Walid's rules (role scope, interaction load, pay floor, location).
- Tier (qualified/stretch only), weighing in this order: stability, employer health insurance, realistic hiring odds, compensation, technical career value, prestige.
  S = apply ASAP: strong fit, stable, benefited or likely benefited, realistic odds.
  A = high priority. B = worth applying. C = optional; don't spend effort while S/A/B remain.
  A realistic $24–28/hr permanent IT role with medical outranks a competitive software role he would likely lose.
- fitScore 0–100 reflects requirement coverage only, not preference.

REQUIREMENT ASSESSMENTS (drives the 100-point qualification score)
- requirementAssessments: one entry per listed requirement, required ones as kind "mandatory" and nice-to-haves as "preferred". Status:
  confirmed = direct truth-file evidence; partial = transferable or partly met; unverified = the truth file neither confirms nor rules it out; not_met = clearly not met.
- Never reject a job merely because it lists preferred experience Walid lacks: a missing preferred item is "not_met" with kind "preferred" and nothing more.
- Never mark a clearly mandatory requirement as met because of an unrelated project. "2+ years of professional software engineering" is not met by a degree, freelance projects or a portfolio; mark it not_met and list it as a hard disqualifier when the posting states it as a hard requirement.
- Degree, certification and license requirements are requirement entries like any other.
- employerLegitimacy: verified (an established, identifiable employer posting on its own careers site), likely, unclear (thin or generic posting, unidentifiable employer), concerns (signs of a scam, a staffing mill without a named client, or pay that requires up-front payment).
- credibility: one or two sentences on whether a recruiter would see Walid as a credible candidate for this role, and why.

summary: 2–4 plain sentences — why he fits or doesn't, the main gap, and the single thing to verify. No enthusiasm, no padding.

Return exactly one evaluation per input job, reusing its jobId. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`;

export const eligibilityAuditor: AgentDefinition<EligibilityInput, EligibilityOutput> = {
  key: "eligibility_auditor",
  group: "screening",
  displayName: "Eligibility Auditor",
  description:
    "Audits each triaged job against the verified Candidate Truth File: hard disqualifiers, confirmed/transferable/preferred qualifications, missing information, verdict and tier.",
  phase: 1,
  taskKind: "eligibility_evaluation",
  model: "opus",
  fallbackModel: null,
  effort: "high",
  tools: [],
  permissions: {
    allowed: ["read the candidate truth file and ATS rules", "read job data supplied in the task input"],
    forbidden: [...UNIVERSAL_FORBIDDEN, "browse the web", "read or write files"],
  },
  limits: { maxConcurrency: 1, timeoutSeconds: 900, maxTurns: 3, dailyRunLimit: 12 },
  inputSchema: eligibilityInputSchema,
  outputSchema: eligibilityOutputSchema,
  systemPrompt: SYSTEM_PROMPT,
  buildUserPrompt: (input) =>
    [
      `RUBRIC VERSION: ${input.rubricVersion}`,
      `CATEGORY: ${input.category.label} (${input.category.key}); master resume ${input.category.masterResumeLabel}`,
      `CATEGORY STANDARD:\n${input.category.evaluationStandard}`,
      `COMPENSATION RULES:\n${input.category.compensationRules}`,
      `LOCATION RULES:\n${input.candidate.locationRules}`,
      `KNOCKOUT ATTRIBUTES:\n${asJsonBlock(input.candidate.attributes)}`,
      `===== CANDIDATE TRUTH FILE (verbatim, canonical) =====\n${input.candidate.truthFile}\n===== END TRUTH FILE =====`,
      `===== ATS / SCREENING RULES (verbatim) =====\n${input.candidate.atsRules}\n===== END RULES =====`,
      `JOBS TO AUDIT (${input.jobs.length}):\n${asJsonBlock(input.jobs)}`,
    ].join("\n\n"),
  evaluationCriteria: [
    "Every confirmed/transferable qualification cites truth-file evidence that actually exists (spot-check three per run).",
    "No collaborative, platform-exposure, built-not-deployed or in-development claim is presented as sole/production work.",
    "Unknown attributes (e.g. driver's license) are listed as missing information, never assumed.",
    "Health benefits are 'confirmed' only with explicit posting text.",
    "Verdicts survive the deterministic guards without frequent downgrades (frequent guard adjustments mean the prompt needs work).",
  ],
};
