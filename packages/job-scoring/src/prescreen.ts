import { containsTerm, normalizeEmployer, toAnnual, toHourly, type CanonicalPosting, type PrescreenResult } from "@ra/shared";

// Deterministic pre-screen: runs on every discovered posting before any model
// is involved, so obvious misses never cost subscription usage. Rules mirror
// Walid's own preferences; anything ambiguous is passed through to the
// recruiter agent rather than guessed here.

export interface CategoryRules {
  key: string;
  enabled: boolean;
  localOnly: boolean;
  includePatterns: string[];
  excludePatterns: string[];
  minHourlyRate: number | null;
  minHourlyRateWithMedical: number | null;
  lightPresenceRelocationFloor: number | null;
  fullRelocationFloor: number | null;
  sortOrder: number;
}

export interface PrescreenConfig {
  categories: CategoryRules[];
  exclusions: { pattern: string; kind: string }[];
  metroPlaces: string[];
  homeRegion: { code: string; name: string };
  freshnessDays: number;
  now: string;
}

/** Role scope is technical-only (APPLICATION-PREFERENCES.md, "Role scope"). */
export const ROLE_SCOPE_EXCLUSIONS = [
  "front desk", "receptionist", "concierge", "greeter", "administrative assistant", "office assistant",
  "clerk", "cashier", "teller", "retail", "sales associate", "customer service representative",
  "call center", "barista", "cook", "server", "warehouse", "fulfillment", "courier", "delivery driver",
  "security officer", "security guard", "tutor", "teacher", "nurse", "medical assistant", "caregiver",
  "janitor", "housekeeping",
];

export type LocationClass =
  | "local"
  | "home_region_other"
  | "us_remote"
  | "remote_restricted"
  | "remote_non_us"
  | "out_of_region"
  | "non_us"
  | "unknown";

const NON_US_HINTS = [
  "canada", "toronto", "vancouver", "montreal", "united kingdom", "uk", "london", "ireland", "dublin",
  "germany", "berlin", "india", "bangalore", "bengaluru", "hyderabad", "pune", "mexico", "brazil",
  "australia", "sydney", "singapore", "japan", "tokyo", "france", "paris", "netherlands", "amsterdam",
  "spain", "poland", "philippines", "israel", "tel aviv", "argentina", "colombia", "emea", "apac", "latam",
];

export function classifyLocation(p: CanonicalPosting, cfg: Pick<PrescreenConfig, "metroPlaces" | "homeRegion">): LocationClass {
  if (p.workplaceType === "remote") {
    if (p.remoteScope === "non_us") return "remote_non_us";
    if (p.remoteScope === "us_restricted") return "remote_restricted";
    return "us_remote";
  }
  const text = [p.locationText, p.city, p.region, p.country].filter(Boolean).join(" | ");
  if (!text.trim()) return "unknown";
  if (cfg.metroPlaces.some((place) => containsTerm(text, place))) return "local";
  if (containsTerm(text, cfg.homeRegion.name) || (p.region && p.region.toUpperCase() === cfg.homeRegion.code)) {
    return "home_region_other";
  }
  if (p.country && !/^(us|usa|united states)/i.test(p.country)) return "non_us";
  if (NON_US_HINTS.some((hint) => containsTerm(text, hint))) return "non_us";
  return "out_of_region";
}

/** Whether a title could belong to any enabled category (used to decide which pages are worth fetching). */
export function titleFitsACategory(title: string, cfg: Pick<PrescreenConfig, "categories">): boolean {
  return pickCategory(title, cfg.categories.filter((c) => c.enabled)) !== null;
}

function pickCategory(title: string, categories: CategoryRules[]): { category: CategoryRules; term: string } | null {
  let best: { category: CategoryRules; term: string } | null = null;
  for (const category of categories) {
    for (const term of category.includePatterns) {
      if (!containsTerm(title, term)) continue;
      // The most specific (longest) matching term wins; ties go to sort order.
      if (!best || term.length > best.term.length || (term.length === best.term.length && category.sortOrder < best.category.sortOrder)) {
        best = { category, term };
      }
    }
  }
  return best;
}

const CLASS_YEAR_GATE = /\b(class of|graduat\w*|grad|summer|fall|spring|winter|intern\w*|co-?op)\b[^a-z0-9]*(?:\w+\s+){0,2}(20(2[7-9]|3\d))\b|\b(20(2[7-9]|3\d))\b\s*(new grad|graduate|grads|intern\w*|summer|fall|spring)/i;

