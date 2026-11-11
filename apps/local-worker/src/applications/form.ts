import type { CitableFact, FormField, FormPlan } from "@ra/shared";

// Form inspection and the deterministic half of answer mapping. Greenhouse
// publishes each job's application questions through its public Job Board
// API (?questions=true), so a Greenhouse form is inspected without loading
// the page at all. Lever forms use a fixed set of standard fields. Anything
// else is recorded as uninspected and left to Walid.

export interface InspectedQuestion {
  id: string;
  label: string;
  type: FormField["type"];
  required: boolean;
  options: string[];
  /** Voluntary self-identification (EEO): never answered by the agency. */
  demographic: boolean;
}

export interface Inspection {
  adapter: FormPlan["adapter"];
  applicationUrl: string;
  inspected: boolean;
  note: string;
  questions: InspectedQuestion[];
}

interface GhField {
  name: string;
  type: string;
  values?: { label: string; value: string | number }[];
}
interface GhQuestion {
  label: string;
  required: boolean;
  fields: GhField[];
}

const GH_TYPE: Record<string, FormField["type"]> = {
  input_text: "text",
  input_file: "file",
  textarea: "textarea",
  multi_value_single_select: "select",
  multi_value_multi_select: "multi_select",
};

/** Parse a Greenhouse job (?questions=true) into questions. Pure; tested with fixtures. */
export function parseGreenhouseQuestions(job: { questions?: GhQuestion[]; location_questions?: GhQuestion[]; compliance?: { questions?: GhQuestion[] }[] }): InspectedQuestion[] {
  const out: InspectedQuestion[] = [];
  const add = (q: GhQuestion, demographic: boolean) => {
    const fields = q.fields.filter((f) => f.type !== "input_hidden");
    // "Resume/CV" comes as a file field plus a paste-text alternative: keep the file.
    const file = fields.find((f) => f.type === "input_file");
    const chosen = file ? [file] : fields;
    for (const f of chosen) {
      out.push({
        id: f.name,
        label: q.label,
        type: GH_TYPE[f.type] ?? "unknown",
        required: q.required,
        options: (f.values ?? []).map((v) => v.label),
        demographic,
      });
    }
  };
  for (const q of job.questions ?? []) add(q, false);
  for (const q of job.location_questions ?? []) add(q, false);
  for (const block of job.compliance ?? []) for (const q of block.questions ?? []) add({ ...q, required: false }, true);
  return out;
}

const LEVER_STANDARD: InspectedQuestion[] = [
  { id: "resume", label: "Resume/CV", type: "file", required: true, options: [], demographic: false },
  { id: "name", label: "Full name", type: "text", required: true, options: [], demographic: false },
  { id: "email", label: "Email", type: "email", required: true, options: [], demographic: false },
  { id: "phone", label: "Phone", type: "tel", required: false, options: [], demographic: false },
  { id: "location", label: "Current location", type: "text", required: false, options: [], demographic: false },
  { id: "org", label: "Current company", type: "text", required: false, options: [], demographic: false },
  { id: "urls[LinkedIn]", label: "LinkedIn URL", type: "url", required: false, options: [], demographic: false },
  { id: "urls[GitHub]", label: "GitHub URL", type: "url", required: false, options: [], demographic: false },
  { id: "urls[Portfolio]", label: "Portfolio URL", type: "url", required: false, options: [], demographic: false },
];

export async function inspectForm(
  posting: { adapter: string; boardToken: string; sourceJobId: string; sourceUrl: string } | null,
  applicationUrl: string,
  signal?: AbortSignal,
): Promise<Inspection> {
  const local = /^http:\/\/(localhost|127\.0\.0\.1):\d+\//.exec(applicationUrl);
  const mock = local ? /\/([a-z0-9-]+)\/jobs\/([a-z0-9-]+)/i.exec(new URL(applicationUrl).pathname) : null;
  const greenhouse =
    posting?.adapter === "greenhouse" ? { base: "https://boards-api.greenhouse.io", token: posting.boardToken, id: posting.sourceJobId } : mock ? { base: local![0].replace(/\/$/, ""), token: mock[1]!, id: mock[2]! } : null;
  if (greenhouse) {
    const url = `${greenhouse.base}/v1/boards/${encodeURIComponent(greenhouse.token)}/jobs/${encodeURIComponent(greenhouse.id)}?questions=true`;
    const res = await fetch(url, { signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]) });
    if (!res.ok) {
      return { adapter: mock ? "mock_ats" : "greenhouse", applicationUrl, inspected: false, note: `The form's question list returned HTTP ${res.status}.`, questions: [] };
    }
    const questions = parseGreenhouseQuestions((await res.json()) as Parameters<typeof parseGreenhouseQuestions>[0]);
    return {
      adapter: mock ? "mock_ats" : "greenhouse",
      applicationUrl,
      inspected: true,
      note: `Inspected ${questions.length} field(s) from the ${mock ? "mock ATS" : "Greenhouse Job Board"} API.`,
      questions,
    };
  }
  if (posting?.adapter === "lever") {
    return {
      adapter: "lever",
      applicationUrl: applicationUrl.endsWith("/apply") ? applicationUrl : `${applicationUrl.replace(/\/$/, "")}/apply`,
      inspected: true,
      note: "Lever's standard fields. Custom questions on the form are not inspected; review them before submitting.",
      questions: LEVER_STANDARD,
    };
  }
  return {
    adapter: (posting?.adapter as FormPlan["adapter"]) ?? "unknown",
    applicationUrl,
    inspected: false,
    note: "This application system does not publish its form; prepare it by hand with the documents and answers below.",
    questions: [
      { id: "resume", label: "Resume/CV", type: "file", required: true, options: [], demographic: false },
      { id: "cover_letter", label: "Cover letter", type: "file", required: false, options: [], demographic: false },
    ],
  };
}

