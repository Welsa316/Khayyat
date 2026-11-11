import { MOCK_QUESTIONS } from "@ra/mock-employer";
import type { CitableFact } from "@ra/shared";
import { describe, expect, it } from "vitest";
import { buildPlan, mapStandardAnswer, parseGreenhouseQuestions, type InspectedQuestion } from "./form.js";

const facts: CitableFact[] = [
  { key: "contact.name", category: "contact", subject: null, statement: "Jane Q Example", periodText: null },
  { key: "contact.email", category: "contact", subject: null, statement: "jane@example.test", periodText: null },
  { key: "contact.phone", category: "contact", subject: null, statement: "(555) 000-0000", periodText: null },
  { key: "contact.linkedin", category: "contact", subject: null, statement: "linkedin.com/in/jane", periodText: null },
  { key: "work_authorization.citizenship", category: "work_authorization", subject: null, statement: "U.S. citizen", periodText: null },
];
const documents = [{ documentId: "00000000-0000-4000-8000-000000000001", kind: "tailored_resume" as const, fileName: "Jane_Example_Resume.pdf" }];
const q = (over: Partial<InspectedQuestion>): InspectedQuestion => ({ id: "x", label: "x", type: "text", required: true, options: [], demographic: false, ...over });

describe("form inspection", () => {
  it("parses Greenhouse questions, keeping the file field of a file-or-text pair", () => {
    const parsed = parseGreenhouseQuestions(MOCK_QUESTIONS);
    expect(parsed.find((p) => p.label === "Resume/CV")).toMatchObject({ id: "resume", type: "file", required: true });
    expect(parsed.some((p) => p.id === "resume_text")).toBe(false);
    expect(parsed.find((p) => p.id === "question_102")).toMatchObject({ type: "select", options: ["Yes", "No"] });
    expect(parsed.find((p) => p.id === "gender")).toMatchObject({ demographic: true, required: false });
  });
});

describe("deterministic answer mapping", () => {
  it("fills standard fields from verified facts and cites them", () => {
    expect(mapStandardAnswer(q({ id: "first_name", label: "First Name" }), { facts, documents })).toMatchObject({ status: "ready", value: "Jane", factKeys: ["contact.name"] });
    expect(mapStandardAnswer(q({ id: "last_name", label: "Last Name" }), { facts, documents })).toMatchObject({ value: "Q Example" });
    expect(mapStandardAnswer(q({ id: "question_101", label: "LinkedIn Profile" }), { facts, documents })).toMatchObject({ value: "https://linkedin.com/in/jane" });
    expect(mapStandardAnswer(q({ id: "resume", label: "Resume/CV", type: "file" }), { facts, documents })).toMatchObject({ status: "ready", value: "Jane_Example_Resume.pdf" });
  });

  it("answers authorization and sponsorship only from verified citizenship, as an offered option", () => {
    const auth = q({ id: "question_102", label: "Are you legally authorized to work in the United States?", type: "select", options: ["Yes", "No"] });
    const sponsor = q({ id: "question_103", label: "Will you now or in the future require sponsorship?", type: "select", options: ["Yes", "No"] });
    expect(mapStandardAnswer(auth, { facts, documents })).toMatchObject({ status: "ready", value: "Yes", factKeys: ["work_authorization.citizenship"] });
    expect(mapStandardAnswer(sponsor, { facts, documents })).toMatchObject({ value: "No" });
    // Without a verified citizenship fact, nothing is assumed.
    const noCitizenship = facts.filter((f) => f.key !== "work_authorization.citizenship");
    expect(mapStandardAnswer(auth, { facts: noCitizenship, documents })).toBeNull();
  });

  it("answers a citizen's visa question from citizenship, and never treats it as a school question", () => {
    const visa = q({ label: "Are you currently on a nonimmigrant visa (ex. F-1)? If you are, will you require sponsorship?", type: "select", options: ["Yes", "No"] });
    expect(mapStandardAnswer(visa, { facts: [...facts, { key: "education.degree", category: "education", subject: "Example University", statement: "B.S.", periodText: null }], documents })).toMatchObject({ value: "No", factKeys: ["work_authorization.citizenship"] });
  });

  it("never answers sensitive questions", () => {
    for (const label of ["What are your salary expectations?", "When can you start?", "Are you willing to relocate?", "Do you hold an active security clearance?", "Have you ever been convicted of a felony?", "I certify that the information is true"]) {
      expect(mapStandardAnswer(q({ label }), { facts, documents })?.status, label).toBe("sensitive");
    }
    expect(mapStandardAnswer(q({ id: "gender", label: "Gender", type: "select", options: ["Male", "Female"], demographic: true, required: false }), { facts, documents })).toMatchObject({
      status: "sensitive",
      value: null,
    });
  });

  it("asks Walid for a required cover letter that was never generated", () => {
    expect(mapStandardAnswer(q({ id: "cover_letter", label: "Cover Letter", type: "file", required: true }), { facts, documents })).toMatchObject({ status: "needs_human" });
  });

  it("sends open questions to the operator and marks them waiting in the plan", () => {
    const { plan, open } = buildPlan(
      { adapter: "mock_ats", applicationUrl: "http://localhost:1/x", inspected: true, note: "", questions: parseGreenhouseQuestions(MOCK_QUESTIONS) },
      { facts, documents },
    );
    expect(open.map((o) => o.id)).toEqual(["question_104"]);
    expect(plan.fields.find((f) => f.id === "question_104")).toMatchObject({ status: "needs_human", value: null });
    expect(plan.fields.find((f) => f.id === "question_105")).toMatchObject({ status: "sensitive" });
  });
});
