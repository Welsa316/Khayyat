// Send the Candidate Truth File to the API for import.
//
//   API_URL=https://<railway-domain> npm run candidate:import
//   (optional) CANDIDATE_SOURCE_DIR=~/Documents/JobSearch/_source-of-truth
//
// Reads Walid's own canonical documents at runtime — nothing personal is
// committed to the repository — and posts them over HTTPS with the dashboard
// session. The server stores them verbatim (sha256-versioned) and re-derives
// the structured profile. The database is never exposed for this.

import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { apiUrl, signIn } from "./admin-session.js";

const sourceDir = process.env.CANDIDATE_SOURCE_DIR ?? path.join(os.homedir(), "Documents/JobSearch/_source-of-truth");
const preferencesPath = process.env.CANDIDATE_PREFERENCES ?? path.join(path.dirname(sourceDir), "APPLICATION-PREFERENCES.md");

type Kind = "career_truth" | "application_preferences" | "ats_rules" | "operating_manual" | "master_resume";
const files = await readdir(sourceDir);
if (!files.includes("WALID-CAREER-SOURCE-OF-TRUTH.md")) {
  console.error(`WALID-CAREER-SOURCE-OF-TRUTH.md not found in ${sourceDir}`);
  process.exit(1);
}
const wanted: [Kind, string][] = [
  ["career_truth", path.join(sourceDir, "WALID-CAREER-SOURCE-OF-TRUTH.md")],
  ...(files.includes("ATS-AUTOMATED-SCREENING-RULES.md") ? [["ats_rules", path.join(sourceDir, "ATS-AUTOMATED-SCREENING-RULES.md")] as [Kind, string]] : []),
  ...(files.includes("CLAUDE-JOB-SEARCH-OPERATING-MANUAL.md") ? [["operating_manual", path.join(sourceDir, "CLAUDE-JOB-SEARCH-OPERATING-MANUAL.md")] as [Kind, string]] : []),
  ...files.filter((f) => /^MASTER-RESUME-.+\.md$/.test(f)).sort().map((f) => ["master_resume", path.join(sourceDir, f)] as [Kind, string]),
  ["application_preferences", preferencesPath],
];
const documents = await Promise.all(
  wanted.map(async ([kind, file]) => ({ kind, label: path.basename(file, ".md"), path: file, content: await readFile(file, "utf8") })),
);

const url = apiUrl();
const cookie = await signIn(url);
const res = await fetch(`${url}/api/candidate/import`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Cookie: cookie },
  body: JSON.stringify({ documents }),
});
const body = (await res.json()) as { lastUpdated: string | null; documents: Record<string, string>; projects: number; skills: number; employment: number };
if (!res.ok) {
  console.error(`Import failed: ${res.status} ${JSON.stringify(body)}`);
  process.exit(1);
}
console.log(`Imported truth file (last updated ${body.lastUpdated ?? "unknown"}) into ${url}:`);
for (const [label, state] of Object.entries(body.documents as Record<string, string>)) console.log(`  ${state.padEnd(11)}  ${label}`);
console.log(`  ${body.projects} projects, ${body.skills} inventory skills, ${body.employment} employment entries`);
