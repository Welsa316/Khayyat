import { scoutingInputSchema, scoutingOutputSchema, type ScoutingInput, type ScoutingOutput } from "@ra/shared";
import { asJsonBlock, UNIVERSAL_FORBIDDEN, type AgentDefinition } from "../types.js";
import { businessAnalysisRecruiter, itSupportRecruiter, localEmploymentRecruiter, softwareEngineeringRecruiter } from "./recruiter.js";

// Weekly employer scouting. Each recruiter proposes organizations worth
// watching; nothing it says is trusted until the worker finds a public job
// board for the employer. Unverifiable proposals stay "proposed" for Walid.

const SYSTEM_PROMPT = `You scout employers for one recruiting department of Walid Elsayed's personal recruitment agency. Walid lives in Kenner, Louisiana (Greater New Orleans), is a May 2026 computer science graduate with paid freelance web-development work since 2025, and wants stable work with health insurance.

Propose real organizations that plausibly hire for this department's roles AND that Walid could realistically work for: employers in the Greater New Orleans area (hospitals and health systems, universities, managed IT service providers, engineering, logistics and transportation companies, government contractors, large regional employers) and US companies that hire remote employees in Louisiana.

RULES
- Only organizations you are confident exist. Never invent a company, website or careers URL.
- careersUrl: the employer's own careers page or public job board URL if you know it; null if you are not sure. A wrong URL is worse than null.
- Skip anything already tracked (the list is supplied) and staffing agencies without named clients.
- reason: one sentence on why this employer fits this department and Walid, with no hype.
- Return at most the requested number. Fewer, better suggestions beat a long list.

Every suggestion is verified by probing its public job board before it is used. Hard limits: ${UNIVERSAL_FORBIDDEN.join("; ")}.`;

function makeScout(recruiter: AgentDefinition): AgentDefinition<ScoutingInput, ScoutingOutput> {
  return {
    ...recruiter,
    description: `${recruiter.description} Also proposes employers for the watchlist.`,
    taskKind: "employer_scouting",
    escalationModel: null,
    effort: "low",
    limits: { maxConcurrency: 1, timeoutSeconds: 300, maxTurns: 2, dailyRunLimit: recruiter.limits.dailyRunLimit },
    inputSchema: scoutingInputSchema,
    outputSchema: scoutingOutputSchema,
    systemPrompt: SYSTEM_PROMPT,
    buildUserPrompt: (input) =>
      [
        `DEPARTMENT: ${input.categoryLabel} (${input.categoryKey})`,
        `DEPARTMENT STANDARD:\n${input.evaluationStandard}`,
        `SEARCH REGIONS: ${input.searchRegions.join(", ") || "Greater New Orleans; US remote"}`,
        `ALREADY TRACKED (skip these):\n${asJsonBlock(input.alreadyTracked)}`,
        `Propose up to ${input.maxSuggestions} employers.`,
      ].join("\n\n"),
    evaluationCriteria: [
      "Every proposed employer exists (spot-check names).",
      "A careers URL is either correct or null; probe verification rate is the quality signal.",
      "No already-tracked employer is repeated.",
    ],
  };
}

/** Scouting variants share the recruiter's agent_configs row (same key, model and budget). */
export const SCOUTS: AgentDefinition<ScoutingInput, ScoutingOutput>[] = [
  makeScout(softwareEngineeringRecruiter),
  makeScout(itSupportRecruiter),
  makeScout(businessAnalysisRecruiter),
  makeScout(localEmploymentRecruiter),
];
