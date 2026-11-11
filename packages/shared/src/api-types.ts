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
}

export interface MetricsDto {
  days: number;
  snapshots: { date: string; metrics: Record<string, number> }[];
  funnel: { discovered: number; inScope: number; triaged: number; advanced: number; evaluated: number; shortlisted: number; applications: number; submitted: number };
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
