import type { Salary } from "@ra/shared";

// Conservative field parsers: when a value is not clearly stated, return null
// or "unknown" and let the recruiter agent read the full posting.

const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan",
  MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee",
  TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin",
  WY: "Wyoming", DC: "District of Columbia",
};
const STATE_BY_NAME = new Map(Object.entries(US_STATES).map(([code, name]) => [name.toLowerCase(), code]));
const US_WORDS = /\b(us|u\.s\.?|usa|united states|north america|nationwide|anywhere in the us)\b/i;
const NON_US = /\b(canada|toronto|vancouver|montreal|united kingdom|uk|london|ireland|dublin|germany|berlin|india|bangalore|bengaluru|hyderabad|pune|mexico|brazil|australia|sydney|singapore|japan|tokyo|france|paris|netherlands|amsterdam|spain|poland|philippines|israel|tel aviv|argentina|colombia|emea|apac|latam|europe)\b/i;

export interface ParsedLocation {
  workplaceType: "remote" | "hybrid" | "onsite" | "unknown";
  remoteScope: "us" | "us_restricted" | "global" | "non_us" | "not_remote" | "unknown";
  remoteRestrictions: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
}

export function parseLocation(text: string | null, hint?: { workplace?: string | null; isRemote?: boolean | null; country?: string | null }): ParsedLocation {
  const t = (text ?? "").trim();
  let workplaceType: ParsedLocation["workplaceType"] = "unknown";
  const h = (hint?.workplace ?? "").toLowerCase();
  if (h.includes("hybrid")) workplaceType = "hybrid";
  else if (h.includes("remote")) workplaceType = "remote";
  else if (h.includes("onsite") || h.includes("on-site") || h === "in_office") workplaceType = "onsite";
  else if (/hybrid/i.test(t)) workplaceType = "hybrid";
  else if (/\bremote\b|work from home|\bwfh\b|anywhere/i.test(t) || hint?.isRemote) workplaceType = "remote";
  else if (t) workplaceType = "onsite";

  const cityState = /([A-Za-z][A-Za-z .'-]+?),\s*([A-Z]{2})\b/.exec(t);
  let city: string | null = null;
  let region: string | null = null;
  if (cityState && US_STATES[cityState[2]!]) {
    city = cityState[1]!.replace(/^(remote|hybrid|onsite)\s*[-–:(]\s*/i, "").trim();
    region = cityState[2]!;
  } else {
    for (const [name, code] of STATE_BY_NAME) {
      if (new RegExp(`\\b${name}\\b`, "i").test(t)) {
        region = code;
        break;
      }
    }
  }
  const hintCountry = hint?.country?.toUpperCase() ?? null;
  const country = hintCountry ?? (US_WORDS.test(t) || region ? "US" : NON_US.exec(t)?.[0] ?? null);

  let remoteScope: ParsedLocation["remoteScope"] = workplaceType === "onsite" ? "not_remote" : "unknown";
  let remoteRestrictions: string | null = null;
  if (workplaceType === "remote") {
    if (country && country !== "US" && !US_WORDS.test(t)) remoteScope = "non_us";
    else if (NON_US.test(t) && !US_WORDS.test(t)) remoteScope = "non_us";
    else if (region && !US_WORDS.test(t)) {
      remoteScope = "us_restricted";
      remoteRestrictions = t;
    } else if (US_WORDS.test(t) || country === "US") remoteScope = "us";
  }
  return { workplaceType, remoteScope, remoteRestrictions, city, region, country };
}

const AMOUNT = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*([kK])?`;
const RANGE = new RegExp(String.raw`\$\s?${AMOUNT}\s*(?:-|–|—|to)\s*\$?\s?${AMOUNT}`);
const SINGLE = new RegExp(String.raw`\$\s?${AMOUNT}\s*(?:\/|per\s+)(hour|hr|year|yr|annum|annually)`, "i");

function amount(digits: string, k?: string): number {
  return Number(digits.replace(/,/g, "")) * (k ? 1000 : 1);
}

function inferPeriod(value: number, context: string): Salary["period"] {
  if (/per hour|\/\s?hr|\/\s?hour|hourly/i.test(context)) return "hour";
  if (/per year|\/\s?yr|\/\s?year|annual|annum|salary/i.test(context)) return value >= 1000 ? "year" : null;
  if (value >= 7 && value <= 200) return "hour";
  if (value >= 15_000 && value <= 1_000_000) return "year";
  return null;
}

/** Find a printed pay range in posting text, e.g. "$70,000 – $95,000" or "$25/hr". */
export function parseSalaryFromText(text: string): Salary | null {
  const range = RANGE.exec(text);
  if (range) {
    const min = amount(range[1]!, range[2]);
    const max = amount(range[3]!, range[4] ?? range[2]);
    const context = text.slice(Math.max(0, range.index - 80), range.index + range[0].length + 40);
    const period = inferPeriod(max, context);
    if (period && min <= max && min > 0) {
      return { min, max, currency: "USD", period, text: range[0].replace(/\s+/g, " ") };
    }
  }
  const single = SINGLE.exec(text);
  if (single) {
    const value = amount(single[1]!, single[2]);
    const unit = single[3]!.toLowerCase();
    const period = unit.startsWith("h") ? "hour" : "year";
    return { min: value, max: value, currency: "USD", period, text: single[0] };
  }
  return null;
}
