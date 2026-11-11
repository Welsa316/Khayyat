import type { CanonicalPosting, Salary } from "@ra/shared";
import { parseLocation, parseSalaryFromText } from "./fields.js";
import { contentHash, htmlToText } from "./text.js";

// Public ATS job-board adapters. Each reads a documented, unauthenticated
// endpoint the employer publishes for exactly this purpose — no logins, no
// scraping of authenticated pages, no anti-bot evasion.

export interface SourceRef {
  sourceId: string;
  adapter: "greenhouse" | "lever" | "ashby";
  boardToken: string;
  displayName: string;
}

export class BoardNotFoundError extends Error {}

const USER_AGENT = "recruitment-agency-worker/0.1 (personal job search; public job-board API)";

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(25_000),
  });
  if (res.status === 404) throw new BoardNotFoundError(`board not found (${url})`);
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.json();
}

function iso(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function employerName(source: SourceRef, fromBoard?: string | null): string {
  return (fromBoard?.trim() || source.displayName.replace(/\s*\(.*\)\s*$/, "")).trim();
}

function finish(p: Omit<CanonicalPosting, "contentHash">): CanonicalPosting {
  return {
    ...p,
    contentHash: contentHash([p.title, p.locationText, p.workplaceType, p.salary, p.descriptionText]),
  };
}

// ---------------------------------------------------------------------------
// Greenhouse: https://developers.greenhouse.io/job-board.html
// ---------------------------------------------------------------------------
interface GreenhouseJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name?: string } | null;
  updated_at?: string;
  first_published?: string | null;
  content?: string;
  company_name?: string;
  departments?: { name: string }[];
}

