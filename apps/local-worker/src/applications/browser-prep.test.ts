import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startMockEmployer, type MockEmployer } from "@ra/mock-employer";
import type { BrowserTaskInput, FormPlan } from "@ra/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHROME_BIN } from "../chrome/cdp.js";
import { MockAtsSubmissionAdapter } from "./submission.js";
import { buildPlan, inspectForm } from "./form.js";
import { prepareInBrowser } from "./browser-prep.js";

// Real headless Chrome against the local mock employer: proves the form is
// filled and the documents attached, that the agency stops before Submit, and
// that interruptions are detected instead of bypassed.

const hasChrome = existsSync(CHROME_BIN);
let mock: MockEmployer;
let resumeFile: string;
let profiles: string;
const DOC_ID = "00000000-0000-4000-8000-0000000000aa";

const facts = [
  { key: "contact.name", category: "contact", subject: null, statement: "Jane Q Example", periodText: null },
  { key: "contact.email", category: "contact", subject: null, statement: "jane@example.test", periodText: null },
  { key: "contact.phone", category: "contact", subject: null, statement: "(555) 000-0000", periodText: null },
  { key: "contact.linkedin", category: "contact", subject: null, statement: "linkedin.com/in/jane", periodText: null },
  { key: "work_authorization.citizenship", category: "work_authorization", subject: null, statement: "U.S. citizen", periodText: null },
];

async function plan(): Promise<BrowserTaskInput> {
  const url = `${mock.url}/mockingbird/jobs/4001`;
  const inspection = await inspectForm(null, url);
  const built = buildPlan(inspection, { facts, documents: [{ documentId: DOC_ID, kind: "tailored_resume", fileName: "Jane_Example_Resume.pdf" }] });
  const p: FormPlan = built.plan;
  const why = p.fields.find((f) => f.id === "question_104")!;
  Object.assign(why, { status: "drafted", value: "I have built scheduling tools for small businesses.", answerSource: "drafted" });
  return { applicationId: "00000000-0000-4000-8000-0000000000bb", applicationUrl: url, plan: p, documents: [{ documentId: DOC_ID, kind: "tailored_resume", fileName: "Jane_Example_Resume.pdf" }] };
}

beforeAll(async () => {
  mock = await startMockEmployer();
  const dir = await mkdtemp(path.join(os.tmpdir(), "ra-browser-test-"));
  resumeFile = path.join(dir, "Jane_Example_Resume.pdf");
  await writeFile(resumeFile, "%PDF-1.4\n% test resume\n");
  profiles = path.join(dir, "profiles");
  process.env.RA_BROWSER_PROFILES = profiles;
});
afterAll(async () => mock?.close());

describe.skipIf(!hasChrome)("browser-assisted preparation (Lane B)", () => {
  it("fills verified answers, attaches the resume and stops before Submit", async () => {
    mock.setGate("none");
    const input = await plan();
    const result = await prepareInBrowser(input, { files: new Map([[DOC_ID, resumeFile]]), headless: true });
    expect(result.outcome).toBe("prepared");
    expect(result.blocker).toBeNull();
    expect(result.filled.map((f) => f.fieldId)).toEqual(expect.arrayContaining(["first_name", "last_name", "email", "phone", "question_101", "question_102", "question_103", "question_104"]));
    expect(result.uploaded).toEqual([{ fieldId: "resume", file: "Jane_Example_Resume.pdf" }]);
    expect(result.skipped.map((s) => s.fieldId)).not.toContain("first_name");
    expect(result.submitButtonFound).toBe(true);
    expect(result.lastCompletedStep).toMatch(/stopped before Submit/);
    expect(result.screenshotPngBase64?.length).toBeGreaterThan(1000);
    // The employer received nothing: the agency never clicks Submit.
    expect(mock.submissions).toHaveLength(0);
  }, 60_000);

  it("detects a CAPTCHA and hands it to Walid instead of solving it", async () => {
    mock.setGate("captcha");
    const result = await prepareInBrowser(await plan(), { files: new Map([[DOC_ID, resumeFile]]), headless: true });
    expect(result.outcome).toBe("blocked");
    expect(result.blocker?.kind).toBe("captcha");
    expect(mock.submissions).toHaveLength(0);
  }, 60_000);

  it("detects a sign-in wall and never enters credentials", async () => {
    mock.setGate("login");
    const result = await prepareInBrowser(await plan(), { files: new Map([[DOC_ID, resumeFile]]), headless: true });
    expect(result).toMatchObject({ outcome: "blocked", blocker: { kind: "sign_in_required" }, filled: [] });
    mock.setGate("none");
  }, 60_000);
});

describe("supported automated flow (Lane A, sandbox only)", () => {
  it("submits to the mock sandbox and returns a receipt", async () => {
    const adapter = new MockAtsSubmissionAdapter(mock.url);
    expect(adapter.supports(`${mock.url}/mockingbird/jobs/4001`)).toBe(true);
    const receipt = await adapter.submit({
      jobRef: "4001",
      applicant: { firstName: "Jane", lastName: "Example", email: "jane@example.test", phone: null },
      resumePdf: Buffer.from("%PDF-1.4"),
      coverLetterPdf: null,
      answers: {},
    });
    expect(receipt.reference).toMatch(/^MOCK-\d{4}$/);
    expect(mock.submissions.filter((s) => s.channel === "sandbox_api")).toHaveLength(1);
  });

  it("refuses to point the sandbox adapter at anything but localhost", () => {
    expect(() => new MockAtsSubmissionAdapter("https://boards-api.greenhouse.io")).toThrow(/localhost/);
  });
});
