import { z } from "zod";
import { EMPLOYER_LEGITIMACY } from "./constants.js";

// Contracts for the Phase 2 production line. Agent outputs are enforced by the
// Claude CLI (--json-schema) and re-validated by the API. Every claim in a
// generated document carries the fact keys it rests on, so QA can check it
// against the verified fact store instead of trusting the wording.

const factKeys = z.array(z.string()).describe("Keys of the verified facts this text rests on; never empty for a claim about Walid");

export const citableFactSchema = z.object({
  key: z.string(),
  category: z.string(),
  subject: z.string().nullable(),
  statement: z.string(),
  periodText: z.string().nullable(),
});
export type CitableFact = z.infer<typeof citableFactSchema>;

export const jobBriefSchema = z.object({
  jobId: z.string().uuid(),
  title: z.string(),
  employer: z.string(),
  locationText: z.string().nullable(),
  workplaceType: z.string(),
  salaryText: z.string().nullable(),
  sourceUrl: z.string(),
  description: z.string(),
  required: z.array(z.string()),
  preferred: z.array(z.string()),
  responsibilities: z.array(z.string()),
});
export type JobBrief = z.infer<typeof jobBriefSchema>;

// ---------------------------------------------------------------------------
// Employer scouting (recruiters propose employers for the watchlist)
// ---------------------------------------------------------------------------

export const WATCHLIST_SECTORS = [
  "healthcare", "university", "msp", "software", "engineering", "logistics",
  "government_contractor", "government", "regional_employer", "remote_friendly", "other",
] as const;

export const scoutingInputSchema = z.object({
  categoryKey: z.string(),
  categoryLabel: z.string(),
  evaluationStandard: z.string(),
  searchRegions: z.array(z.string()),
  alreadyTracked: z.array(z.string()),
  maxSuggestions: z.number().int().min(1).max(15),
});
export type ScoutingInput = z.infer<typeof scoutingInputSchema>;

export const scoutingOutputSchema = z.object({
  suggestions: z.array(
    z.object({
      employerName: z.string(),
      website: z.string().nullable(),
      careersUrl: z.string().nullable(),
      sector: z.enum(WATCHLIST_SECTORS),
      region: z.string().nullable(),
      reason: z.string(),
    }),
  ),
});
export type ScoutingOutput = z.infer<typeof scoutingOutputSchema>;

/** What the worker adds after probing each suggestion's public job board. */
export const atsDetectionSchema = z.object({
  adapter: z.enum(["greenhouse", "lever", "ashby", "smartrecruiters", "workable", "jsonld"]).nullable(),
  boardToken: z.string().nullable(),
  verified: z.boolean(),
  postingCount: z.number().int().nullable(),
  note: z.string(),
});
export type AtsDetection = z.infer<typeof atsDetectionSchema>;

export const scoutingTaskOutputSchema = z.object({
  suggestions: z.array(scoutingOutputSchema.shape.suggestions.element.extend({ detection: atsDetectionSchema })),
});
export type ScoutingTaskOutput = z.infer<typeof scoutingTaskOutputSchema>;

// ---------------------------------------------------------------------------
// Employer research
// ---------------------------------------------------------------------------

export const fetchedPageSchema = z.object({ url: z.string(), title: z.string().nullable(), text: z.string() });

export const researchInputSchema = z.object({
  employer: z.string(),
  job: jobBriefSchema.pick({ title: true, locationText: true, description: true, sourceUrl: true }),
  otherOpenRoles: z.array(z.object({ title: z.string(), locationText: z.string().nullable() })),
  atsAdapter: z.string().nullable(),
  pages: z.array(fetchedPageSchema),
});
export type ResearchInput = z.infer<typeof researchInputSchema>;