export async function fetchGreenhouse(source: SourceRef): Promise<CanonicalPosting[]> {
  const data = (await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(source.boardToken)}/jobs?content=true`)) as {
    jobs: GreenhouseJob[];
  };
  return data.jobs.map((job) => {
    const description = htmlToText(job.content ?? "");
    const locationText = job.location?.name ?? null;
    const loc = parseLocation(locationText);
    return finish({
      adapter: "greenhouse",
      sourceJobId: String(job.id),
      sourceUrl: job.absolute_url,
      applyUrl: job.absolute_url,
      employerName: employerName(source, job.company_name),
      title: job.title.trim(),
      department: job.departments?.[0]?.name ?? null,
      locationText,
      ...loc,
      employmentType: /part[- ]time/i.test(job.title) ? "part_time" : /intern/i.test(job.title) ? "internship" : /contract/i.test(job.title) ? "contract" : "unknown",
      salary: parseSalaryFromText(description),
      descriptionText: description,
      postedAt: iso(job.first_published),
      sourceUpdatedAt: iso(job.updated_at),
    });
  });
}

// ---------------------------------------------------------------------------
// Lever: https://github.com/lever/postings-api
// ---------------------------------------------------------------------------
interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number;
  workplaceType?: string;
  country?: string;
  categories?: { commitment?: string; department?: string; location?: string; team?: string };
  descriptionPlain?: string;
  additionalPlain?: string;
  lists?: { text: string; content: string }[];
  salaryRange?: { min?: number; max?: number; currency?: string; interval?: string };
}

function leverEmployment(commitment?: string): CanonicalPosting["employmentType"] {
  const c = (commitment ?? "").toLowerCase();
  if (c.includes("part")) return "part_time";
  if (c.includes("intern")) return "internship";
  if (c.includes("contract")) return "contract";
  if (c.includes("temp")) return "temporary";
  if (c.includes("full")) return "full_time";
  return "unknown";
}

export async function fetchLever(source: SourceRef): Promise<CanonicalPosting[]> {
  const postings = (await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(source.boardToken)}?mode=json`)) as LeverPosting[];
  return postings.map((p) => {
    const description = [
      p.descriptionPlain ?? "",
      ...(p.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`),
      p.additionalPlain ?? "",
    ]
      .filter(Boolean)
      .join("\n\n")
      .trim();
    const locationText = p.categories?.location ?? null;
    const loc = parseLocation(locationText, { workplace: p.workplaceType === "unspecified" ? null : p.workplaceType, country: p.country });
    let salary: Salary | null = null;
    if (p.salaryRange && (p.salaryRange.min || p.salaryRange.max)) {
      const interval = (p.salaryRange.interval ?? "").toLowerCase();
      salary = {
        min: p.salaryRange.min ?? null,
        max: p.salaryRange.max ?? null,
        currency: p.salaryRange.currency ?? null,
        period: interval.includes("hour") ? "hour" : interval.includes("month") ? "month" : interval.includes("week") ? "week" : "year",
        text: null,
      };
    }
    return finish({
      adapter: "lever",
      sourceJobId: p.id,
      sourceUrl: p.hostedUrl,
      applyUrl: p.applyUrl ?? null,
      employerName: employerName(source),
      title: p.text.trim(),
      department: p.categories?.department ?? p.categories?.team ?? null,
      locationText,
      ...loc,
      employmentType: leverEmployment(p.categories?.commitment),
      salary: salary ?? parseSalaryFromText(description),
      descriptionText: description,
      postedAt: iso(p.createdAt),
      sourceUpdatedAt: null,
    });
  });
}

// ---------------------------------------------------------------------------
// Ashby: https://developers.ashbyhq.com/docs/public-job-posting-api
// ---------------------------------------------------------------------------
interface AshbyJob {
  id: string;
  title: string;
  department?: string;
  team?: string;
  employmentType?: string;
  location?: string;
  publishedAt?: string;
  isListed?: boolean;
  isRemote?: boolean;
  workplaceType?: string;
  jobUrl: string;
  applyUrl?: string;
  descriptionPlain?: string;
  address?: { postalAddress?: { addressCountry?: string } };
  compensation?: {
    summaryComponents?: { compensationType?: string; interval?: string; minValue?: number; maxValue?: number; currencyCode?: string }[];
    compensationTierSummary?: string;
  };
}

function ashbyEmployment(type?: string): CanonicalPosting["employmentType"] {
  switch (type) {
    case "FullTime":
      return "full_time";
    case "PartTime":
      return "part_time";
    case "Intern":
      return "internship";
    case "Contract":
      return "contract";
    case "Temporary":
      return "temporary";
    default:
      return "unknown";
  }
}

export async function fetchAshby(source: SourceRef): Promise<CanonicalPosting[]> {
  const data = (await getJson(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(source.boardToken)}?includeCompensation=true`,
  )) as { jobs: AshbyJob[] };
  return data.jobs
    .filter((j) => j.isListed !== false)
    .map((j) => {
      const description = (j.descriptionPlain ?? "").trim();
      const country = j.address?.postalAddress?.addressCountry ?? null;
      const loc = parseLocation(j.location ?? null, {
        workplace: j.workplaceType ?? null,
        isRemote: j.isRemote ?? null,
        country: country && /united states|^us$|^usa$/i.test(country) ? "US" : country,
      });
      const salaryComponent = j.compensation?.summaryComponents?.find((c) => c.compensationType === "Salary");
      let salary: Salary | null = null;
      if (salaryComponent && (salaryComponent.minValue || salaryComponent.maxValue)) {
        const interval = (salaryComponent.interval ?? "").toUpperCase();
        salary = {
          min: salaryComponent.minValue ?? null,
          max: salaryComponent.maxValue ?? null,
          currency: salaryComponent.currencyCode ?? null,
          period: interval.includes("HOUR") ? "hour" : interval.includes("MONTH") ? "month" : interval.includes("WEEK") ? "week" : "year",
          text: j.compensation?.compensationTierSummary ?? null,
        };
      }
      return finish({
        adapter: "ashby",
        sourceJobId: j.id,
        sourceUrl: j.jobUrl,
        applyUrl: j.applyUrl ?? null,
        employerName: employerName(source),
        title: j.title.trim(),
        department: j.department ?? j.team ?? null,
        locationText: j.location ?? null,
        ...loc,
        employmentType: ashbyEmployment(j.employmentType),
        salary: salary ?? parseSalaryFromText(description),
        descriptionText: description,
        postedAt: iso(j.publishedAt),
        sourceUpdatedAt: null,
      });
    });
}

export const ADAPTERS: Record<SourceRef["adapter"], (source: SourceRef) => Promise<CanonicalPosting[]>> = {
  greenhouse: fetchGreenhouse,
  lever: fetchLever,
  ashby: fetchAshby,
};
