import type { TailorPart } from "../schemas/api";

// Server-sent events emitted by POST /api/tailor.

export interface TailorMetaEvent {
  applicationId: string;
  model: string;
  parts: TailorPart[];
}

export interface TailorPartStartEvent {
  part: TailorPart;
}

export interface TailorChunkEvent {
  part: TailorPart;
  text: string;
}

export interface TailorPartRetryEvent {
  part: TailorPart;
}

export interface TailorPartDoneEvent {
  part: TailorPart;
  /** JsonResume | string | ScreeningAnswer[] | MatchReport, by part. */
  content: unknown;
}

export interface TailorPartErrorEvent {
  part: TailorPart;
  message: string;
}

export interface TailorDoneEvent {
  applicationId: string;
}

export interface TailorErrorEvent {
  message: string;
}
