import {
  importedResumeSchema,
  matchReportSchema,
  type JsonResume,
  type ResumeWork,
  type ScreeningAnswer,
  type TailorPart,
  type TailorRequest,
} from "@khayyat/shared";
import { Prisma } from "@prisma/client";
import { prisma } from "../db/client";
import { getProvider } from "../llm";
import type { LLMProvider } from "../llm/provider";
import {
  coverLetterPrompt,
  matchReportPrompt,
  screeningAnswerPrompt,
  tailorResumePrompt,
} from "../llm/prompts";
import { HttpError } from "../middleware/error";
import { getApplication } from "./applicationService";
import { getJob } from "./jobService";
import { generateJson } from "./llmJson";
import { getProfile } from "./profileService";
import { getSettings } from "./settingsService";

export interface TailorEmitter {
  meta(data: { applicationId: string; model: string; parts: TailorPart[] }): void;
  partStart(part: TailorPart): void;
  chunk(part: TailorPart, text: string): void;
  partRetry(part: TailorPart): void;
  partDone(part: TailorPart, content: unknown): void;
  partError(part: TailorPart, message: string): void;
  done(applicationId: string): void;
}

const ALL_PARTS: TailorPart[] = ["resume", "coverLetter", "answers", "match"];

/**
 * The structural no-fabrication guarantee. The model's tailored resume only
 * contributes (a) the order of work entries and (b) rewritten highlight bullets.
 * Everything else — employers, titles, dates, skills, education — is restored
 * verbatim from the master profile. Generated entries that match no real
 * profile entry are dropped; unmatched real entries are appended unchanged.
 */
export function sanitizeTailoredResume(profile: JsonResume, generated: JsonResume): JsonResume {
  const result = JSON.parse(JSON.stringify(profile)) as JsonResume;
  const generatedWork = Array.isArray(generated.work) ? generated.work : [];
  const remaining = [...(result.work ?? [])];
  const ordered: ResumeWork[] = [];
  const allowedNumbers = numbersIn(JSON.stringify(profile));

  for (const candidate of generatedWork) {
    const index = findWorkMatch(remaining, candidate);
    if (index === -1) continue;
    const original = remaining.splice(index, 1)[0];
    if (!original) continue;
    ordered.push({ ...original, highlights: acceptHighlights(original, candidate, allowedNumbers) });
  }

  result.work = [...ordered, ...remaining];
  return result;
}

/**
 * Take the rewritten bullets, but drop any bullet that introduces a number
 * absent from the entire profile — invented metrics are the most damaging
 * fabrication and the most reliably detectable one. Empty result falls back
 * to the original bullets.
 */
function acceptHighlights(
  original: ResumeWork,
  candidate: ResumeWork,
  allowedNumbers: Set<string>,
): string[] | undefined {
  const rewritten = candidate.highlights;
  if (!Array.isArray(rewritten) || rewritten.some((h) => typeof h !== "string")) {
    return original.highlights;
  }
  const kept = rewritten.filter((bullet) =>
    [...numbersIn(bullet)].every((n) => allowedNumbers.has(n)),
  );
  return kept.length > 0 ? kept : original.highlights;
}

function numbersIn(text: string): Set<string> {
  return new Set(text.match(/\d+(?:[.,]\d+)?/g) ?? []);
}

function findWorkMatch(entries: ResumeWork[], candidate: ResumeWork): number {
  const norm = (s: string | undefined) => (s ?? "").trim().toLowerCase();
  let index = entries.findIndex(
    (e) => norm(e.name) === norm(candidate.name) && norm(e.position) === norm(candidate.position),
  );
  if (index === -1 && norm(candidate.name)) {
    index = entries.findIndex((e) => norm(e.name) === norm(candidate.name));
  }
  if (index === -1 && norm(candidate.position)) {
    index = entries.findIndex((e) => norm(e.position) === norm(candidate.position));
  }
  return index;
}

