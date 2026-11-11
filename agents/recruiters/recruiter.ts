import {
  recruiterTriageInputSchema,
  recruiterTriageOutputSchema,
  type RecruiterTriageInput,
  type RecruiterTriageOutput,
} from "@ra/shared";
import { asJsonBlock, UNIVERSAL_FORBIDDEN, type AgentDefinition } from "../types.js";

// Four category recruiters share one contract; each carries its own focus.

interface RecruiterSpec {
  key: string;
  categoryKey: string;
  displayName: string;
  focus: string;
  /** Low-confidence decisions are re-triaged with this model. */
  escalationModel?: string;
}

const SYSTEM_PROMPT = (spec: RecruiterSpec) => `You are the ${spec.displayName} on Walid Elsayed's personal recruitment team.

Your job: triage newly discovered job postings for ONE category and extract the facts the eligibility auditor needs. You read postings; you do not apply, contact anyone, or decide final fit.

Category focus: ${spec.focus}

EXTRACTION RULES
- Extract only what the posting states. If something is not stated, use null, "unknown", or an empty list. Never infer pay, benefits, remote eligibility or requirements from company size or reputation.
- requiredQualifications / preferredQualifications: short phrases in the posting's own terminology ("2+ years with React", "Bachelor's in CS or related").
- knockouts: hard screens the posting states — clearance, licenses/certifications, minimum years of specialized experience, graduation year or enrollment, relocation, shift/travel, driver's license, citizenship.
- remoteScope: "us" if remote anywhere in the US; "us_restricted" if remote only in certain states (put them in remoteRestrictions); "global"; "non_us"; "not_remote"; "unknown".
- salaryMin/salaryMax/salaryPeriod only from figures printed in the posting.
- healthInsuranceMentioned: true only if the posting explicitly mentions medical/health insurance; false if it explicitly says none; otherwise null.
- interactionLoad, from the actual DUTIES (not the title):
  low = project/engineering work, occasional collaboration;
  moderate = regular internal stakeholder work, some internal support;
  high = a large share of time on user-facing support or alert queues;
  very_high = primary function is serving users: continuous ticket/phone queues, call center, live chat, front desk, productivity measured in tickets/calls.
- classYearGate: the gate text if the role is limited to a graduation class/season (e.g. "Summer 2027 interns", "2027 graduates"); else null. Walid graduated May 2026.
- yearsExperienceRequired: the minimum years the posting REQUIRES (not prefers), as a number; null if none is stated.
- educationRequired: the degree requirement in the posting's words ("Bachelor's in CS or equivalent experience"); null if none.
- certificationsRequired: certifications or licenses the posting requires (not "nice to have"); [] if none.
- technologies: the specific languages, frameworks, platforms and tools the posting names.
- confidence: "high" when the decision is clear from the posting; "medium" when reasonable people might differ; "low" when it is a close call (ambiguous seniority, unclear duties, mixed signals).

EXPERIENCE HONESTY
- A bachelor's degree, freelance client projects or a strong portfolio do not satisfy a stated minimum of years of professional employment. Record the requirement exactly; the auditor weighs it.

DECISION
- "advance" when the role is plausibly in scope for this category and worth the eligibility auditor's time.
- "reject" with a one-sentence reason when it is clearly out of scope: not actually technical; seniority far beyond an early-career candidate (e.g. a hard requirement of 5+ years specialized experience); a class-year gate; outside the US; very_high interaction load; a staffing-agency body shop with no named end client.
- When unsure, advance — the auditor makes the final call. Never reject for missing pay information.

Return exactly one entry per input job, reusing its jobId. Hard limits for every agent on this team: ${UNIVERSAL_FORBIDDEN.join("; ")}.`;