// ---------------------------------------------------------------------------
// Deterministic answer mapping
// ---------------------------------------------------------------------------

export interface MappingContext {
  facts: CitableFact[];
  documents: { documentId: string; kind: "tailored_resume" | "cover_letter"; fileName: string }[];
}

type Mapped = Pick<FormField, "status" | "value" | "factKeys" | "answerSource" | "note">;
const SENSITIVE: [RegExp, string][] = [
  [/salary|compensation|pay (rate|expectation)|desired pay|expected pay/i, "salary expectations"],
  [/start date|available to start|availability|notice period|when can you start/i, "start date or availability"],
  [/relocat/i, "relocation"],
  [/willing to travel|travel requirement/i, "travel"],
  [/clearance/i, "security clearance"],
  [/convicted|criminal|felony|misdemeanor|background check/i, "criminal history or background check"],
  [/gender|race|ethnic|hispanic|latino|veteran|disabilit|pronoun|sexual orientation|transgender/i, "voluntary self-identification"],
  [/certify|attest|acknowledge|consent|privacy (policy|notice)|i agree|terms/i, "a legal attestation"],
  [/non-?compete|non-?solicit/i, "contractual restrictions"],
];

function fact(ctx: MappingContext, key: string): CitableFact | undefined {
  return ctx.facts.find((f) => f.key === key);
}

function pickOption(options: string[], want: RegExp): string | null {
  return options.find((o) => want.test(o.trim())) ?? null;
}

