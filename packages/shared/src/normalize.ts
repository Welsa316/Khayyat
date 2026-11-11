// Pure normalization helpers shared by ingestion, pre-screen and the UI.

const EMPLOYER_SUFFIXES = /\b(incorporated|inc|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|plc|gmbh|pbc)\b\.?/g;

export function normalizeEmployer(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(EMPLOYER_SUFFIXES, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\(.*?\)/g, " ") // "(Remote)", "(Hybrid - NYC)" carry location, not role
    .replace(/\b(sr)\b\.?/g, "senior")
    .replace(/\b(jr)\b\.?/g, "junior")
    .replace(/[^a-z0-9+#]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Location component of the dedupe fingerprint. Remote postings collapse to
 * their remote scope so the same remote req posted under several "locations"
 * dedupes to one job; onsite/hybrid keep city+region.
 */
export function locationKey(input: {
  workplaceType: string;
  remoteScope: string;
  city: string | null;
  region: string | null;
  locationText: string | null;
}): string {
  if (input.workplaceType === "remote") return `remote:${input.remoteScope}`;
  const place = [input.city, input.region].filter(Boolean).join(" ") || input.locationText || "unknown";
  return `${input.workplaceType}:${place.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
}

/** Whole-word, case-insensitive match; multi-word terms may span spaces or hyphens. */
export function containsTerm(text: string, term: string): boolean {
  const escaped = term
    .trim()
    .toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/[\s-]+/g, "[\\s-]+");
  if (!escaped) return false;
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, "i").test(text);
}

/** Annualize a pay figure for floor comparisons (2080 work hours/year). */
export function toAnnual(amount: number, period: "hour" | "year" | "month" | "week"): number {
  switch (period) {
    case "hour":
      return amount * 2080;
    case "week":
      return amount * 52;
    case "month":
      return amount * 12;
    case "year":
      return amount;
  }
}

export function toHourly(amount: number, period: "hour" | "year" | "month" | "week"): number {
  return toAnnual(amount, period) / 2080;
}

export function formatSalary(s: {
  min: number | null;
  max: number | null;
  period: string | null;
  currency?: string | null;
}): string | null {
  if (s.min == null && s.max == null) return null;
  const sym = !s.currency || s.currency === "USD" ? "$" : `${s.currency} `;
  const fmt = (n: number) => (n >= 1000 ? `${sym}${Math.round(n / 1000)}k` : `${sym}${n.toFixed(n % 1 ? 2 : 0)}`);
  const range = s.min != null && s.max != null && s.min !== s.max ? `${fmt(s.min)}–${fmt(s.max)}` : fmt((s.min ?? s.max)!);
  const per = s.period === "hour" ? "/hr" : s.period === "year" ? "/yr" : s.period ? `/${s.period}` : "";
  return `${range}${per}`;
}