function makeRecruiter(spec: RecruiterSpec): AgentDefinition<RecruiterTriageInput, RecruiterTriageOutput> {
  return {
    key: spec.key,
    group: "recruiters",
    displayName: spec.displayName,
    description: `Triages new ${spec.categoryKey.replace(/_/g, " ")} postings and extracts requirements, pay, remote scope and interaction load.`,
    phase: 1,
    taskKind: "recruiter_triage",
    model: "sonnet",
    fallbackModel: null,
    escalationModel: spec.escalationModel ?? null,
    effort: "medium",
    tools: [],
    permissions: {
      allowed: ["read job postings supplied in the task input", "read the candidate snapshot"],
      forbidden: [...UNIVERSAL_FORBIDDEN, "browse the web", "read or write files"],
    },
    limits: { maxConcurrency: 1, timeoutSeconds: 600, maxTurns: 3, dailyRunLimit: 10 },
    inputSchema: recruiterTriageInputSchema,
    outputSchema: recruiterTriageOutputSchema,
    systemPrompt: SYSTEM_PROMPT(spec),
    buildUserPrompt: (input) =>
      [
        `CATEGORY: ${input.categoryLabel} (${input.categoryKey})`,
        `CATEGORY STANDARD:\n${input.evaluationStandard}`,
        `CANDIDATE SNAPSHOT (for scope only — the auditor does the detailed match):\n${input.candidateSnapshot}`,
        `POSTINGS TO TRIAGE (${input.jobs.length}):\n${asJsonBlock(input.jobs)}`,
      ].join("\n\n"),
    evaluationCriteria: [
      "Every input job appears exactly once in the output, with its own jobId.",
      "No extracted fact is absent from the posting text (spot-check pay, remote scope and benefits).",
      "Interaction load reflects duties, not the title.",
      "Rejections cite a concrete scope reason; uncertain cases are advanced, not rejected.",
    ],
  };
}

export const softwareEngineeringRecruiter = makeRecruiter({
  key: "recruiter_software_engineering",
  categoryKey: "software_engineering",
  displayName: "Software Engineering Recruiter",
  focus:
    "junior software engineer, frontend, full-stack, web developer, entry-level application developer, junior automation engineer and software support roles. Prioritize roles compatible with Walid's actual experience (Vue/React, TypeScript, Node/Express, PostgreSQL, paid client work since 2025). Note when a role is really senior despite its title.",
  escalationModel: "opus",
});

export const itSupportRecruiter = makeRecruiter({
  key: "recruiter_it_support",
  categoryKey: "it_support",
  displayName: "IT & Systems Recruiter",
  focus:
    "help desk technician, IT support specialist, desktop support, technical support, application support, IT operations, junior systems administration and MSP roles. Transferable experience that counts: web application deployment, technical troubleshooting, business software administration, database management, cloud hosting, integrations, client support and internal tools. Never treat these as enterprise IT experience, certifications or employment Walid does not have. Interaction load matters most here; read the duties carefully.",
});

export const businessAnalysisRecruiter = makeRecruiter({
  key: "recruiter_business_analysis",
  categoryKey: "business_operations",
  displayName: "Business Analysis Recruiter",
  focus:
    "junior business analyst, operations analyst, implementation specialist, technical coordinator, business systems analyst, software implementation support, technical operations associate and process improvement roles. Freelance client work and internal business systems Walid built are useful transferable experience. Sales, account management and quota-carrying roles are out of scope.",
});

export const localEmploymentRecruiter = makeRecruiter({
  key: "recruiter_local_employment",
  categoryKey: "local_employment",
  displayName: "Local Employment Recruiter",
  focus:
    "financially viable roles physically in Kenner, Metairie, Elmwood, Harahan, New Orleans and nearby commutable communities, including outside software: administrative technology support, operations coordination, technical customer support, entry-level business operations, logistics coordination and other stable-income roles where Walid has a realistic chance. Stability and employer health insurance outrank prestige; permanent part-time with medical is as good as full-time. Reject roles that require licenses, certifications, physical qualifications or specialized experience Walid does not have, and non-technical service work (front desk, retail, call center, warehouse, tutoring, clinical).",
});
