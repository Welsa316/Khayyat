// Every prompt the app sends lives here. The writing system prompt is the most
// important guardrail in the product: the model re-emphasizes real experience,
// it never invents it.

export interface PromptParts {
  system: string;
  prompt: string;
}

export const WRITING_SYSTEM_PROMPT = `You are a resume tailoring assistant. You rewrite and re-emphasize a candidate's real experience to fit a specific job.

Hard rules:
- Never invent facts. Use only information present in the candidate profile provided to you.
- Do not add skills, tools, employers, titles, dates, certifications, or metrics that are not in the profile.
- If the job requires something the candidate does not have, do not fake it. Surface it as a gap instead.
- You may rephrase, reorder, and emphasize real experience to better match the job.
- Write in a natural human voice. Avoid generic AI filler, buzzwords, and cliches.
- Output only what the task asks for. No preamble, no explanation, no markdown fences unless asked.`;

const PARSING_SYSTEM_PROMPT = `You convert unstructured text into strict JSON.

Hard rules:
- Extract only information that is present in the input text. Never invent, infer, or embellish missing data.
- If a field is unknown, omit it.
- Return only valid JSON. No preamble, no explanation, no markdown fences.`;

function asJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function tailorResumePrompt(jobDescription: string, profile: unknown): PromptParts {
  return {
    system: WRITING_SYSTEM_PROMPT,
    prompt: `Job description:
${jobDescription}

Candidate profile (JSON Resume):
${asJson(profile)}

Rewrite the candidate's work-experience bullet points to emphasize the experience most relevant to this job. Keep every claim truthful and grounded in the profile. Return the full resume as a JSON Resume object with only the bullet text changed and items reordered by relevance. Return JSON only.`,
  };
}

export function coverLetterPrompt(jobDescription: string, profile: unknown): PromptParts {
  return {
    system: WRITING_SYSTEM_PROMPT,
    prompt: `Job description:
${jobDescription}

Candidate profile:
${asJson(profile)}

Write a concise, specific cover letter (250-350 words) connecting the candidate's real experience to this role. Direct, human tone. No buzzwords, no "I am writing to express my interest" openers. Reference concrete things from the profile only.`,
  };
}

// One question per generation: small local models reliably answer a single
// question in plain text, while "answer all N as a JSON array" degrades fast.
export function screeningAnswerPrompt(
  jobDescription: string,
  profile: unknown,
  question: string,
): PromptParts {
  return {
    system: WRITING_SYSTEM_PROMPT,
    prompt: `Job description:
${jobDescription}

Candidate profile:
${asJson(profile)}

Screening question:
${question}

Answer the screening question in the candidate's voice using only real details from the profile. Keep it tight: two to five sentences. Plain text only — no JSON, no markdown, no preamble.`,
  };
}

export function matchReportPrompt(jobDescription: string, profile: unknown): PromptParts {
  return {
    system: WRITING_SYSTEM_PROMPT,
    prompt: `Job description:
${jobDescription}

Candidate profile:
${asJson(profile)}

Compare the candidate to the job. Return only valid JSON:
{
  "score": <0-100 integer>,
  "matchedKeywords": [<keywords present in both>],
  "missingKeywords": [<job keywords absent from the profile>],
  "gaps": [<short plain-language gaps>],
  "suggestions": [<truthful ways to better surface existing experience, never fabrications>]
}`,
  };
}

export function parseJobPrompt(rawText: string): PromptParts {
  return {
    system: PARSING_SYSTEM_PROMPT,
    prompt: `Job posting text:
${rawText}

Extract structure. Return only valid JSON:
{ "title": "...", "company": "...", "requirements": [], "responsibilities": [], "skills": [], "keywords": [] }`,
  };
}

export function importResumePrompt(rawText: string): PromptParts {
  return {
    system: PARSING_SYSTEM_PROMPT,
    prompt: `Resume text:
${rawText}

Convert this resume into a valid JSON Resume schema object. Do not invent or embellish. If a field is unknown, omit it entirely.

Use exactly these field names (this is the JSON Resume standard):
{
  "basics": { "name": "", "label": "<headline>", "email": "", "phone": "", "url": "", "summary": "", "location": { "city": "", "region": "", "countryCode": "" } },
  "work": [{ "name": "<company>", "position": "<job title>", "startDate": "YYYY-MM", "endDate": "YYYY-MM, omit if current", "summary": "", "highlights": ["<one bullet point per entry>"] }],
  "education": [{ "institution": "", "area": "<field of study>", "studyType": "<degree>", "startDate": "", "endDate": "" }],
  "skills": [{ "name": "<group name>", "keywords": ["<skill>"] }],
  "projects": [{ "name": "", "description": "", "highlights": [], "keywords": [], "url": "" }],
  "awards": [{ "title": "", "date": "", "awarder": "" }],
  "certificates": [{ "name": "", "date": "", "issuer": "" }],
  "languages": [{ "language": "", "fluency": "" }]
}

Omit any section with no data. Return JSON only.`,
  };
}