export function prescreen(p: CanonicalPosting, cfg: PrescreenConfig): PrescreenResult {
  const reasons: string[] = [];
  const reject: string[] = [];
  const enabled = cfg.categories.filter((c) => c.enabled);
  const location = classifyLocation(p, cfg);

  // 1. Category by title. Local technical roles get the local standard.
  const localCategory = enabled.find((c) => c.localOnly);
  const functional = enabled.filter((c) => !c.localOnly);
  let match =
    location === "local" && localCategory ? pickCategory(p.title, [localCategory]) : null;
  match ??= pickCategory(p.title, functional);
  if (!match) {
    return { categoryKey: null, score: 0, passed: false, reasons: ["Title outside every enabled category"] };
  }
  const category = match.category;
  reasons.push(`category ${category.key} (matched "${match.term}")`);

  // 2. Hard scope rules.
  const employer = normalizeEmployer(p.employerName);
  const excluded = cfg.exclusions.find((e) => containsTerm(employer, e.pattern));
  if (excluded) reject.push(`${excluded.kind.replace("_", " ")}: ${p.employerName} is on the skip list`);
  const scope = ROLE_SCOPE_EXCLUSIONS.find((term) => containsTerm(p.title, term));
  if (scope) reject.push(`non-technical role scope ("${scope}")`);
  const level = category.excludePatterns.find((term) => containsTerm(p.title, term));
  if (level) reject.push(`level/scope excluded for ${category.key} ("${level}")`);
  if (CLASS_YEAR_GATE.test(p.title)) reject.push("class-year or season gate in title (graduated May 2026)");
  if (p.employmentType === "internship") reject.push("internship");

  // 3. Location.
  if (location === "remote_non_us" || location === "non_us") reject.push("outside the US");
  if (category.localOnly && location !== "local") reject.push("local category but not in the metro");

  // 4. Freshness.
  const posted = p.postedAt ? new Date(p.postedAt) : null;
  const ageDays = posted ? (new Date(cfg.now).getTime() - posted.getTime()) / 86_400_000 : null;
  if (ageDays !== null && ageDays > cfg.freshnessDays) reject.push(`stale: posted ${Math.floor(ageDays)} days ago`);

  // 5. Compensation floors, only when pay is actually listed.
  const salary = p.salary;
  const top = salary?.max ?? salary?.min ?? null;
  let payNote: "meets" | "medical_only" | null = null;
  if (salary && top != null && salary.period) {
    const hourly = toHourly(top, salary.period);
    const annual = toAnnual(top, salary.period);
    const absoluteFloor = category.minHourlyRateWithMedical ?? category.minHourlyRate;
    if (absoluteFloor != null && hourly < absoluteFloor) {
      reject.push(`pay $${hourly.toFixed(2)}/hr is under the $${absoluteFloor}/hr floor even with medical`);
    } else if (category.minHourlyRate != null && hourly < category.minHourlyRate) {
      payNote = "medical_only";
      reasons.push(`below the $${category.minHourlyRate}/hr floor — qualifies only with confirmed medical`);
    } else {
      payNote = "meets";
    }
    if (location === "out_of_region" && category.lightPresenceRelocationFloor != null && annual < category.lightPresenceRelocationFloor) {
      reject.push(`out-of-state at $${Math.round(annual / 1000)}k is under the $${Math.round(category.lightPresenceRelocationFloor / 1000)}k presence floor`);
    } else if (location === "out_of_region" && category.fullRelocationFloor != null && annual < category.fullRelocationFloor) {
      reasons.push(`only acceptable as light presence (under the $${Math.round(category.fullRelocationFloor / 1000)}k relocation floor)`);
    }
  } else if (location === "out_of_region") {
    reasons.push("out-of-state with unlisted pay — relocation floor unverifiable");
  }

  // 6. Priority score (orders triage/evaluation; never a qualification verdict).
  let score = 50;
  score += { local: 25, home_region_other: 5, us_remote: 15, remote_restricted: 5, out_of_region: -15, unknown: -5, remote_non_us: -30, non_us: -30 }[location];
  if (salary) score += 5;
  // A very high band signals a senior role whatever the title says.
  const bottom = salary?.min ?? salary?.max ?? null;
  if (salary?.period && bottom != null && toAnnual(bottom, salary.period) >= 150_000) {
    score -= 15;
    reasons.push("pay band suggests a senior-level role");
  }
  if (payNote === "meets") score += 10;
  if (payNote === "medical_only") score -= 10;
  score += { full_time: 5, part_time: 0, contract: -10, temporary: -10, internship: -20, unknown: 0 }[p.employmentType];
  if (ageDays !== null) score += ageDays <= 7 ? 10 : ageDays <= 14 ? 5 : 0;
  if (category.localOnly) score += 5;
  reasons.push(`location ${location.replace(/_/g, " ")}`);

  return {
    categoryKey: category.key,
    score: Math.max(0, Math.min(100, score)),
    passed: reject.length === 0,
    reasons: [...reject, ...reasons],
  };
}
