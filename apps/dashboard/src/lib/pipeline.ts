// Display vocabulary for the Phase 2 production line. Values mirror the API's
// enums; tones map each status to one of UiPill's semantic tones.

export type Tone = "neutral" | "ok" | "warn" | "danger" | "accent";

export const ROUTING_LABEL: Record<string, string> = {
  priority: "Priority",
  secondary: "Secondary",
  archive: "Archive",
  rejected: "Rejected",
};

export const ROUTING_TONE: Record<string, Tone> = {
  priority: "ok",
  secondary: "accent",
  archive: "neutral",
  rejected: "danger",
};

const PREPARING = ["qualified", "researching", "generating_documents", "qa_pending", "documents_ready", "queued_for_application", "preparing_application"];

export function applicationTone(status: string): Tone {
  if (status === "needs_human_action" || status === "failed") return "danger";
  if (status === "submission_unverified") return "warn";
  if (status === "ready_for_submission" || status === "submitting") return "accent";
  if (["submitted", "employer_responded", "interview_requested", "offer_received"].includes(status)) return "ok";
  if (PREPARING.includes(status)) return "accent";
  return "neutral";
}

export const APPLICATION_STATUS_LABEL: Record<string, string> = {
  needs_human_action: "Needs you",
  ready_for_submission: "Ready to submit",
  submission_unverified: "Submission unverified",
  qa_pending: "QA pending",
  generating_documents: "Writing documents",
  preparing_application: "Preparing form",
  queued_for_application: "Queued",
  documents_ready: "Documents ready",
  rejected_by_employer: "Rejected by employer",
};

export function statusLabel(status: string): string {
  if (APPLICATION_STATUS_LABEL[status]) return APPLICATION_STATUS_LABEL[status]!;
  const text = status.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const QA_TONE: Record<string, Tone> = {
  passed: "ok",
  pass: "ok",
  failed: "danger",
  fail: "danger",
  pending: "accent",
  superseded: "neutral",
  not_applicable: "neutral",
};

export const SEVERITY_TONE: Record<string, Tone> = { blocker: "danger", major: "warn", minor: "neutral" };
export const SEVERITY_ORDER = ["blocker", "major", "minor"];

export const REQUIREMENT_TONE: Record<string, Tone> = { confirmed: "ok", partial: "accent", unverified: "warn", not_met: "danger" };

export const LEGITIMACY_TONE: Record<string, Tone> = { verified: "ok", likely: "accent", unclear: "warn", concerns: "danger" };

export const FIELD_STATUS_TONE: Record<string, Tone> = { ready: "ok", drafted: "accent", needs_human: "warn", sensitive: "danger", unsupported: "neutral" };

export const FACT_STATUS_TONE: Record<string, Tone> = { confirmed: "ok", inferred: "accent", unverified: "warn" };

export const PRIORITY_RANK: Record<string, number> = { high: 0, normal: 1, low: 2 };

/** Only https links, or a local development host, are rendered as clickable employer links. */
export function isSafeExternalUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]");
  } catch {
    return false;
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export const documentPdf = (id: string, download = false) => `/api/documents/${id}/pdf${download ? "?download=1" : ""}`;
export const documentHtml = (id: string) => `/api/documents/${id}/html`;

export const DOCUMENT_LABEL: Record<string, string> = { resume: "Resume", cover_letter: "Cover letter", interview_prep: "Interview prep" };
export const docLabel = (kind: string) => DOCUMENT_LABEL[kind] ?? statusLabel(kind);
