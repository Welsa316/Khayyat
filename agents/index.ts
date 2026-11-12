import type { TaskKind } from "@ra/shared";
import { applicationOperator } from "./applications/application-operator.js";
import { interviewCoach } from "./applications/interview-coach.js";
import { communicationsClassifier } from "./communications/classifier.js";
import { followUpWriter } from "./communications/follow-up-writer.js";
import { applicationWriter } from "./documents/application-writer.js";
import { documentQaAuditor } from "./documents/qa-auditor.js";
import { resumeArchitect } from "./documents/resume-architect.js";
import { employerResearcher } from "./intelligence/employer-researcher.js";
import { chiefOfStaff } from "./orchestrator/chief-of-staff.js";
import { performanceAnalyst } from "./phase3.js";
import {
  businessAnalysisRecruiter,
  itSupportRecruiter,
  localEmploymentRecruiter,
  softwareEngineeringRecruiter,
} from "./recruiters/recruiter.js";
import { SCOUTS } from "./recruiters/scouting.js";
import { eligibilityAuditor, RUBRIC_VERSION } from "./screening/eligibility-auditor.js";
import type { AgentDefinition } from "./types.js";

export { RUBRIC_VERSION };
export * from "./types.js";

// Registry of every specialist on the team. agent_configs is seeded from this
// (one row per key: model, enabled flag, concurrency and daily budget).
export const AGENTS: AgentDefinition<any, any>[] = [
  chiefOfStaff,
  softwareEngineeringRecruiter,
  itSupportRecruiter,
  businessAnalysisRecruiter,
  localEmploymentRecruiter,
  eligibilityAuditor,
  employerResearcher,
  resumeArchitect,
  applicationWriter,
  documentQaAuditor,
  applicationOperator,
  communicationsClassifier,
  interviewCoach,
  followUpWriter,
  performanceAnalyst,
];

/** Which recruiter triages which job category. */
export const RECRUITER_FOR_CATEGORY: Record<string, string> = {
  software_engineering: softwareEngineeringRecruiter.key,
  it_support: itSupportRecruiter.key,
  business_operations: businessAnalysisRecruiter.key,
  local_employment: localEmploymentRecruiter.key,
};

/** Which agent executes each task kind (recruiters are chosen per category). */
export const AGENT_FOR_TASK_KIND: Partial<Record<TaskKind, string>> = {
  eligibility_evaluation: eligibilityAuditor.key,
  daily_report: chiefOfStaff.key,
  employer_research: employerResearcher.key,
  resume_generation: resumeArchitect.key,
  cover_letter_generation: applicationWriter.key,
  document_qa: documentQaAuditor.key,
  application_preparation: applicationOperator.key,
  communication_classification: communicationsClassifier.key,
  interview_prep: interviewCoach.key,
  follow_up_draft: followUpWriter.key,
  weekly_review: performanceAnalyst.key,
};

export function getAgent(key: string): AgentDefinition<any, any> {
  const agent = AGENTS.find((a) => a.key === key);
  if (!agent) throw new Error(`Unknown agent ${key}`);
  return agent;
}

/**
 * The definition that runs a given task. Recruiters run two kinds (triage and
 * employer scouting) under one agent_configs row.
 */
export function getAgentForTask(kind: TaskKind, key: string): AgentDefinition<any, any> {
  if (kind === "employer_scouting") {
    const scout = SCOUTS.find((s) => s.key === key);
    if (!scout) throw new Error(`No scouting definition for ${key}`);
    return scout;
  }
  return getAgent(key);
}

export function agentsForTaskKind(kind: TaskKind): AgentDefinition<any, any>[] {
  return AGENTS.filter((a) => a.taskKind === kind);
}
