// Response shapes of the dashboard API. Dates are ISO strings.

export interface WorkerStatusDto {
  id: string;
  name: string;
  online: boolean;
  hostname: string | null;
  version: string | null;
  claudeCliVersion: string | null;
  claudeAuthMethod: string | null;
  activeTaskCount: number;
  maxConcurrency: number;
  lastHeartbeatAt: string | null;
  startedAt: string | null;
  /** Reported by the worker each heartbeat (Phase 3); null before the first. */
  health: {
    chrome: boolean;
    poppler: boolean;
    gmailConnected: boolean;
    claudeReady: boolean;
    browserBusy: boolean;
    currentTasks: string[];
    lastError: string | null;
    sleepDetectedAt: string | null;
  } | null;
  lastSleepDetectedAt: string | null;
}

export interface WorkflowRunDto {
  id: string;
  trigger: string;
  status: string;
  stage: string;
  scheduledFor: string | null;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
  notes: string[];
  taskCounts: Record<string, number>;
}

export interface JobListItemDto {
  id: string;
  title: string;
  employer: string;
  categoryKey: string | null;
  locationText: string | null;
  workplaceType: string;
  remoteScope: string;
  employmentType: string;
  salaryLabel: string | null;
  postedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  isActive: boolean;
  pipelineStatus: string;
  prescreenScore: number;
  prescreenReasons: string[];
  sourceUrl: string | null;
  adapter: string | null;
  verdict: string | null;
  tier: string | null;
  fitScore: number | null;
  qualificationScore: number | null;
  routing: string | null;
  applicationStatus: string | null;
  experienceYearsRequired: number | null;
  educationRequired: string | null;
  certificationsRequired: string[];
  technologies: string[];
  isTest: boolean;
}

export interface ScoreComponentDto {
  key: string;
  label: string;
  points: number;
  max: number;
  reasons: string[];
}

export interface EvaluationDto {
  verdict: string;
  modelVerdict: string;
  tier: string | null;
  fitScore: number;
  interactionLoad: string;
  healthBenefits: string;
  stability: string;
  locationEligibility: string;
  compensationAssessment: string;
  guardAdjustments: string[];
  summary: string;
  rubricVersion: string;
  recommendedMasterResume: string | null;
  createdAt: string;
  findings: { kind: string; requirement: string; evidence: string | null }[];
  qualificationScore: number | null;
  routing: string | null;
  scoreBreakdown: { components: ScoreComponentDto[]; flags: string[] } | null;
  requirementAssessments: { requirement: string; kind: "mandatory" | "preferred"; status: string; evidence: string }[];
  employerLegitimacy: string | null;
  credibility: string | null;
}

export interface ShortlistItemDto extends JobListItemDto {
  evaluation: Omit<EvaluationDto, "findings"> & { missingInfoCount: number; gapCount: number; confirmedCount: number };
  applicationStatus: string | null;
}

export interface JobDetailDto extends JobListItemDto {
  department: string | null;
  description: string | null;
  remoteRestrictions: string | null;
  postings: { source: string; adapter: string; url: string; applyUrl: string | null; firstSeenAt: string; lastSeenAt: string; isActive: boolean }[];
  requirements: Record<"required" | "preferred" | "knockout" | "responsibility" | "benefit", string[]>;
  triage: { decision: string; reason: string; interactionLoad: string | null; agent: string; createdAt: string } | null;
  evaluation: EvaluationDto | null;
  application: ApplicationDto | null;
}

export interface ApplicationDto {
  id: string;
  jobId: string;
  jobTitle: string;
  employer: string;
  status: string;
  submittedAt: string | null;
  submittedVia: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  tier: string | null;
  routing: string | null;
  qualificationScore: number | null;
  lane: string | null;
  blockedReason: string | null;
  lastCompletedStep: string | null;
  lastError: string | null;
  statusChangedAt: string;
  documentRevisions: number;
  applicationUrl: string | null;
  isTest: boolean;
  /** What the pipeline does next, in plain words. */
  nextStep: string;
}

