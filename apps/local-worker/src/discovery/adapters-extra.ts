import type { CanonicalPosting, Salary } from "@ra/shared";
import { parseLocation, parseSalaryFromText } from "./fields.js";
import { contentHash, decodeEntities, htmlToText } from "./text.js";

// More public, employer-published sources. Each is a documented endpoint or
// structured data the employer publishes for job seekers and search engines:
// - SmartRecruiters Posting API (developers.smartrecruiters.com, no auth)
// - Workable's public job widget API (the employer's own careers widget)
// - schema.org JobPosting markup on an employer's career pages (the data
//   Google for Jobs reads); robots.txt is honored and requests are spaced out.

const USER_AGENT = "recruitment-agency-worker/0.2 (personal job search; public job data)";

export interface ExtraSourceRef {
  sourceId: string;
  adapter: "smartrecruiters" | "workable" | "jsonld";
  boardToken: string;
  displayName: string;
}

function finish(p: Omit<CanonicalPosting, "contentHash">): CanonicalPosting {
  return { ...p, contentHash: contentHash([p.title, p.locationText, p.workplaceType, p.salary, p.descriptionText]) };
}

function iso(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function employment(text: string | null | undefined): CanonicalPosting["employmentType"] {
  const t = (text ?? "").toLowerCase();
  if (/intern/.test(t)) return "internship";
  if (/part/.test(t)) return "part_time";
  if (/contract|contractor|freelance/.test(t)) return "contract";
  if (/temp|seasonal/.test(t)) return "temporary";
  if (/full/.test(t)) return "full_time";
  return "unknown";
}

async function get(url: string, accept = "application/json"): Promise<Response> {
  const res = await fetch(url, { headers: { Accept: accept, "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(25_000) });
  return res;
}

// ---------------------------------------------------------------------------
// SmartRecruiters
// ---------------------------------------------------------------------------

export interface SmartRecruitersPosting {
  id: string;
  name: string;
  releasedDate?: string;
  location?: { city?: string; region?: string; country?: string; remote?: boolean; fullLocation?: string };
  typeOfEmployment?: { label?: string };
  department?: { label?: string };
  company?: { name?: string; identifier?: string };
  jobAd?: { sections?: Record<string, { title?: string; text?: string }> };
}

export function parseSmartRecruitersPosting(p: SmartRecruitersPosting, company: string, fallbackEmployer: string): CanonicalPosting {
  const sections = p.jobAd?.sections ?? {};
  const description = ["companyDescription", "jobDescription", "qualifications", "additionalInformation"]
    .map((k) => sections[k]?.text)
    .filter(Boolean)
    .map((html) => htmlToText(html!))
    .join("\n\n")
    .trim();
  const locationText = p.location?.fullLocation ?? ([p.location?.city, p.location?.region, p.location?.country?.toUpperCase()].filter(Boolean).join(", ") || null);
  const loc = parseLocation(locationText, {
    workplace: p.location?.remote ? "remote" : null,
    isRemote: p.location?.remote ?? null,
    country: p.location?.country ? p.location.country.toUpperCase() : null,
  });
  return finish({
    adapter: "smartrecruiters",
    sourceJobId: p.id,
    sourceUrl: `https://jobs.smartrecruiters.com/${encodeURIComponent(company)}/${encodeURIComponent(p.id)}`,
    applyUrl: null,
    employerName: (p.company?.name ?? fallbackEmployer).trim(),
    title: p.name.trim(),
    department: p.department?.label ?? null,
    locationText,
    ...loc,
    employmentType: employment(p.typeOfEmployment?.label),
    salary: parseSalaryFromText(description),
    descriptionText: description,
    postedAt: iso(p.releasedDate),
    sourceUpdatedAt: null,
  });
}

export async function fetchSmartRecruiters(source: ExtraSourceRef): Promise<CanonicalPosting[]> {
  const base = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(source.boardToken)}/postings`;
  const list = await get(`${base}?limit=100`);
  if (list.status === 404) throw Object.assign(new Error(`board not found (${source.boardToken})`), { notFound: true });
  if (!list.ok) throw new Error(`HTTP ${list.status} from SmartRecruiters`);
  const body = (await list.json()) as { content?: SmartRecruitersPosting[] };
  const out: CanonicalPosting[] = [];
  for (const summary of (body.content ?? []).slice(0, 60)) {
    const detail = await get(`${base}/${encodeURIComponent(summary.id)}`);
    const full = detail.ok ? ((await detail.json()) as SmartRecruitersPosting) : summary;
    out.push(parseSmartRecruitersPosting(full, source.boardToken, source.displayName));
    await new Promise((r) => setTimeout(r, 150));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Workable
// ---------------------------------------------------------------------------

export interface WorkableJob {
  title: string;
  shortcode: string;
  employment_type?: string;
  telecommuting?: boolean;
  department?: string;
  url?: string;
  application_url?: string;
  published_on?: string;
  created_at?: string;
  country?: string;
  city?: string;
  state?: string;
  description?: string;
}

export function parseWorkableJob(j: WorkableJob, account: string, employer: string): CanonicalPosting {
  const description = htmlToText(j.description ?? "").trim();
  const locationText = [j.city, j.state, j.country].filter(Boolean).join(", ") || null;
  const loc = parseLocation(locationText, {
    workplace: j.telecommuting ? "remote" : null,
    isRemote: j.telecommuting ?? null,
    country: j.country && /united states|^us$|^usa$/i.test(j.country) ? "US" : (j.country ?? null),
  });
  return finish({
    adapter: "workable",
    sourceJobId: j.shortcode,
    sourceUrl: j.url ?? `https://apply.workable.com/${account}/j/${j.shortcode}/`,
    applyUrl: j.application_url ?? null,
    employerName: employer,
    title: j.title.trim(),
    department: j.department ?? null,
    locationText,
    ...loc,
    employmentType: employment(j.employment_type),
    salary: parseSalaryFromText(description),
    descriptionText: description,
    postedAt: iso(j.published_on ?? j.created_at),
    sourceUpdatedAt: null,
  });
}

export async function fetchWorkable(source: ExtraSourceRef): Promise<CanonicalPosting[]> {
  const res = await get(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(source.boardToken)}?details=true`);
  if (res.status === 404) throw Object.assign(new Error(`board not found (${source.boardToken})`), { notFound: true });
  if (!res.ok) throw new Error(`HTTP ${res.status} from Workable`);
  const body = (await res.json()) as { name?: string; jobs?: WorkableJob[] };
  return (body.jobs ?? []).map((j) => parseWorkableJob(j, source.boardToken, (body.name ?? source.displayName).trim()));
}

// ---------------------------------------------------------------------------
// schema.org JobPosting on employer career pages
// ---------------------------------------------------------------------------

type Json = Record<string, any>;

/** Every JobPosting object in a page's JSON-LD blocks (including @graph and ItemList). */
export function extractJobPostings(html: string): Json[] {
  const found: Json[] = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(visit);
    const obj = node as Json;
    const type = obj["@type"];
    if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) found.push(obj);
    for (const key of ["@graph", "itemListElement", "item"]) if (obj[key]) visit(obj[key]);
  };
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      visit(JSON.parse(m[1]!.trim()));
    } catch {
      // Malformed JSON-LD is common; skip the block.
    }
  }
  return found;
}

export function parseJobPostingLd(ld: Json, pageUrl: string, fallbackEmployer: string): CanonicalPosting | null {
  const title = typeof ld.title === "string" ? decodeEntities(ld.title).trim() : null;
  if (!title) return null;
  const org = ld.hiringOrganization;
  const employer = (typeof org === "string" ? org : org?.name) ?? fallbackEmployer;
  const place = Array.isArray(ld.jobLocation) ? ld.jobLocation[0] : ld.jobLocation;
  const address = place?.address ?? {};
  const remote = ld.jobLocationType === "TELECOMMUTE";
  const locationText = [address.addressLocality, address.addressRegion, address.addressCountry?.name ?? address.addressCountry].filter((x) => typeof x === "string" && x).join(", ") || (remote ? "Remote" : null);
  const loc = parseLocation(locationText, { workplace: remote ? "remote" : null, isRemote: remote, country: typeof address.addressCountry === "string" ? address.addressCountry : null });
  const description = htmlToText(decodeEntities(String(ld.description ?? ""))).trim();
  const value = ld.baseSalary?.value;
  let salary: Salary | null = null;
  if (value && (value.minValue != null || value.maxValue != null || value.value != null)) {
    const unit = String(value.unitText ?? "YEAR").toUpperCase();
    salary = {
      min: Number(value.minValue ?? value.value) || null,
      max: Number(value.maxValue ?? value.value) || null,
      currency: ld.baseSalary.currency ?? null,
      period: unit.includes("HOUR") ? "hour" : unit.includes("MONTH") ? "month" : unit.includes("WEEK") ? "week" : "year",
      text: null,
    };
  }
  const url = typeof ld.url === "string" ? ld.url : pageUrl;
  const id = (typeof ld.identifier === "object" ? ld.identifier?.value : ld.identifier) ?? url;
  return finish({
    adapter: "jsonld",
    sourceJobId: String(id).slice(0, 300),
    sourceUrl: url,
    applyUrl: null,
    employerName: String(employer).trim(),
    title,
    department: null,
    locationText,
    ...loc,
    employmentType: employment(Array.isArray(ld.employmentType) ? ld.employmentType.join(" ") : ld.employmentType),
    salary: salary ?? parseSalaryFromText(description),
    descriptionText: description,
    postedAt: iso(ld.datePosted),
    sourceUpdatedAt: null,
  });
}

async function robotsAllows(url: URL): Promise<boolean> {
  try {
    const res = await get(`${url.origin}/robots.txt`, "text/plain");
    if (!res.ok) return true;
    let applies = false;
    for (const raw of (await res.text()).split("\n")) {
      const line = raw.replace(/#.*/, "").trim();
      const [k, ...rest] = line.split(":");
      const key = k?.trim().toLowerCase();
      const value = rest.join(":").trim();
      if (key === "user-agent") applies = value === "*";
      else if (applies && key === "disallow" && value && url.pathname.startsWith(value)) return false;
    }
    return true;
  } catch {
    return true;
  }
}

// Many large employers host their careers site on a platform that lists every
// opening in the site's sitemap and marks each job page up with JobPosting.
// When it does, read the sitemap, fetch only the pages whose titles could fit
// a category, and report every listed job as still open.
const JOB_PATH = /\/(job|jobs|careers?|positions?|openings?|requisitions?)\/(?:[^/?#]+\/)*[^/?#]*\d[^/?#]*\/?$/i;
const SITEMAP_PAGE_LIMIT = 60;
const PAGE_SPACING_MS = 1_000;

export interface SitemapOptions {
  /** Only fetch pages whose title (read from the URL) passes this. */
  wantTitle?: (title: string) => boolean;
  /** Pause between page requests; tests set 0. */
  spacingMs?: number;
}

/** Same-site job page URLs from the site's sitemap (following a sitemap index one level). */
export async function sitemapJobUrls(site: URL): Promise<string[]> {
  const first = new URL("/sitemap.xml", site.origin);
  if (!(await robotsAllows(first))) return [];
  const read = async (url: URL) => {
    const res = await get(url.href, "application/xml").catch(() => null);
    return res?.ok ? (await res.text()).slice(0, 20_000_000) : "";
  };
  const locs = (xml: string) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decodeEntities(m[1]!));
  let xml = await read(first);
  let urls = locs(xml);
  if (/<sitemapindex/i.test(xml)) {
    urls = [];
    for (const child of locs(xml).slice(0, 5)) {
      let u: URL;
      try {
        u = new URL(child);
      } catch {
        continue;
      }
      if (u.host !== site.host || !(await robotsAllows(u))) continue;
      xml = await read(u);
      urls.push(...locs(xml));
    }
  }
  const jobs = new Set<string>();
  for (const raw of urls) {
    try {
      const u = new URL(raw);
      if (u.host === site.host && JOB_PATH.test(u.pathname)) jobs.add(`${u.origin}${u.pathname}`);
    } catch {
      // not a URL
    }
  }
  return [...jobs].slice(0, 20_000);
}

/** The words of a job page's URL slug, e.g. "/job/slidell/it-support-analyst/1/2" -> "it support analyst". */
export function titleFromJobUrl(url: string): string {
  const segments = new URL(url).pathname.split("/").filter(Boolean);
  const slug = segments.reduce((best, s) => ((s.match(/[-_]/g)?.length ?? 0) > (best.match(/[-_]/g)?.length ?? 0) ? s : best), "");
  return decodeURIComponent(slug).replace(/[-_]+/g, " ").trim();
}

async function fetchFromSitemap(source: ExtraSourceRef, jobUrls: string[], opts: SitemapOptions): Promise<{ postings: CanonicalPosting[]; seenSourceJobIds: string[] }> {
  const wanted = jobUrls.filter((u) => !opts.wantTitle || opts.wantTitle(titleFromJobUrl(u))).slice(0, SITEMAP_PAGE_LIMIT);
  const postings: CanonicalPosting[] = [];
  for (const href of wanted) {
    const link = new URL(href);
    if (!(await robotsAllows(link))) continue;
    const page = await get(href, "text/html").catch(() => null);
    if (page?.ok) {
      const ld = extractJobPostings(await page.text())[0];
      const p = ld ? parseJobPostingLd(ld, href, source.displayName) : null;
      // The page URL is the id: it is what the sitemap lists, so closed jobs can be detected.
      if (p) postings.push({ ...p, sourceJobId: href.slice(0, 300), sourceUrl: href });
    }
    await new Promise((r) => setTimeout(r, opts.spacingMs ?? PAGE_SPACING_MS));
  }
  return { postings, seenSourceJobIds: jobUrls.map((u) => u.slice(0, 300)) };
}

export async function fetchJsonLd(source: ExtraSourceRef, opts: SitemapOptions = {}): Promise<CanonicalPosting[] | { postings: CanonicalPosting[]; seenSourceJobIds: string[] }> {
  const given = new URL(source.boardToken);
  if (!(await robotsAllows(given))) throw new Error("robots.txt disallows this careers page");
  const res = await get(given.href, "text/html");
  if (res.status === 404) throw Object.assign(new Error(`careers page not found (${given.href})`), { notFound: true });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${given.host}`);
  // A company site's /careers often redirects to a separate careers site; read that one.
  const start = res.url ? new URL(res.url) : given;
  if (start.host !== given.host && !(await robotsAllows(start))) throw new Error("robots.txt disallows the careers site this page redirects to");
  const listed = await sitemapJobUrls(start);
  if (listed.length >= 10) return fetchFromSitemap(source, listed, opts);
  const html = await res.text();
  let postings = extractJobPostings(html).map((ld) => parseJobPostingLd(ld, start.href, source.displayName)).filter((p): p is CanonicalPosting => p !== null);
  if (postings.length === 0) {
    // A listing page without markup: follow up to 25 same-site job links and read each one's markup.
    const links = [...new Set([...html.matchAll(/href=["']([^"'#]+)["']/gi)].map((m) => m[1]!))]
      .map((href) => {
        try {
          return new URL(href, start);
        } catch {
          return null;
        }
      })
      .filter((u): u is URL => u !== null && u.host === start.host && /\/(jobs?|careers?|positions?|openings?)\/[^/]+/i.test(u.pathname) && u.href !== start.href)
      .slice(0, 25);
    for (const link of links) {
      if (!(await robotsAllows(link))) continue;
      const page = await get(link.href, "text/html").catch(() => null);
      if (page?.ok) {
        for (const ld of extractJobPostings(await page.text())) {
          const p = parseJobPostingLd(ld, link.href, source.displayName);
          if (p) postings.push(p);
        }
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  postings = postings.filter((p, i, all) => all.findIndex((q) => q.sourceJobId === p.sourceJobId) === i);
  return postings;
}

export const EXTRA_ADAPTERS: Record<
  ExtraSourceRef["adapter"],
  (source: ExtraSourceRef, opts: SitemapOptions) => Promise<CanonicalPosting[] | { postings: CanonicalPosting[]; seenSourceJobIds: string[] }>
> = {
  smartrecruiters: fetchSmartRecruiters,
  workable: fetchWorkable,
  jsonld: fetchJsonLd,
};