export const researchOutputSchema = z.object({
  summary: z.string(),
  industry: z.string().nullable(),
  sizeEstimate: z.string().nullable(),
  legitimacy: z.enum(EMPLOYER_LEGITIMACY),
  legitimacySignals: z.array(z.string()),
  stabilitySignals: z.array(z.string()),
  benefitsNotes: z.string().nullable(),
  applicationProcessNotes: z.string().nullable(),
  talkingPoints: z.array(z.string()),
  redFlags: z.array(z.string()),
  sourcesUsed: z.array(z.object({ url: z.string(), title: z.string().nullable() })),
});
export type ResearchOutput = z.infer<typeof researchOutputSchema>;

/** The worker's task output: the brief plus which pages it actually fetched. */
export const researchTaskOutputSchema = z.object({
  research: researchOutputSchema,
  pagesFetched: z.array(z.object({ url: z.string(), ok: z.boolean(), note: z.string().nullable() })),
});
export type ResearchTaskOutput = z.infer<typeof researchTaskOutputSchema>;

/** Stored research task input: what to fetch. */
export const researchTaskInputSchema = z.object({
  applicationId: z.string().uuid(),
  urls: z.array(z.string()),
  agentInput: researchInputSchema.omit({ pages: true }),
});

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

const citedText = z.object({ text: z.string(), factKeys });

export const resumeContentSchema = z.object({
  strategy: z.string().describe("Which master resume and angle, and why, in one or two sentences"),
  summary: citedText.nullable(),
  skills: z.array(z.object({ label: z.string(), items: z.array(z.string()), factKeys })),
  experience: z.array(
    z.object({
      organization: z.string(),
      role: z.string(),
      location: z.string().nullable(),
      dates: z.string().nullable(),
      factKeys,
      bullets: z.array(citedText),
    }),
  ),
  projects: z.array(
    z.object({
      name: z.string(),
      descriptor: z.string().nullable(),
      factKeys,
      bullets: z.array(citedText),
    }),
  ),
  education: z.array(
    z.object({
      institution: z.string(),
      degree: z.string(),
      location: z.string().nullable(),
      dates: z.string().nullable(),
      details: z.array(z.string()),
      factKeys,
    }),
  ),
  omitted: z.array(z.string()).describe("Notable facts deliberately left out, with the reason"),
});
export type ResumeContent = z.infer<typeof resumeContentSchema>;

export const contactBlockSchema = z.object({
  name: z.string(),
  location: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  links: z.array(z.string()),
});
export type ContactBlock = z.infer<typeof contactBlockSchema>;

export const documentContextSchema = z.object({
  applicationId: z.string().uuid(),
  job: jobBriefSchema,
  evaluation: z.object({
    confirmed: z.array(z.string()),
    transferable: z.array(z.string()),
    gaps: z.array(z.string()),
    summary: z.string(),
  }),
  research: z.object({ summary: z.string(), talkingPoints: z.array(z.string()) }).nullable(),
  contact: contactBlockSchema,
  facts: z.array(citableFactSchema),
  prohibitedClaims: z.array(z.string()),
  masterResume: z.string().nullable(),
  atsRules: z.string(),
  revisionFeedback: z.array(z.string()),
});
export type DocumentContext = z.infer<typeof documentContextSchema>;

export const resumeInputSchema = documentContextSchema;
export type ResumeInput = z.infer<typeof resumeInputSchema>;
export const resumeOutputSchema = resumeContentSchema;

export const renderedDocumentSchema = z.object({
  html: z.string(),
  pdfBase64: z.string(),
  extractedText: z.string(),
  pageCount: z.number().int().nonnegative(),
});
export type RenderedDocument = z.infer<typeof renderedDocumentSchema>;

export const resumeTaskOutputSchema = z.object({ content: resumeContentSchema, rendered: renderedDocumentSchema });
export type ResumeTaskOutput = z.infer<typeof resumeTaskOutputSchema>;

export const coverLetterInputSchema = documentContextSchema.extend({
  mode: z.enum(["always", "when_useful"]),
  resume: resumeContentSchema,
});
export type CoverLetterInput = z.infer<typeof coverLetterInputSchema>;

