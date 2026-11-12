import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runAgent, type ClaudeRuntimeOptions } from "@ra/agent-runtime";
import { getAgentForTask } from "@ra/agents";
import { deterministicQa, passesDeterministicGate, renderCoverLetterHtml, renderResumeHtml, RESUME_FIT_LEVELS } from "@ra/document-engine";
import {
  browserTaskInputSchema,
  emailSyncTaskInputSchema,
  submissionTaskInputSchema,
  coverLetterInputSchema,
  preparationTaskHydratedSchema,
  qaTaskInputSchema,
  researchTaskInputSchema,
  resumeInputSchema,
  type AnswerDraftOutput,
  type ClaimedTask,
  type CoverLetterContent,
  type ExecutionReport,
  type FailureKind,
  type QaInput,
  type QaOutput,
  type ResumeContent,
  type ScoutingOutput,
} from "@ra/shared";
import type { ApiClient } from "./api-client.js";
import { prepareInBrowser } from "./applications/browser-prep.js";
import { submitInBrowser } from "./applications/submit.js";
import { syncGmail } from "./email/gmail.js";
import { buildPlan, inspectForm } from "./applications/form.js";
import { discoveryTaskInputSchema, runDiscovery } from "./discovery/run-discovery.js";
import { renderPdf } from "./documents/render-pdf.js";
import { fetchPages } from "./research/fetch-pages.js";
import { detectAts } from "./scouting/detect-ats.js";

// One handler per task kind. A handler wraps the agent call (if any) with the
// deterministic work around it, so the API receives a complete, checkable
// result: rendered PDFs with their extracted text, fetched pages with their
// fetch log, a form plan with every field's source.

export type HandlerResult =
  | { ok: true; execution: ExecutionReport; output: unknown }
  | { ok: false; execution: ExecutionReport; failureKind: FailureKind; message: string; retryAt: string | null; limitScope: string | null };

export interface HandlerContext {
  api: ApiClient;
  runtime: ClaudeRuntimeOptions;
  log: (msg: string) => void;
  signal: AbortSignal;
}

export function deterministicExecution(startedAt: Date, resultExcerpt: string | null): ExecutionReport {
  const finished = new Date();
  return {
    executor: "deterministic", modelRequested: null, modelsUsed: [], authSource: null, sessionId: null,
    startedAt: startedAt.toISOString(), finishedAt: finished.toISOString(), durationMs: finished.getTime() - startedAt.getTime(),
    numTurns: null, inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheCreationTokens: null,
    notionalCostUsd: null, exitCode: 0, resultExcerpt,
  };
}

async function agent<O>(task: ClaimedTask, input: unknown, ctx: HandlerContext) {
  if (!task.agent) throw new Error(`task ${task.kind} has no agent configuration`);
  return runAgent<unknown, O>(getAgentForTask(task.kind, task.agent.key), task.agent, input, ctx.runtime, ctx.signal);
}

const PACKAGE_DIR = process.env.RA_PACKAGE_DIR ?? path.join(os.homedir(), "Library/Application Support/recruitment-agency/packages");