export async function runTailor(
  input: TailorRequest,
  emit: TailorEmitter,
  signal: AbortSignal,
): Promise<void> {
  const [profile, job, settings, llm] = await Promise.all([
    getProfile(input.profileId),
    getJob(input.jobId),
    getSettings(),
    getProvider(),
  ]);

  const model = settings.defaultModel;
  const questions = input.questions ?? [];
  const requested = input.parts ?? ALL_PARTS;
  // Screening answers need questions to answer.
  const parts = requested.filter((part) => part !== "answers" || questions.length > 0);
  if (parts.length === 0) {
    throw new HttpError(400, "Nothing to generate — add screening questions or pick a part.");
  }

  const application = input.applicationId
    ? await getApplication(input.applicationId)
    : await prisma.tailoredApplication.create({
        data: {
          userId: profile.userId,
          profileId: profile.id,
          jobDescriptionId: job.id,
          status: "draft",
          modelUsed: model,
        },
      });

  emit.meta({ applicationId: application.id, model, parts });

  const profileData = profile.data as JsonResume;
  const jobText = job.rawText;

  for (const part of parts) {
    if (signal.aborted) return;
    emit.partStart(part);
    try {
      const content = await generatePart({
        part,
        llm,
        model,
        jobText,
        profileData,
        questions,
        signal,
        onChunk: (text) => emit.chunk(part, text),
        onRetry: () => emit.partRetry(part),
      });
      await persistPart(application.id, part, content, model);
      emit.partDone(part, content);
    } catch (err) {
      if (signal.aborted) return;
      emit.partError(part, err instanceof Error ? err.message : "Generation failed");
    }
  }

  emit.done(application.id);
}

interface GeneratePartOptions {
  part: TailorPart;
  llm: LLMProvider;
  model: string;
  jobText: string;
  profileData: JsonResume;
  questions: string[];
  signal: AbortSignal;
  onChunk: (text: string) => void;
  onRetry: () => void;
}

async function generatePart(opts: GeneratePartOptions): Promise<unknown> {
  const { part, llm, model, jobText, profileData, questions, signal, onChunk, onRetry } = opts;

  switch (part) {
    case "resume": {
      const { system, prompt } = tailorResumePrompt(jobText, profileData);
      const generated = await generateJson({
        llm,
        model,
        system,
        prompt,
        schema: importedResumeSchema,
        temperature: 0.3,
        onChunk,
        onRetry,
        signal,
      });
      return sanitizeTailoredResume(profileData, generated);
    }
    case "coverLetter": {
      const { system, prompt } = coverLetterPrompt(jobText, profileData);
      const letter = await llm.generate({
        model,
        system,
        prompt,
        temperature: 0.6,
        onChunk,
        signal,
      });
      return letter.trim();
    }
    case "answers": {
      // One generation per question — plain text is far more reliable on
      // small local models than a combined JSON array.
      const answers: ScreeningAnswer[] = [];
      for (const question of questions) {
        if (signal.aborted) break;
        const { system, prompt } = screeningAnswerPrompt(jobText, profileData, question);
        const text = await llm.generate({
          model,
          system,
          prompt,
          temperature: 0.4,
          onChunk,
          signal,
        });
        answers.push({ question, answer: text.trim() });
      }
      return answers;
    }
    case "match": {
      const { system, prompt } = matchReportPrompt(jobText, profileData);
      return generateJson({
        llm,
        model,
        system,
        prompt,
        schema: matchReportSchema,
        temperature: 0.1,
        onChunk,
        onRetry,
        signal,
      });
    }
  }
}

async function persistPart(
  applicationId: string,
  part: TailorPart,
  content: unknown,
  model: string,
): Promise<void> {
  const data: Prisma.TailoredApplicationUpdateInput = { modelUsed: model };
  if (part === "resume") data.tailoredResume = content as Prisma.InputJsonValue;
  if (part === "coverLetter") data.coverLetter = content as string;
  if (part === "answers") data.screeningAnswers = content as Prisma.InputJsonValue;
  if (part === "match") data.matchReport = content as Prisma.InputJsonValue;
  await prisma.tailoredApplication.update({ where: { id: applicationId }, data });
}