export const coverLetterContentSchema = z.object({
  needed: z.boolean(),
  reason: z.string(),
  letter: z
    .object({
      greeting: z.string(),
      paragraphs: z.array(citedText),
      closing: z.string(),
    })
    .nullable(),
});
export type CoverLetterContent = z.infer<typeof coverLetterContentSchema>;
export const coverLetterOutputSchema = coverLetterContentSchema;

export const coverLetterTaskOutputSchema = z.object({ content: coverLetterContentSchema, rendered: renderedDocumentSchema.nullable() });
export type CoverLetterTaskOutput = z.infer<typeof coverLetterTaskOutputSchema>;

// ---------------------------------------------------------------------------
// Document QA
// ---------------------------------------------------------------------------

export const QA_SEVERITIES = ["blocker", "major", "minor"] as const;
export const qaFindingSchema = z.object({
  check: z.string(),
  severity: z.enum(QA_SEVERITIES),
  document: z.enum(["resume", "cover_letter", "package"]),
  location: z.string().nullable(),
  issue: z.string(),
  fix: z.string().nullable(),
});
export type QaFinding = z.infer<typeof qaFindingSchema>;

export const qaInputSchema = z.object({
  applicationId: z.string().uuid(),
  job: jobBriefSchema.pick({ jobId: true, title: true, employer: true, required: true, preferred: true }),
  contact: contactBlockSchema,
  resume: z.object({ documentId: z.string().uuid(), content: resumeContentSchema, extractedText: z.string(), pageCount: z.number().int() }),
  coverLetter: z.object({ documentId: z.string().uuid(), content: coverLetterContentSchema, extractedText: z.string() }).nullable(),
  citedFacts: z.array(citableFactSchema),
  prohibitedClaims: z.array(z.string()),
  deterministicFindings: z.array(qaFindingSchema),
});
export type QaInput = z.infer<typeof qaInputSchema>;

export const qaOutputSchema = z.object({
  verdict: z.enum(["pass", "fail"]),
  findings: z.array(qaFindingSchema),
  summary: z.string(),
});
export type QaOutput = z.infer<typeof qaOutputSchema>;

export const qaTaskOutputSchema = z.object({
  deterministicFindings: z.array(qaFindingSchema),
  review: qaOutputSchema.nullable(),
  reviewerModel: z.string().nullable(),
});
export type QaTaskOutput = z.infer<typeof qaTaskOutputSchema>;

// ---------------------------------------------------------------------------
// Application preparation (form inspection + answer plan)
// ---------------------------------------------------------------------------

export const FIELD_STATUSES = ["ready", "drafted", "needs_human", "sensitive", "unsupported"] as const;
export const formFieldSchema = z.object({
  id: z.string(),
  label: z.string(),
  type: z.enum(["text", "textarea", "email", "tel", "url", "select", "multi_select", "checkbox", "file", "date", "unknown"]),
  required: z.boolean(),
  options: z.array(z.string()),
  answerSource: z.enum(["fact", "standing_answer", "document", "drafted", "human"]),
  value: z.string().nullable(),
  factKeys: z.array(z.string()),
  status: z.enum(FIELD_STATUSES),
  note: z.string().nullable(),
});
export type FormField = z.infer<typeof formFieldSchema>;

export const formPlanSchema = z.object({
  adapter: z.enum(["greenhouse", "lever", "ashby", "smartrecruiters", "workable", "jsonld", "mock_ats", "unknown"]),
  applicationUrl: z.string(),
  inspected: z.boolean(),
  inspectionNote: z.string(),
  fields: z.array(formFieldSchema),
  blockers: z.array(z.object({ kind: z.string(), detail: z.string() })),
});
export type FormPlan = z.infer<typeof formPlanSchema>;

/** The operator agent drafts answers to open questions from verified facts only. */
export const answerDraftInputSchema = z.object({
  job: jobBriefSchema.pick({ title: true, employer: true, description: true }),
  research: z.object({ summary: z.string(), talkingPoints: z.array(z.string()) }).nullable(),
  facts: z.array(citableFactSchema),
  prohibitedClaims: z.array(z.string()),
  questions: z.array(z.object({ id: z.string(), label: z.string(), type: z.string(), options: z.array(z.string()), required: z.boolean() })),
});
export type AnswerDraftInput = z.infer<typeof answerDraftInputSchema>;

