// Lane A: programmatic submission. No applicant tracking system the agency
// discovers from (Greenhouse, Lever, Ashby, SmartRecruiters, Workable) offers
// a candidate-side submission API: Greenhouse's Job Board "submit application"
// endpoint requires the employer's own API key, and the others accept
// applications only through their hosted forms. So this lane ships as an
// interface, exercised against the local mock employer's sandbox, and the
// list of real adapters is deliberately empty. Phase 2 never submits a real
// application automatically.

export interface SubmissionPackage {
  jobRef: string;
  applicant: { firstName: string; lastName: string; email: string; phone: string | null };
  resumePdf: Buffer;
  coverLetterPdf: Buffer | null;
  answers: Record<string, string>;
}

export interface SubmissionReceipt {
  reference: string;
  receivedAt: string;
  raw: unknown;
}

export interface SubmissionAdapter {
  readonly name: string;
  /** True only for endpoints this adapter is authorized to submit to. */
  supports(applicationUrl: string): boolean;
  submit(pkg: SubmissionPackage): Promise<SubmissionReceipt>;
}

/** The mock employer's sandbox API (localhost only). */
export class MockAtsSubmissionAdapter implements SubmissionAdapter {
  readonly name = "mock_ats";
  constructor(private readonly baseUrl: string) {
    if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(baseUrl)) throw new Error("The mock ATS adapter only talks to localhost.");
  }

  supports(applicationUrl: string): boolean {
    return applicationUrl.startsWith(this.baseUrl);
  }

  async submit(pkg: SubmissionPackage): Promise<SubmissionReceipt> {
    const res = await fetch(`${this.baseUrl}/v1/applications`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        job_id: pkg.jobRef,
        first_name: pkg.applicant.firstName,
        last_name: pkg.applicant.lastName,
        email: pkg.applicant.email,
        phone: pkg.applicant.phone,
        resume_pdf_base64: pkg.resumePdf.toString("base64"),
        cover_letter_pdf_base64: pkg.coverLetterPdf?.toString("base64") ?? null,
        answers: pkg.answers,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json()) as { reference?: string; error?: string };
    if (!res.ok || !body.reference) throw new Error(`Sandbox rejected the submission: ${body.error ?? res.status}`);
    return { reference: body.reference, receivedAt: new Date().toISOString(), raw: body };
  }
}

/** Real, authorized submission adapters. Empty by design in Phase 2. */
export const REAL_SUBMISSION_ADAPTERS: readonly SubmissionAdapter[] = [];
