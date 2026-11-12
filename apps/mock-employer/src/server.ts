import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

// A mock employer for tests and the acceptance run, served on localhost only.
// It mirrors the public shapes the real pipeline reads: a Greenhouse-style
// Job Board API (job + application questions), a server-rendered application
// form whose field ids match those questions, a schema.org JobPosting page,
// and a sandbox submission API for Lane A. A control endpoint switches a
// CAPTCHA or sign-in gate on and off to simulate interruptions. Every form
// post and sandbox submission is recorded, so tests can prove that the agency
// never submitted anything on its own.

export interface MockSubmission {
  channel: "form" | "sandbox_api";
  jobId: string;
  receivedAt: string;
  fields: Record<string, string>;
}

export interface MockEmployer {
  url: string;
  port: number;
  submissions: MockSubmission[];
  setGate(gate: Gate): void;
  close(): Promise<void>;
}

const TOKEN = "mockingbird";
const JOB_ID = "4001";
const TITLE = "Junior Full-Stack Developer";
const EMPLOYER = "Mockingbird Software (test fixture)";

const DESCRIPTION = `<p>Mockingbird Software builds scheduling and billing tools for small clinics in the New Orleans area. This is a test fixture used by the recruitment agency's automated tests; it is not a real job.</p>
<h3>What you will do</h3><ul><li>Build features in Vue 3 and TypeScript</li><li>Write Express APIs backed by PostgreSQL</li><li>Work directly with clinic staff to turn requests into small, shippable changes</li></ul>
<h3>Requirements</h3><ul><li>Experience building web applications with JavaScript or TypeScript</li><li>Working knowledge of SQL</li><li>Bachelor's degree in computer science or equivalent experience</li></ul>
<h3>Nice to have</h3><ul><li>Stripe or payments experience</li><li>Docker</li></ul>
<p>Pay: $62,000 - $72,000 per year. Medical, dental and vision insurance. Hybrid in Metairie, LA (two days a week in office).</p>`;

export const MOCK_QUESTIONS = {
  id: Number(JOB_ID),
  title: TITLE,
  absolute_url: "",
  content: DESCRIPTION,
  location: { name: "Metairie, LA (Hybrid)" },
  questions: [
    { label: "First Name", required: true, fields: [{ name: "first_name", type: "input_text", values: [] }] },
    { label: "Last Name", required: true, fields: [{ name: "last_name", type: "input_text", values: [] }] },
    { label: "Email", required: true, fields: [{ name: "email", type: "input_text", values: [] }] },
    { label: "Phone", required: true, fields: [{ name: "phone", type: "input_text", values: [] }] },
    { label: "Resume/CV", required: true, fields: [{ name: "resume", type: "input_file", values: [] }, { name: "resume_text", type: "textarea", values: [] }] },
    { label: "Cover Letter", required: false, fields: [{ name: "cover_letter", type: "input_file", values: [] }, { name: "cover_letter_text", type: "textarea", values: [] }] },
    { label: "LinkedIn Profile", required: false, fields: [{ name: "question_101", type: "input_text", values: [] }] },
    {
      label: "Are you legally authorized to work in the United States?",
      required: true,
      fields: [{ name: "question_102", type: "multi_value_single_select", values: [{ label: "Yes", value: 1 }, { label: "No", value: 0 }] }],
    },
    {
      label: "Will you now or in the future require sponsorship for employment visa status?",
      required: true,
      fields: [{ name: "question_103", type: "multi_value_single_select", values: [{ label: "Yes", value: 1 }, { label: "No", value: 0 }] }],
    },
    { label: "Why are you interested in building software for clinics?", required: true, fields: [{ name: "question_104", type: "textarea", values: [] }] },
    { label: "What are your salary expectations?", required: false, fields: [{ name: "question_105", type: "input_text", values: [] }] },
  ],
  compliance: [
    {
      type: "eeoc",
      questions: [
        {
          label: "Gender",
          required: false,
          fields: [{ name: "gender", type: "multi_value_single_select", values: [{ label: "Male", value: 1 }, { label: "Female", value: 2 }, { label: "Decline To Self Identify", value: 3 }] }],
        },
      ],
    },
  ],
};

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** "silent" accepts the form but shows no confirmation (an unverifiable submission). */
type Gate = "none" | "captcha" | "login" | "silent" | "late_captcha";