export const answerDraftOutputSchema = z.object({
  answers: z.array(
    z.object({
      id: z.string(),
      // human: the question asks for something the facts do not settle, or for
      // a sensitive commitment (salary, start date, relocation, clearance,
      // legal attestation, demographics). Never guessed.
      disposition: z.enum(["answered", "human"]),
      value: z.string().nullable(),
      factKeys,
      reason: z.string(),
    }),
  ),
});
export type AnswerDraftOutput = z.infer<typeof answerDraftOutputSchema>;

export const preparationTaskInputSchema = z.object({ applicationId: z.string().uuid() });
export const preparationTaskOutputSchema = z.object({ plan: formPlanSchema, drafted: z.number().int().nonnegative() });
export type PreparationTaskOutput = z.infer<typeof preparationTaskOutputSchema>;

// ---------------------------------------------------------------------------
// Browser preparation (Lane B; deterministic, stops before Submit)
// ---------------------------------------------------------------------------

export const BROWSER_BLOCKERS = ["captcha", "mfa", "sign_in_required", "account_creation", "browser_permission", "unsupported_form", "page_error"] as const;
export const browserResultSchema = z.object({
  outcome: z.enum(["prepared", "blocked"]),
  finalUrl: z.string(),
  filled: z.array(z.object({ fieldId: z.string(), label: z.string() })),
  skipped: z.array(z.object({ fieldId: z.string(), label: z.string(), reason: z.string() })),
  uploaded: z.array(z.object({ fieldId: z.string(), file: z.string() })),
  blocker: z.object({ kind: z.enum(BROWSER_BLOCKERS), detail: z.string() }).nullable(),
  lastCompletedStep: z.string(),
  submitButtonFound: z.boolean(),
  screenshotPngBase64: z.string().nullable(),
});
export type BrowserResult = z.infer<typeof browserResultSchema>;

// ---------------------------------------------------------------------------
// Communications
// ---------------------------------------------------------------------------

export const COMMUNICATION_CLASSES = [
  "interview_invitation", "positive_response", "rejection", "information_request", "application_confirmation",
  "job_alert", "recruiter_outreach", "unrelated",
] as const;

export const classificationInputSchema = z.object({
  communicationId: z.string().uuid(),
  message: z.object({ from: z.string().nullable(), subject: z.string().nullable(), receivedAt: z.string(), body: z.string() }),
  applications: z.array(z.object({ applicationId: z.string().uuid(), employer: z.string(), title: z.string(), status: z.string() })),
});
export type ClassificationInput = z.infer<typeof classificationInputSchema>;

export const classificationOutputSchema = z.object({
  classification: z.enum(COMMUNICATION_CLASSES),
  confidence: z.number().min(0).max(1),
  applicationId: z.string().nullable(),
  matchReason: z.string(),
  extracted: z.object({
    proposedTimes: z.array(z.string()),
    requestedItems: z.array(z.string()),
    contactName: z.string().nullable(),
    deadline: z.string().nullable(),
  }),
  followUpDraft: z.object({ subject: z.string(), body: z.string() }).nullable(),
});
export type ClassificationOutput = z.infer<typeof classificationOutputSchema>;

// ---------------------------------------------------------------------------
// Worker-side task inputs (hydrated by the API at claim time)
// ---------------------------------------------------------------------------

export const qaFactSchema = z.object({
  key: z.string(),
  statement: z.string(),
  status: z.enum(["confirmed", "inferred", "unverified"]),
  resumeSafe: z.boolean(),
  prohibited: z.boolean(),
  periodText: z.string().nullable(),
});