export interface HumanActionDto {
  id: string;
  kind: string;
  title: string;
  detail: string;
  priority: string;
  status: string;
  jobId: string | null;
  taskId: string | null;
  createdAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
  applicationId: string | null;
  applicationUrl: string | null;
  jobTitle: string | null;
  employer: string | null;
  lastCompletedStep: string | null;
  requiredAction: string | null;
  resumeInstructions: string | null;
  resumeToStatus: string | null;
  documents: { id: string; kind: string; version: number }[];
  deadlineAt: string | null;
  deferredUntil: string | null;
  /** Command-center group: Submission approval, Authentication, CAPTCHA, ... */
  group: string;
}

export interface ExecutionDto {
  id: string;
  taskId: string;
  taskKind: string;
  workflowRunId: string;
  attempt: number;
  executor: string;
  agentKey: string | null;
  agentName: string | null;
  modelRequested: string | null;
  modelsUsed: string[];
  authSource: string | null;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  numTurns: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  notionalCostUsd: number | null;
  errorMessage: string | null;
  resultExcerpt: string | null;
}

export interface TaskDto {
  id: string;
  kind: string;
  agentKey: string | null;
  status: string;
  priority: number;
  attempts: number;
  maxAttempts: number;
  notBefore: string;
  lastError: string | null;
  lastErrorKind: string | null;
  createdAt: string;
  finishedAt: string | null;
  dependsOn: string[];
  outputSummary: unknown;
}

export interface AgentDto {
  key: string;
  group: string;
  displayName: string;
  description: string;
  phase: number;
  taskKind: string | null;
  model: string;
  fallbackModel: string | null;
  effort: string | null;
  enabled: boolean;
  maxConcurrency: number;
  timeoutSeconds: number;
  maxTurns: number;
  dailyRunLimit: number;
  tools: string[];
  permissions: { allowed: string[]; forbidden: string[] };
  evaluationCriteria: string[];
  runsToday: number;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  updatedAt: string;
  escalationModel: string | null;
  currentTask: { taskId: string; kind: string; model: string | null; startedAt: string | null; applicationId: string | null } | null;
  lastError: { message: string; at: string } | null;
  avgDurationMs7d: number | null;
  /** Real failures: model, validation or task errors. Interruptions are counted apart. */
  failures7d: number;
  /** Runs cut off by sleep, restart or a lost lease. */
  interruptions7d: number;
}

export interface ScheduleDto {
  id: string;
  key: string;
  label: string;
  cronExpression: string;
  timezone: string;
  enabled: boolean;
  lastFiredFor: string | null;
  nextRunAt: string | null;
}

export interface SettingDto {
  key: string;
  value: number;
  description: string;
  min: number;
  max: number;
}

export interface SourceDto {
  id: string;
  adapter: string;
  boardToken: string;
  displayName: string;
  enabled: boolean;
  origin: string;
  lastFetchedAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  lastPostingCount: number | null;
  lastRelevantCount: number | null;
  consecutiveFailures: number;
  activeJobs: number;
  fetchCount: number;
  successCount: number;
  lastSuccessAt: string | null;
  /** Share of fetches that succeeded, 0 to 1; null before the first fetch. */
  reliability: number | null;
}

export interface DailyReportDto {
  id: string;
  reportDate: string;
  workflowRunId: string;
  headline: string;
  contentMd: string;
  metrics: Record<string, number>;
  modelUsed: string | null;
  createdAt: string;
}

export interface UsageBlockDto {
  scope: string;
  blockedUntil: string;
  message: string;
}