function formPage(gate: Gate): string {
  if (gate === "login") {
    return `<!doctype html><html><head><title>Sign in</title></head><body><h1>Sign in to continue your application</h1>
<form><label for="u">Email</label><input id="u" type="email"><label for="p">Password</label><input id="p" type="password"><button>Sign in</button></form></body></html>`;
  }
  const field = (q: (typeof MOCK_QUESTIONS.questions)[number], f: { name: string; type: string; values: { label: string; value: number }[] }) => {
    const req = q.required ? " required" : "";
    if (f.type === "input_file") return `<div><label for="${f.name}">${esc(q.label)}</label><input id="${f.name}" name="${f.name}" type="file" accept=".pdf"${req}></div>`;
    if (f.type === "textarea") return f.name.endsWith("_text") ? "" : `<div><label for="${f.name}">${esc(q.label)}</label><textarea id="${f.name}" name="${f.name}"${req}></textarea></div>`;
    if (f.type === "multi_value_single_select")
      return `<div><label for="${f.name}">${esc(q.label)}</label><select id="${f.name}" name="${f.name}"${req}><option value="">Select…</option>${f.values.map((v) => `<option value="${v.value}">${esc(v.label)}</option>`).join("")}</select></div>`;
    return `<div><label for="${f.name}">${esc(q.label)}</label><input id="${f.name}" name="${f.name}" type="text"${req}></div>`;
  };
  const all = [...MOCK_QUESTIONS.questions, ...MOCK_QUESTIONS.compliance[0]!.questions];
  const captcha =
    gate === "captcha"
      ? `<div class="g-recaptcha" style="width:304px;height:78px;border:1px solid #ccc"><iframe title="reCAPTCHA" src="about:blank" style="width:300px;height:74px;border:0"></iframe></div>`
      : gate === "late_captcha"
        ? `<script>document.addEventListener("input", () => { if (!document.querySelector(".g-recaptcha")) document.getElementById("submit_app").insertAdjacentHTML("beforebegin", '<div class="g-recaptcha"><iframe title="reCAPTCHA" src="about:blank"></iframe></div>'); });</script>`
        : "";
  return `<!doctype html><html><head><title>${esc(TITLE)} at ${esc(EMPLOYER)}</title>
<style>body{font-family:system-ui;max-width:720px;margin:24px auto} div{margin:10px 0} label{display:block;font-weight:600} input,select,textarea{width:100%;padding:6px}</style></head>
<body><h1>${esc(TITLE)}</h1><p>${esc(EMPLOYER)} · Metairie, LA</p>${DESCRIPTION}
<form id="application" method="post" action="/${TOKEN}/jobs/${JOB_ID}/submit" enctype="multipart/form-data">
${all.flatMap((q) => q.fields.map((f) => field(q, f))).join("\n")}
${captcha}
<button type="submit" id="submit_app">Submit application</button></form></body></html>`;
}

function careersPage(base: string): string {
  const ld = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: TITLE,
    description: DESCRIPTION,
    datePosted: new Date().toISOString().slice(0, 10),
    employmentType: "FULL_TIME",
    hiringOrganization: { "@type": "Organization", name: EMPLOYER },
    jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: "Metairie", addressRegion: "LA", addressCountry: "US" } },
    baseSalary: { "@type": "MonetaryAmount", currency: "USD", value: { "@type": "QuantitativeValue", minValue: 62000, maxValue: 72000, unitText: "YEAR" } },
    url: `${base}/${TOKEN}/jobs/${JOB_ID}`,
    identifier: { "@type": "PropertyValue", name: EMPLOYER, value: JOB_ID },
  };
  return `<!doctype html><html><head><title>Careers at ${esc(EMPLOYER)}</title><script type="application/ld+json">${JSON.stringify(ld)}</script></head>
<body><h1>Careers</h1><p>${esc(EMPLOYER)} is a test fixture. It builds scheduling and billing tools for small clinics in Greater New Orleans.</p>
<a href="/${TOKEN}/jobs/${JOB_ID}">${esc(TITLE)}</a></body></html>`;
}

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