/** document_qa: the worker runs the deterministic checks, then the review if they pass. */
export const qaTaskInputSchema = qaInputSchema.omit({ deterministicFindings: true, citedFacts: true }).extend({
  facts: z.array(qaFactSchema),
  otherEmployers: z.array(z.string()),
});
export type QaTaskInput = z.infer<typeof qaTaskInputSchema>;

export const postingRefSchema = z.object({
  adapter: z.string(),
  boardToken: z.string(),
  sourceJobId: z.string(),
  sourceUrl: z.string(),
});

/** application_preparation: everything needed to inspect the form and map answers. */
export const preparationTaskHydratedSchema = z.object({
  applicationId: z.string().uuid(),
  applicationUrl: z.string(),
  posting: postingRefSchema.nullable(),
  /** Confirmed, non-prohibited facts usable on a form (includes address and standing answers). */
  answerFacts: z.array(citableFactSchema),
  documents: z.array(z.object({ documentId: z.string().uuid(), kind: z.enum(["tailored_resume", "cover_letter"]), fileName: z.string() })),
  draftInput: answerDraftInputSchema.omit({ questions: true }),
});
export type PreparationTaskHydrated = z.infer<typeof preparationTaskHydratedSchema>;

/** browser_preparation: the approved plan and the documents to attach. */
export const browserTaskInputSchema = z.object({
  applicationId: z.string().uuid(),
  applicationUrl: z.string(),
  plan: formPlanSchema,
  documents: z.array(z.object({ documentId: z.string().uuid(), kind: z.enum(["tailored_resume", "cover_letter"]), fileName: z.string() })),
});
export type BrowserTaskInput = z.infer<typeof browserTaskInputSchema>;

// Questions only Walid may answer. Shared by the worker (mapping) and the API
// (which re-checks every stored form plan), so a missed pattern in one place
// or a buggy worker cannot auto-answer them.
export const SENSITIVE_QUESTION_PATTERNS: [RegExp, string][] = [
  [/salary|compensation|pay (rate|range|expectation)|desired (pay|rate|wage)|hourly rate|wage|expected pay|earn/i, "pay expectations"],
  [/start date|available to start|availability|notice period|when can you (start|begin)|how soon|begin work|earliest/i, "start date or availability"],
  [/relocat|move to|willing to commute/i, "relocation"],
  [/travel/i, "travel"],
  [/clearance/i, "security clearance"],
  [/convicted|criminal|felony|misdemeanou?r|background check|drug (test|screen)/i, "criminal history or screening"],
  [/gender|race|ethnic|hispanic|latino|veteran|disabilit|pronoun|sexual orientation|transgender|age range|date of birth|birth ?date/i, "voluntary self-identification"],
  [/certify|attest|acknowledge|consent|privacy (policy|notice)|i agree|terms|signature|sign here/i, "a legal attestation"],
  [/non-?compete|non-?solicit/i, "contractual restrictions"],
  [/references?\b|referred by|referral/i, "references or referrals"],
];

export function sensitiveTopic(label: string): string | null {
  for (const [pattern, topic] of SENSITIVE_QUESTION_PATTERNS) if (pattern.test(label)) return topic;
  return null;
}

// ---------------------------------------------------------------------------
// Phase 3: live submission, email sync, interview prep, follow-ups, weekly review
// ---------------------------------------------------------------------------

/** Submitting: the worker re-fills, clicks Submit once, and reads what came back. */
export const submissionTaskInputSchema = browserTaskInputSchema.extend({
  policyReason: z.string(),
});
export type SubmissionTaskInput = z.infer<typeof submissionTaskInputSchema>;

export const submissionResultSchema = z.object({
  // blocked_before_submit: nothing was sent. clicked_*: Submit was clicked.
  outcome: z.enum(["blocked_before_submit", "clicked_confirmed", "clicked_unverified", "clicked_rejected"]),
  finalUrl: z.string(),
  confirmationText: z.string().nullable(),
  referenceCode: z.string().nullable(),
  validationErrors: z.array(z.string()),
  blocker: z.object({ kind: z.enum(BROWSER_BLOCKERS), detail: z.string() }).nullable(),
  filled: z.number().int(),
  uploaded: z.number().int(),
  screenshotPngBase64: z.string().nullable(),
});
export type SubmissionResult = z.infer<typeof submissionResultSchema>;