export async function runTask(task: ClaimedTask, ctx: HandlerContext): Promise<HandlerResult> {
  const startedAt = new Date();
  switch (task.kind) {
    case "discovery_fetch": {
      const output = await runDiscovery(discoveryTaskInputSchema.parse(task.input), ctx.log, ctx.signal);
      const ok = output.sources.filter((s) => s.status === "ok").length;
      return { ok: true, execution: deterministicExecution(startedAt, `${ok}/${output.sources.length} sources fetched, ${output.postings.length} postings in a category`), output };
    }

    case "employer_scouting": {
      const r = await agent<ScoutingOutput>(task, task.input, ctx);
      if (!r.ok) return r;
      const suggestions = [];
      for (const s of r.output.suggestions) {
        suggestions.push({ ...s, detection: await detectAts(s) });
      }
      ctx.log(`  scouting: ${suggestions.filter((s) => s.detection.verified).length}/${suggestions.length} suggestion(s) verified`);
      return { ok: true, execution: r.execution, output: { suggestions } };
    }

    case "employer_research": {
      const input = researchTaskInputSchema.parse(task.input);
      const fetched = await fetchPages(input.urls, ctx.signal);
      ctx.log(`  research: fetched ${fetched.pages.length}/${input.urls.length} page(s)`);
      const r = await agent(task, { ...input.agentInput, pages: fetched.pages }, ctx);
      if (!r.ok) return r;
      return { ok: true, execution: r.execution, output: { research: r.output, pagesFetched: fetched.log } };
    }

    case "resume_generation": {
      const input = resumeInputSchema.parse(task.input);
      const r = await agent<ResumeContent>(task, input, ctx);
      if (!r.ok) return r;
      // Tighten type and margins step by step (within readable limits) until it fits one page.
      let rendered = await renderPdf(renderResumeHtml(input.contact, r.output, 0));
      for (let fit = 1; rendered.pageCount > 1 && fit < RESUME_FIT_LEVELS.length; fit++) {
        rendered = await renderPdf(renderResumeHtml(input.contact, r.output, fit));
      }
      ctx.log(`  resume rendered: ${rendered.pageCount} page(s), ${rendered.extractedText.length} characters extractable`);
      return { ok: true, execution: r.execution, output: { content: r.output, rendered } };
    }

    case "cover_letter_generation": {
      const input = coverLetterInputSchema.parse(task.input);
      const r = await agent<CoverLetterContent>(task, input, ctx);
      if (!r.ok) return r;
      const rendered =
        r.output.needed && r.output.letter
          ? await renderPdf(renderCoverLetterHtml(input.contact, { title: input.job.title, employer: input.job.employer }, r.output.letter, new Date()))
          : null;
      return { ok: true, execution: r.execution, output: { content: r.output, rendered } };
    }

    case "document_qa": {
      const input = qaTaskInputSchema.parse(task.input);
      const deterministicFindings = deterministicQa({
        job: { title: input.job.title, employer: input.job.employer },
        contact: input.contact,
        resume: input.resume,
        coverLetter: input.coverLetter,
        facts: input.facts,
        otherEmployers: input.otherEmployers,
      });
      // The Opus review only runs on packages the deterministic checks pass.
      if (!passesDeterministicGate(deterministicFindings)) {
        ctx.log(`  QA: ${deterministicFindings.filter((f) => f.severity === "blocker").length} deterministic blocker(s); review skipped`);
        return { ok: true, execution: deterministicExecution(startedAt, "deterministic QA failed"), output: { deterministicFindings, review: null, reviewerModel: null } };
      }
      const cited = new Set([
        ...collectKeys(input.resume.content),
        ...(input.coverLetter?.content.letter?.paragraphs.flatMap((p) => p.factKeys) ?? []),
      ]);
      const qaInput: QaInput = {
        applicationId: input.applicationId,
        job: input.job,
        contact: input.contact,
        resume: input.resume,
        coverLetter: input.coverLetter,
        citedFacts: input.facts.filter((f) => cited.has(f.key)).map((f) => ({ key: f.key, category: "", subject: null, statement: f.statement, periodText: f.periodText })),
        prohibitedClaims: input.prohibitedClaims,
        deterministicFindings,
      };
      const r = await agent<QaOutput>(task, qaInput, ctx);
      if (!r.ok) return r;
      return { ok: true, execution: r.execution, output: { deterministicFindings, review: r.output, reviewerModel: r.execution.modelsUsed.join(", ") || task.agent?.model || null } };
    }

    case "application_preparation": {
      const input = preparationTaskHydratedSchema.parse(task.input);
      const inspection = await inspectForm(input.posting, input.applicationUrl, ctx.signal);
      const { plan, open } = buildPlan(inspection, { facts: input.answerFacts, documents: input.documents });
      ctx.log(`  form: ${inspection.note} ${plan.fields.length - open.length} mapped, ${open.length} open`);
      if (open.length === 0) return { ok: true, execution: deterministicExecution(startedAt, inspection.note), output: { plan, drafted: 0 } };
      const r = await agent<AnswerDraftOutput>(
        task,
        { ...input.draftInput, questions: open.map((q) => ({ id: q.id, label: q.label, type: q.type, options: q.options, required: q.required })) },
        ctx,
      );
      if (!r.ok) return r;
      const known = new Set(input.draftInput.facts.map((f) => f.key));
      let drafted = 0;
      for (const a of r.output.answers) {
        const field = plan.fields.find((f) => f.id === a.id);
        if (!field) continue;
        const validOption = field.options.length === 0 || (a.value != null && field.options.includes(a.value));
        const cited = a.factKeys.length > 0 && a.factKeys.every((k) => known.has(k));
        if (a.disposition === "answered" && a.value && validOption && cited) {
          Object.assign(field, { status: "drafted", value: a.value, factKeys: a.factKeys, answerSource: "drafted", note: a.reason });
          drafted += 1;
        } else {
          Object.assign(field, {
            status: "needs_human",
            value: null,
            factKeys: [],
            answerSource: "human",
            note: a.disposition === "human" ? a.reason : `Draft rejected (${!validOption ? "not an offered option" : "no verified fact cited"}): ${a.reason}`,
          });
        }
      }
      return { ok: true, execution: r.execution, output: { plan, drafted } };
    }

    case "browser_submission": {
      const input = submissionTaskInputSchema.parse(task.input);
      const dir = path.join(PACKAGE_DIR, input.applicationId);
      await mkdir(dir, { recursive: true });
      const files = new Map<string, string>();
      for (const doc of input.documents) {
        const file = path.join(dir, doc.fileName);
        await writeFile(file, await ctx.api.documentPdf(doc.documentId));
        files.set(doc.documentId, file);
      }
      ctx.log(`  submission authorized: ${input.policyReason}`);
      const result = await submitInBrowser(input, files, ctx.signal);
      if (result.screenshotPngBase64 && result.screenshotPngBase64.length > 1_500_000) result.screenshotPngBase64 = null;
      ctx.log(`  submission: ${result.outcome}${result.referenceCode ? ` (reference ${result.referenceCode})` : ""}`);
      return { ok: true, execution: deterministicExecution(startedAt, `${result.outcome}`), output: result };
    }

    case "email_sync": {
      const input = emailSyncTaskInputSchema.parse(task.input);
      const output = await syncGmail(input.query, input.maxMessages, ctx.signal);
      ctx.log(`  email: ${output.note}`);
      return { ok: true, execution: deterministicExecution(startedAt, output.note), output };
    }

    case "browser_preparation": {
      const input = browserTaskInputSchema.parse(task.input);
      const dir = path.join(PACKAGE_DIR, input.applicationId);
      await mkdir(dir, { recursive: true });
      const files = new Map<string, string>();
      for (const doc of input.documents) {
        const file = path.join(dir, doc.fileName);
        await writeFile(file, await ctx.api.documentPdf(doc.documentId));
        files.set(doc.documentId, file);
      }
      const result = await prepareInBrowser(input, { files, signal: ctx.signal });
      if (result.screenshotPngBase64 && result.screenshotPngBase64.length > 1_500_000) result.screenshotPngBase64 = null;
      ctx.log(`  browser: ${result.outcome}${result.blocker ? ` (${result.blocker.kind})` : ""}; ${result.filled.length} filled, ${result.uploaded.length} attached, ${result.skipped.length} skipped`);
      return { ok: true, execution: deterministicExecution(startedAt, `${result.outcome}: ${result.lastCompletedStep}`), output: result };
    }

    default: {
      const r = await agent(task, task.input, ctx);
      if (!r.ok) return r;
      return { ok: true, execution: r.execution, output: r.output };
    }
  }
}

function collectKeys(r: ResumeContent): string[] {
  return [
    ...(r.summary?.factKeys ?? []),
    ...r.skills.flatMap((s) => s.factKeys),
    ...r.experience.flatMap((e) => [...e.factKeys, ...e.bullets.flatMap((b) => b.factKeys)]),
    ...r.projects.flatMap((p) => [...p.factKeys, ...p.bullets.flatMap((b) => b.factKeys)]),
    ...r.education.flatMap((e) => e.factKeys),
  ];
}