export async function startMockEmployer(port = 0): Promise<MockEmployer> {
  let gate: Gate = "none";
  const submissions: MockSubmission[] = [];
  let base = "";
  const server: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (status: number, type: string, payload: string) => {
      res.writeHead(status, { "content-type": type });
      res.end(payload);
    };
    if (req.method === "GET" && url.pathname === `/v1/boards/${TOKEN}`) return send(200, "application/json", JSON.stringify({ name: EMPLOYER }));
    if (req.method === "GET" && url.pathname === `/v1/boards/${TOKEN}/jobs/${JOB_ID}`) {
      const job = { ...MOCK_QUESTIONS, absolute_url: `${base}/${TOKEN}/jobs/${JOB_ID}` };
      if (url.searchParams.get("questions") !== "true") return send(200, "application/json", JSON.stringify({ ...job, questions: undefined, compliance: undefined }));
      return send(200, "application/json", JSON.stringify(job));
    }
    if (req.method === "GET" && url.pathname === `/${TOKEN}/jobs/${JOB_ID}`) return send(200, "text/html; charset=utf-8", formPage(gate));
    if (req.method === "GET" && url.pathname === "/careers") return send(200, "text/html; charset=utf-8", careersPage(base));
    if (req.method === "GET" && url.pathname === "/") return send(200, "text/html; charset=utf-8", careersPage(base));
    if (req.method === "GET" && url.pathname === "/robots.txt") return send(200, "text/plain", "User-agent: *\nAllow: /\n");
    if (req.method === "POST" && url.pathname === `/${TOKEN}/jobs/${JOB_ID}/submit`) {
      submissions.push({ channel: "form", jobId: JOB_ID, receivedAt: new Date().toISOString(), fields: { raw: (await body(req)).slice(0, 2000) } });
      if (gate === "silent") return send(200, "text/html", "<h1>Mockingbird careers</h1><p>Loading…</p>");
      return send(200, "text/html", "<h1>Thank you for applying</h1><p>Reference: MOCK-FORM</p>");
    }
    // Lane A sandbox: a documented-looking submission API that only exists here.
    if (req.method === "POST" && url.pathname === "/v1/applications") {
      const payload = JSON.parse((await body(req)) || "{}") as Record<string, string>;
      if (!payload.email || !payload.resume_pdf_base64) return send(422, "application/json", JSON.stringify({ error: "email and resume_pdf_base64 are required" }));
      const reference = `MOCK-${String(submissions.length + 1).padStart(4, "0")}`;
      submissions.push({ channel: "sandbox_api", jobId: payload.job_id ?? JOB_ID, receivedAt: new Date().toISOString(), fields: { email: payload.email, reference } });
      return send(201, "application/json", JSON.stringify({ id: reference.toLowerCase(), reference, status: "received" }));
    }
    if (req.method === "POST" && url.pathname === "/__control/gate") {
      const g = url.searchParams.get("gate");
      if (g === "none" || g === "captcha" || g === "login" || g === "silent" || g === "late_captcha") gate = g;
      return send(200, "application/json", JSON.stringify({ gate }));
    }
    if (req.method === "GET" && url.pathname === "/__control/submissions") return send(200, "application/json", JSON.stringify(submissions));
    send(404, "text/plain", "not found");
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const actual = (server.address() as { port: number }).port;
  base = `http://localhost:${actual}`;
  return {
    url: base,
    port: actual,
    submissions,
    setGate: (g) => {
      gate = g;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export const MOCK_JOB = { token: TOKEN, jobId: JOB_ID, title: TITLE, employer: EMPLOYER, description: DESCRIPTION };