export interface OverviewDto {
  generatedAt: string;
  timezone: string;
  worker: WorkerStatusDto | null;
  lastRun: WorkflowRunDto | null;
  nextScheduledRun: string | null;
  counts: {
    jobsActive: number;
    newJobs7d: number;
    awaitingTriage: number;
    awaitingEvaluation: number;
    shortlisted: number;
    shortlistedTop: number;
    applicationsReady: number;
    applicationsSubmitted: number;
    openHumanActions: number;
    highPriorityActions: number;
  };
  funnel7d: { inScope: number; triaged: number; advanced: number; evaluated: number; shortlisted: number };
  latestReport: DailyReportDto | null;
  topShortlist: ShortlistItemDto[];
  usageBlocks: UsageBlockDto[];
  recentFailures: { taskId: string; kind: string; error: string | null; at: string }[];
  pipeline: PipelineOverviewDto;
}

export interface CandidateDto {
  profile: {
    fullName: string;
    email: string | null;
    phone: string | null;
    city: string | null;
    region: string | null;
    portfolioUrl: string | null;
    githubUrl: string | null;
    linkedinUrl: string | null;
    updatedAt: string;
  } | null;
  sourceDocuments: { id: string; label: string; kind: string; sha256: string; sourcePath: string | null; chars: number; importedAt: string }[];
  education: { institution: string; degree: string; fieldOfStudy: string | null; startDate: string | null; endDate: string | null; gpa: number | null }[];
  employment: { organization: string; title: string; employmentType: string; periodText: string | null; evidenceLabels: string[]; verificationNote: string | null }[];
  projects: {
    slug: string;
    name: string;
    section: string;
    ownership: string | null;
    status: string | null;
    resumePriority: string | null;
    evidenceLabels: string[];
    safeClaims: string[];
    prohibitedClaims: string[];
    stack: { name: string; layer: string | null }[];
  }[];
  skills: { name: string; group: string | null; supportLevel: string }[];
  attributes: { key: string; value: string | null; status: string; note: string | null; updatedAt: string }[];
  locations: { id: string; kind: string; place: string }[];
  categories: CategoryDto[];
  exclusions: { id: string; pattern: string; kind: string; reason: string }[];
}

export interface CategoryDto {
  key: string;
  label: string;
  description: string;
  evaluationStandard: string;
  masterResumeLabel: string;
  enabled: boolean;
  minHourlyRate: number | null;
  minHourlyRateWithMedical: number | null;
  minAnnualSalaryFullTime: number | null;
  partTimeMinHourlyWithMedical: number | null;
  lightPresenceRelocationFloor: number | null;
  fullRelocationFloor: number | null;
  localOnly: boolean;
  titleIncludePatterns: string[];
  titleExcludePatterns: string[];
  preferredAnnualTarget: number | null;
  flexibleAnnualMinimum: number | null;
  flexibleMinimumRequiresBenefits: boolean;
  searchRegions: string[];
  allowUsRemote: boolean;
}

export interface ReasonCountDto {
  key: string;
  label: string;
  n: number;
}

/** The real jobs first seen in the window, followed through every stage. */
export interface FunnelAnalyticsDto {
  /** null = all time */
  days: number | null;
  listings: { postingsSeen: number; uniqueJobs: number; newJobs: number; previouslyKnown: number | null };
  stages: {
    discovered: number; inScope: number; triaged: number; advanced: number; audited: number; shortlisted: number;
    applications: number; prepared: number; approved: number; attempted: number; submitted: number; confirmed: number;
    responded: number; interviews: number;
  };
  pending: { awaitingTriage: number; awaitingAudit: number };
  rejections: { prescreen: ReasonCountDto[]; triage: ReasonCountDto[]; audit: ReasonCountDto[] };
  /** Open decisions right now, not limited to the window. */
  awaitingYou: { total: number; byGroup: { group: string; n: number }[] };
}