export const emailMessageSchema = z.object({
  externalId: z.string(),
  threadId: z.string().nullable(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  subject: z.string().nullable(),
  body: z.string(),
  receivedAt: z.string(),
});
export type EmailMessage = z.infer<typeof emailMessageSchema>;

export const emailSyncTaskInputSchema = z.object({
  query: z.string(),
  maxMessages: z.number().int().min(1).max(100),
});
export const emailSyncOutputSchema = z.object({
  connected: z.boolean(),
  note: z.string(),
  messages: z.array(emailMessageSchema),
});
export type EmailSyncOutput = z.infer<typeof emailSyncOutputSchema>;

export const interviewPrepInputSchema = z.object({
  applicationId: z.string().uuid(),
  job: jobBriefSchema,
  research: z.object({ summary: z.string(), talkingPoints: z.array(z.string()) }).nullable(),
  invitation: z.object({ subject: z.string().nullable(), proposedTimes: z.array(z.string()), requestedItems: z.array(z.string()), contactName: z.string().nullable() }),
  facts: z.array(citableFactSchema),
  prohibitedClaims: z.array(z.string()),
});
export type InterviewPrepInput = z.infer<typeof interviewPrepInputSchema>;
export const interviewPrepOutputSchema = z.object({
  companyOverview: z.string(),
  roleRequirements: z.array(z.string()),
  relevantExperience: z.array(z.object({ point: z.string(), factKeys })),
  likelyTopics: z.array(z.object({ topic: z.string(), why: z.string() })),
  projectExamples: z.array(z.object({ project: z.string(), story: z.string(), factKeys })),
  questionsToAsk: z.array(z.string()),
  logistics: z.array(z.string()),
});
export type InterviewPrepOutput = z.infer<typeof interviewPrepOutputSchema>;

export const FOLLOW_UP_CATEGORIES = ["status_inquiry", "recruiter_reply", "interview_availability", "information_response", "thank_you", "agreed_date_follow_up"] as const;
export const followUpInputSchema = z.object({
  followUpId: z.string().uuid(),
  category: z.enum(FOLLOW_UP_CATEGORIES),
  job: jobBriefSchema.pick({ title: true, employer: true }),
  submittedAt: z.string().nullable(),
  history: z.array(z.object({ direction: z.string(), at: z.string(), subject: z.string().nullable(), excerpt: z.string() })),
  facts: z.array(citableFactSchema),
});
export type FollowUpInput = z.infer<typeof followUpInputSchema>;
export const followUpOutputSchema = z.object({
  subject: z.string(),
  body: z.string(),
  factKeys,
  /** Anything Walid must fill in or decide is a [placeholder]; such a draft is never low-risk. */
  hasPlaceholders: z.boolean(),
});
export type FollowUpOutput = z.infer<typeof followUpOutputSchema>;

export const weeklyReviewInputSchema = z.object({
  weekStart: z.string(),
  metrics: z.record(z.string(), z.number()),
  breakdowns: z.record(z.string(), z.array(z.object({ key: z.string(), counts: z.record(z.string(), z.number()) }))),
  minSampleForRates: z.number().int(),
  failures: z.array(z.object({ kind: z.string(), count: z.number().int(), example: z.string() })),
});
export type WeeklyReviewInput = z.infer<typeof weeklyReviewInputSchema>;
export const weeklyReviewOutputSchema = z.object({
  headline: z.string(),
  summaryMarkdown: z.string(),
  recommendations: z.array(z.object({
    area: z.string(),
    recommendation: z.string(),
    evidence: z.string(),
    // Anything touching pay floors, categories, candidate facts or permissions needs Walid.
    requiresApproval: z.boolean(),
  })),
});
export type WeeklyReviewOutput = z.infer<typeof weeklyReviewOutputSchema>;
