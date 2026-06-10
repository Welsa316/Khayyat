import { defineStore } from "pinia";
import type {
  ApplicationDto,
  JsonResume,
  MatchReport,
  ScreeningAnswer,
  TailorChunkEvent,
  TailorDoneEvent,
  TailorErrorEvent,
  TailorMetaEvent,
  TailorPart,
  TailorPartDoneEvent,
  TailorPartErrorEvent,
  TailorPartRetryEvent,
  TailorPartStartEvent,
} from "@khayyat/shared";
import { api, ApiError } from "../lib/api";
import { postSse } from "../lib/sse";

export type PartStatus = "idle" | "pending" | "generating" | "retrying" | "done" | "error";

interface PartState {
  status: PartStatus;
  buffer: string;
  error: string | null;
}

interface TailorState {
  profileId: string;
  jobId: string;
  questionsText: string;
  selectedParts: TailorPart[];
  generating: boolean;
  applicationId: string | null;
  model: string | null;
  parts: Record<TailorPart, PartState>;
  resume: JsonResume | null;
  coverLetter: string;
  answers: ScreeningAnswer[];
  match: MatchReport | null;
  globalError: string | null;
  saving: boolean;
  savedAt: number | null;
}

const PART_KEYS: TailorPart[] = ["resume", "coverLetter", "answers", "match"];

function freshPartState(): PartState {
  return { status: "idle", buffer: "", error: null };
}

function freshParts(): Record<TailorPart, PartState> {
  return {
    resume: freshPartState(),
    coverLetter: freshPartState(),
    answers: freshPartState(),
    match: freshPartState(),
  };
}

let abortController: AbortController | null = null;

export const useTailorStore = defineStore("tailor", {
  state: (): TailorState => ({
    profileId: "",
    jobId: "",
    questionsText: "",
    selectedParts: [...PART_KEYS],
    generating: false,
    applicationId: null,
    model: null,
    parts: freshParts(),
    resume: null,
    coverLetter: "",
    answers: [],
    match: null,
    globalError: null,
    saving: false,
    savedAt: null,
  }),
  getters: {
    questions: (state) =>
      state.questionsText
        .split("\n")
        .map((q) => q.trim())
        .filter(Boolean),
    hasAnyOutput: (state) =>
      state.resume !== null ||
      state.coverLetter.length > 0 ||
      state.answers.length > 0 ||
      state.match !== null,
  },
  actions: {
    reset() {
      this.applicationId = null;
      this.model = null;
      this.parts = freshParts();
      this.resume = null;
      this.coverLetter = "";
      this.answers = [];
      this.match = null;
      this.globalError = null;
      this.savedAt = null;
    },
    /** Load an existing application into the workspace (from the tracker). */
    loadApplication(app: ApplicationDto) {
      this.reset();
      this.applicationId = app.id;
      this.profileId = app.profileId;
      this.jobId = app.jobDescriptionId;
      this.model = app.modelUsed;
      this.resume = app.tailoredResume;
      this.coverLetter = app.coverLetter ?? "";
      this.answers = app.screeningAnswers ?? [];
      this.match = app.matchReport;
      this.questionsText = (app.screeningAnswers ?? []).map((a) => a.question).join("\n");
      for (const part of PART_KEYS) {
        const hasContent =
          (part === "resume" && this.resume) ||
          (part === "coverLetter" && this.coverLetter) ||
          (part === "answers" && this.answers.length) ||
          (part === "match" && this.match);
        if (hasContent) this.parts[part].status = "done";
      }
    },
    stop() {
      abortController?.abort();
      abortController = null;
      this.generating = false;
      for (const part of PART_KEYS) {
        if (this.parts[part].status === "generating" || this.parts[part].status === "pending") {
          this.parts[part] = freshPartState();
        }
      }
    },
    async generate(partsOverride?: TailorPart[]) {
      if (!this.profileId || !this.jobId || this.generating) return;
      const parts = partsOverride ?? this.selectedParts;
      if (parts.length === 0) return;

      this.globalError = null;
      this.generating = true;
      for (const part of parts) {
        this.parts[part] = { status: "pending", buffer: "", error: null };
      }

      // A stray previous stream (rapid generate→generate) must not keep
      // writing into the fresh part buffers.
      abortController?.abort();
      abortController = new AbortController();
      const thisRun = abortController;
      try {
        await postSse(
          "/tailor",
          {
            profileId: this.profileId,
            jobId: this.jobId,
            parts,
            questions: this.questions,
            applicationId: this.applicationId ?? undefined,
          },
          (event) => {
            if (!thisRun.signal.aborted) this.handleEvent(event.event, event.data);
          },
          thisRun.signal,
        );
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          this.globalError =
            err instanceof ApiError ? err.message : "Generation failed — is Ollama running?";
        }
      } finally {
        this.generating = false;
        if (abortController === thisRun) abortController = null;
        for (const part of PART_KEYS) {
          if (this.parts[part].status === "pending" || this.parts[part].status === "generating") {
            this.parts[part].status = "idle";
          }
        }
      }
    },
    handleEvent(name: string, data: unknown) {
      switch (name) {
        case "meta": {
          const meta = data as TailorMetaEvent;
          this.applicationId = meta.applicationId;
          this.model = meta.model;
          // Parts the server skipped (e.g. answers without questions) go back to idle.
          for (const part of PART_KEYS) {
            if (this.parts[part].status === "pending" && !meta.parts.includes(part)) {
              this.parts[part].status = "idle";
            }
          }
          break;
        }
        case "part-start": {
          const { part } = data as TailorPartStartEvent;
          this.parts[part] = { status: "generating", buffer: "", error: null };
          break;
        }
        case "chunk": {
          const { part, text } = data as TailorChunkEvent;
          const state = this.parts[part];
          state.buffer += text;
          if (state.buffer.length > 12000) state.buffer = state.buffer.slice(-12000);
          if (part === "coverLetter") this.coverLetter = state.buffer;
          break;
        }
        case "part-retry": {
          const { part } = data as TailorPartRetryEvent;
          this.parts[part].status = "retrying";
          this.parts[part].buffer = "";
          break;
        }
        case "part-done": {
          const { part, content } = data as TailorPartDoneEvent;
          this.parts[part].status = "done";
          this.parts[part].buffer = "";
          if (part === "resume") this.resume = content as JsonResume;
          if (part === "coverLetter") this.coverLetter = content as string;
          if (part === "answers") this.answers = content as ScreeningAnswer[];
          if (part === "match") this.match = content as MatchReport;
          break;
        }
        case "part-error": {
          const { part, message } = data as TailorPartErrorEvent;
          this.parts[part].status = "error";
          this.parts[part].error = message;
          break;
        }
        case "done": {
          const { applicationId } = data as TailorDoneEvent;
          this.applicationId = applicationId;
          break;
        }
        case "error": {
          const { message } = data as TailorErrorEvent;
          this.globalError = message;
          break;
        }
      }
    },
    async saveEdits() {
      if (!this.applicationId) return;
      this.saving = true;
      try {
        await api.put(`/applications/${this.applicationId}`, {
          tailoredResume: this.resume,
          coverLetter: this.coverLetter || null,
          screeningAnswers: this.answers.length ? this.answers : null,
        });
        this.savedAt = Date.now();
      } catch (err) {
        this.globalError = err instanceof ApiError ? err.message : "Could not save edits";
      } finally {
        this.saving = false;
      }
    },
  },
});