export interface MetricsDto {
  days: number | null;
  snapshots: { date: string; metrics: Record<string, number> }[];
  funnel: FunnelAnalyticsDto;
  byCategory: { category: string; inScope: number; evaluated: number; shortlisted: number }[];
  bySource: { source: string; inScope: number; shortlisted: number }[];
  agentUsage: { agentKey: string; agentName: string; runs: number; succeeded: number; failed: number; avgDurationMs: number | null; inputTokens: number; outputTokens: number }[];
  guardAdjustments: { adjustment: string; count: number }[];
}

export interface SystemDto {
  serverTime: string;
  timezone: string;
  version: string;
  database: { ok: boolean; migrations: string[] };
  workers: WorkerStatusDto[];
  queue: Record<string, number>;
  usageBlocks: UsageBlockDto[];
  schedules: ScheduleDto[];
  candidateImported: boolean;
  recentAudit: { at: string; actorType: string; action: string; entityType: string | null; entityId: string | null }[];
}

// ---------------------------------------------------------------------------
// Phase 2: production line
// ---------------------------------------------------------------------------

export interface PipelineColumnDto {
  key: string;
  label: string;
  applications: ApplicationDto[];
}

export interface PipelineDto {
  columns: PipelineColumnDto[];
}

export interface DocumentDto {
  id: string;
  kind: string;
  version: number;
  qaStatus: string;
  producingAgent: string | null;
  modelUsed: string | null;
  profileVersion: number | null;
  pageCount: number | null;
  createdAt: string;
  hasPdf: boolean;
  /** Same-origin URLs, session-authenticated. */
  pdfUrl: string;
  htmlUrl: string;
  structured: unknown;
}

export interface QaFindingDto {
  check: string;
  severity: string;
  document: string;
  location: string | null;
  issue: string;
  fix: string | null;
}

export interface QaReviewDto {
  id: string;
  revision: number;
  verdict: string;
  reviewerModel: string | null;
  deterministicFindings: QaFindingDto[];
  modelFindings: QaFindingDto[];
  createdAt: string;
}

export interface ResearchDto {
  id: string;
  summary: string;
  industry: string | null;
  sizeEstimate: string | null;
  legitimacy: string;
  legitimacySignals: string[];
  stabilitySignals: string[];
  benefitsNotes: string | null;
  applicationProcessNotes: string | null;
  talkingPoints: string[];
  redFlags: string[];
  sources: { url: string; title: string | null }[];
  modelUsed: string | null;
  researchedAt: string;
}

export interface FormFieldDto {
  id: string;
  label: string;
  type: string;
  required: boolean;
  options: string[];
  answerSource: string;
  value: string | null;
  factKeys: string[];
  status: string;
  note: string | null;
}

export interface FormPlanDto {
  adapter: string;
  applicationUrl: string;
  inspected: boolean;
  inspectionNote: string;
  fields: FormFieldDto[];
}

export interface BrowserResultDto {
  outcome: string;
  finalUrl: string;
  filled: { fieldId: string; label: string }[];
  skipped: { fieldId: string; label: string; reason: string }[];
  uploaded: { fieldId: string; file: string }[];
  blocker: { kind: string; detail: string } | null;
  lastCompletedStep: string;
  submitButtonFound: boolean;
  screenshotPngBase64: string | null;
  at: string | null;
}

