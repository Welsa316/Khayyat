import type { TaskKind } from "@ra/shared";
import { chiefOfStaff } from "./orchestrator/chief-of-staff.js";
import { analyticsAnalyst, applicationPreparer, coverLetterWriter, employerResearcher, recruiterCommunications, resumeTailor } from "./phase2.js";
import {
  businessAnalysisRecruiter,
  itSupportRecruiter,
  localEmploymentRecruiter,
  softwareEngineeringRecruiter,
} from "./recruiters/recruiter.js";
import { eligibilityAuditor, RUBRIC_VERSION } from "./screening/eligibility-auditor.js";
import type { AgentDefinition } from "./types.js";

export { RUBRIC_VERSION };
export * from "./types.js";

// Registry of every specialist on the team. agent_configs is seeded from this.
export const AGENTS: AgentDefinition<any, any>[] = [
  chiefOfStaff,
  softwareEngineeringRecruiter,
  itSupportRecruiter,
  businessAnalysisRecruiter,
  localEmploymentRecruiter,
  eligibilityAuditor,
  employerResearcher,
  resumeTailor,
  coverLetterWriter,
  applicationPreparer,
  recruiterCommunications,
  analyticsAnalyst,
];

/** Which recruiter triages which job category. */
export const RECRUITER_FOR_CATEGORY: Record<string, string> = {
  software_engineering: softwareEngineeringRecruiter.key,
  it_support: itSupportRecruiter.key,
  business_operations: businessAnalysisRecruiter.key,
  local_employment: localEmploymentRecruiter.key,
};

export function getAgent(key: string): AgentDefinition<any, any> {
  const agent = AGENTS.find((a) => a.key === key);
  if (!agent) throw new Error(`Unknown agent ${key}`);
  return agent;
}

export function agentsForTaskKind(kind: TaskKind): AgentDefinition<any, any>[] {
  return AGENTS.filter((a) => a.taskKind === kind);
}