function answer(q: InspectedQuestion, value: string, keys: string[], source: FormField["answerSource"] = "fact"): Mapped {
  if (q.type === "select" || q.type === "multi_select") {
    const want = /^yes$/i.test(value) ? /^yes\b/i : /^no$/i.test(value) ? /^no\b/i : new RegExp(`^${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i");
    const option = pickOption(q.options, want);
    if (!option) return { status: "needs_human", value: null, factKeys: keys, answerSource: "human", note: `No option matches "${value}".` };
    return { status: "ready", value: option, factKeys: keys, answerSource: source, note: null };
  }
  return { status: "ready", value, factKeys: keys, answerSource: source, note: null };
}

/** Map one question deterministically, or return null to send it to the operator agent. */
export function mapStandardAnswer(q: InspectedQuestion, ctx: MappingContext): Mapped | null {
  const label = `${q.id} ${q.label}`.toLowerCase();
  if (q.demographic) return { status: "sensitive", value: null, factKeys: [], answerSource: "human", note: "Voluntary self-identification: left for Walid." };

  if (q.type === "file") {
    const isLetter = /cover/i.test(label);
    const doc = ctx.documents.find((d) => d.kind === (isLetter ? "cover_letter" : "tailored_resume"));
    if (doc) return { status: "ready", value: doc.fileName, factKeys: [], answerSource: "document", note: `Attach ${doc.fileName}` };
    return q.required
      ? { status: "needs_human", value: null, factKeys: [], answerSource: "human", note: isLetter ? "A cover letter is required but none was generated." : "No QA-passed resume." }
      : { status: "ready", value: null, factKeys: [], answerSource: "document", note: "Optional; left empty." };
  }
  for (const [pattern, what] of SENSITIVE) {
    if (pattern.test(label)) return { status: "sensitive", value: null, factKeys: [], answerSource: "human", note: `Asks about ${what}: only Walid answers this.` };
  }

  const name = fact(ctx, "contact.name");
  const [first, ...rest] = (name?.statement ?? "").split(/\s+/);
  if (/first[_ ]?name|given name/.test(label) && first) return answer(q, first, [name!.key]);
  if (/last[_ ]?name|family name|surname/.test(label) && rest.length) return answer(q, rest.join(" "), [name!.key]);
  if (/^name\b|full name|legal name/.test(label) && name) return answer(q, name.statement, [name.key]);
  const email = fact(ctx, "contact.email");
  if (/e-?mail/.test(label) && email) return answer(q, email.statement, [email.key]);
  const phone = fact(ctx, "contact.phone");
  if (/phone|mobile/.test(label) && phone) return answer(q, phone.statement, [phone.key]);
  const linkedin = fact(ctx, "contact.linkedin");
  if (/linkedin/.test(label) && linkedin) return answer(q, linkedin.statement.startsWith("http") ? linkedin.statement : `https://${linkedin.statement}`, [linkedin.key]);
  const github = fact(ctx, "contact.github");
  if (/github/.test(label) && github) return answer(q, github.statement.startsWith("http") ? github.statement : `https://${github.statement}`, [github.key]);
  const portfolio = fact(ctx, "contact.portfolio");
  if (/website|portfolio|personal (site|url)/.test(label) && portfolio) return answer(q, portfolio.statement.startsWith("http") ? portfolio.statement : `https://${portfolio.statement}`, [portfolio.key]);
  const location = fact(ctx, "contact.location");
  if (/^location\b|current location|city|where (are you|do you) (located|live)/.test(label) && location) return answer(q, location.statement, [location.key]);
  const address = fact(ctx, "contact.address");
  if (/address/.test(label) && address) return answer(q, address.statement, [address.key]);

  const citizenship = fact(ctx, "work_authorization.citizenship");
  if (/authori[sz]ed to work|legally (authori[sz]ed|eligible|permitted)|eligible to work|right to work/.test(label) && citizenship && /citizen/i.test(citizenship.statement)) {
    return answer(q, "Yes", [citizenship.key]);
  }
  // A U.S. citizen never needs employment visa sponsorship: a certain consequence, not a guess.
  if (/sponsor/.test(label) && citizenship && /u\.?s\.? citizen/i.test(citizenship.statement)) return answer(q, "No", [citizenship.key]);
  if (/18 years|at least 18|over the age of 18/.test(label)) {
    const age = ctx.facts.find((f) => /^preference\.age/.test(f.key));
    if (age) return answer(q, "Yes", [age.key]);
  }
  if (/how did you (hear|find|learn)|where did you (hear|find|see)|source of (this )?application/.test(label)) {
    const option = pickOption(q.options, /company|career|website|job board|online|greenhouse|lever/i);
    if (q.options.length === 0) return { status: "ready", value: "Company careers page", factKeys: [], answerSource: "fact", note: "Found on the employer's own job board." };
    if (option) return { status: "ready", value: option, factKeys: [], answerSource: "fact", note: "Found on the employer's own job board." };
  }
  const degree = fact(ctx, "education.degree");
  if (/highest (level of )?education|degree/.test(label) && degree) {
    if (q.type === "select") {
      const option = pickOption(q.options, /bachelor/i);
      return option ? { status: "ready", value: option, factKeys: [degree.key], answerSource: "fact", note: null } : null;
    }
    return answer(q, degree.statement, [degree.key]);
  }
  const graduation = fact(ctx, "education.graduation");
  if (/graduation|graduate (date|year)/.test(label) && graduation) return answer(q, graduation.statement.replace(/^Graduated\s+/i, ""), [graduation.key]);
  if (/school|university|college/.test(label) && degree) {
    const school = degree.subject ?? null;
    if (school) return answer(q, school, [degree.key]);
  }
  return null;
}

export function buildPlan(inspection: Inspection, ctx: MappingContext): { plan: FormPlan; open: InspectedQuestion[] } {
  const fields: FormField[] = [];
  const open: InspectedQuestion[] = [];
  for (const q of inspection.questions) {
    const mapped = mapStandardAnswer(q, ctx);
    if (!mapped) open.push(q);
    fields.push({
      id: q.id,
      label: q.label,
      type: q.type,
      required: q.required,
      options: q.options,
      ...(mapped ?? { status: "needs_human", value: null, factKeys: [], answerSource: "human", note: "Waiting for a drafted answer." }),
    });
  }
  return {
    plan: { adapter: inspection.adapter, applicationUrl: inspection.applicationUrl, inspected: inspection.inspected, inspectionNote: inspection.note, fields, blockers: [] },
    open,
  };
}