export interface ApplicationEventDto {
  id: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  actor: string;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface EvidenceDto {
  id: string;
  kind: string;
  uri: string | null;
  referenceCode: string | null;
  notes: string | null;
  recordedBy: string;
  capturedAt: string;
}

export interface ApplicationDetailDto {
  application: ApplicationDto;
  job: JobDetailDto;
  research: ResearchDto | null;
  documents: DocumentDto[];
  qaReviews: QaReviewDto[];
  formPlan: FormPlanDto | null;
  browserResult: BrowserResultDto | null;
  browserPrepApprovedAt: string | null;
  evidence: EvidenceDto[];
  events: ApplicationEventDto[];
  tasks: { id: string; kind: string; status: string; attempts: number; lastError: string | null; createdAt: string; finishedAt: string | null; model: string | null }[];
  openActions: HumanActionDto[];
  /** Which buttons make sense right now. */
  can: { approveBrowserPrep: boolean; recordSubmission: boolean; withdraw: boolean; regenerate: boolean; answerQuestions: boolean; recordOutcome: boolean };
}

export interface CandidateFactDto {
  key: string;
  category: string;
  subject: string | null;
  statement: string;
  status: string;
  evidenceLabels: string[];
  source: string;
  resumeSafe: boolean;
  prohibited: boolean;
  periodText: string | null;
  humanEdited: boolean;
  verifiedAt: string | null;
  updatedAt: string;
}

export interface FactChangeDto {
  id: number;
  factKey: string;
  changeType: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  actor: string;
  createdAt: string;
}

export interface FactsDto {
  profileVersion: { version: number; factCount: number; createdAt: string } | null;
  facts: CandidateFactDto[];
  changes: FactChangeDto[];
}

export interface WatchlistItemDto {
  id: string;
  employerName: string;
  careersUrl: string | null;
  website: string | null;
  sector: string;
  categoryHints: string[];
  region: string | null;
  reason: string | null;
  origin: string;
  suggestedByAgent: string | null;
  status: string;
  detectedAdapter: string | null;
  detectedBoardToken: string | null;
  discoverySourceId: string | null;
  lastCheckedAt: string | null;
  checkNote: string | null;
  createdAt: string;
}

export interface CommunicationDto {
  id: string;
  direction: string;
  status: string;
  source: string;
  fromAddress: string | null;
  subject: string | null;
  body: string | null;
  classification: string;
  classificationConfidence: number | null;
  classifiedByModel: string | null;
  suggestedStatus: string | null;
  applicationId: string | null;
  jobTitle: string | null;
  employer: string | null;
  extracted: Record<string, unknown> | null;
  inReplyToId: string | null;
  occurredAt: string;
}

/** Real applications at each step toward a confirmed submission (each counted independently). */
export interface SubmissionLadderDto {
  prepared: number;
  approved: number;
  attempted: number;
  submitted: number;
  confirmed: number;
}

export interface PipelineOverviewDto {
  discoveredToday: number;
  qualifiedToday: number;
  documentsGenerated24h: number;
  packagesPassedQa24h: number;
  applicationsInPreparation: number;
  applicationsReady: number;
  applicationsBlocked: number;
  submittedVerified: number;
  submittedUnverified: number;
  agentFailures24h: number;
  interruptions24h: number;
  ladder: SubmissionLadderDto;
  activity: { at: string; actor: string; label: string; applicationId: string | null }[];
}

export interface FlagsDto {
  browser_prep_requires_approval: boolean;
  allow_fable_unattended: boolean;
  cover_letter_mode: "always" | "when_useful" | "never";
  mcp_enabled: boolean;
}

/** A task kind an external agent may be approved for, and what it discloses. */
export interface ExternalKindDto {
  kind: string;
  label: string;
  disclosure: string;
  defaultAllowed: boolean;
}

export interface ExecutorDto {
  id: string;
  name: string;
  executorType: "claude_code_worker" | "mcp_client";
  provider: string | null;
  allowedKinds: string[] | null;
  lastSeenAt: string | null;
  revokedAt: string | null;
  runs7d: number;
  succeeded7d: number;
}

export interface ExecutorsDto {
  items: ExecutorDto[];
  kinds: ExternalKindDto[];
  /** The connector URL to paste into Claude or ChatGPT; null until PUBLIC_URL is set. */
  mcpUrl: string | null;
  mcpEnabled: boolean;
}

export interface ConnectionRequestDto {
  id: string;
  clientName: string;
  redirectHost: string;
  scopes: string[];
  expired: boolean;
  kinds: ExternalKindDto[];
  existing: { provider: string | null; allowedKinds: string[] | null } | null;
}
