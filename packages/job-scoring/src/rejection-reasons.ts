// Why a job left the funnel, grouped so the counts say what is narrowing it.
// Each rejected job gets exactly one primary reason, so the groups add up to
// the number rejected at that stage.

export const REJECTION_REASONS = {
  outside_category: "Not a role you target",
  seniority: "Too senior or too much experience required",
  clearance: "Security clearance required",
  class_year: "Graduation-year gate",
  location: "Location",
  pay: "Pay below your floor",
  support_queue: "Ticket queue or high-contact support",
  internship: "Internship",
  stale: "Posting too old",
  skip_list: "Employer on your skip list",
  other: "Other",
} as const;
export type RejectionReason = keyof typeof REJECTION_REASONS;

/**
 * The prescreen writes its rejections first, in a fixed vocabulary, followed
 * by informational notes; the first entry is the primary reason.
 */
export function prescreenRejectionReason(reasons: readonly string[]): RejectionReason {
  const r = (reasons[0] ?? "").toLowerCase();
  if (r.startsWith("title outside every enabled category") || r.startsWith("non-technical role scope")) return "outside_category";
  if (r.includes("skip list")) return "skip_list";
  if (r.startsWith("level/scope excluded")) return "seniority";
  if (r.startsWith("class-year")) return "class_year";
  if (r === "internship") return "internship";
  if (r === "outside the us" || r.startsWith("local category but not in the metro")) return "location";
  if (r.startsWith("stale:")) return "stale";
  if (r.startsWith("pay $") || r.startsWith("out-of-state at $")) return "pay";
  return "other";
}

// Checked in priority order: a mechanical-engineering role that also wants
// five years is "not a role you target"; a senior role that also needs a
// clearance is "too senior".
const TRIAGE_RULES: [RejectionReason, RegExp][] = [
  ["class_year", /class[- ]year|graduation[- ](class|year|date)|graduating (in|between|by)|class of 20\d\d|completed between/i],
  [
    "outside_category",
    /\bnot (a |an )?(software|technical|it\b|engineering|web)|isn't (a |an )?(software|technical)|not in the .{0,40}(scope|focus|categor)|outside the .{0,40}(scope|focus|categor)|(mechanical|aerospace|electrical|hardware|propulsion|civil) (engineering|design|role)|\b(sales|marketing|recruiting|administrative|facilities|space[- ]planning|finance|legal|accounting) (role|operations|internship|support)|non-technical|rather than (it|software|web|a technical)/i,
  ],
  ["seniority", /\b\d+(\.\d+)?\s*(\+|-\s*\d+\+?)?\s*(years?|yrs?)\b|\b\d+\s*months\b|\bsenior\b|\bstaff\b|\bprincipal\b|mid[- ](level|to[- ]senior)|experienced hire|(team|technical) leadership|people[- ]manager|supervisory|manages /i],
  ["clearance", /clearance|ts\s*\/{1,2}\s*sci|polygraph|\bsecret\b/i],
  ["support_queue", /help ?desk|ticket|customer[- ]facing|interaction load|phone and email|call[- ]center|very_high/i],
  ["internship", /\binternship\b/i],
  ["location", /outside the us|onsite|on-site|in[- ]person|relocat|not remote|hybrid|based in/i],
  ["pay", /below (the |your )?(pay |hourly )?floor|pay (is )?(too low|below)/i],
];

/** The triage agent's reason is free text; classify it by what it says. */
export function triageRejectionReason(reason: string): RejectionReason {
  for (const [key, re] of TRIAGE_RULES) if (re.test(reason)) return key;
  return "other";
}
