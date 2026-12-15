import { atsFromUrl, normalizeEmployer, type AtsDetection } from "@ra/shared";

export { atsFromUrl };
import { extractJobPostings, sitemapJobUrls } from "../discovery/adapters-extra.js";
import { robotsAllows } from "../research/fetch-pages.js";

// Verifies a scouted employer before it becomes a discovery source. A
// recruiter's suggestion is trusted only when a public job board answers for
// it: a known ATS URL, an ATS embedded in the careers page, schema.org job
// markup, or (for Greenhouse) a board whose published name matches.

const USER_AGENT = "recruitment-agency-worker/0.2 (personal job search; verifying a public job board)";

async function json(url: string): Promise<{ status: number; body: any }> {
  const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(15_000) });
  return { status: res.status, body: res.ok ? await res.json().catch(() => null) : null };
}

/** Count postings on a board; null when the board does not answer. */
export async function probeBoard(adapter: NonNullable<AtsDetection["adapter"]>, token: string): Promise<{ count: number; name: string | null } | null> {
  const t = encodeURIComponent(token);
  if (adapter === "greenhouse") {
    const board = await json(`https://boards-api.greenhouse.io/v1/boards/${t}`);
    if (board.status !== 200) return null;
    const jobs = await json(`https://boards-api.greenhouse.io/v1/boards/${t}/jobs`);
    return { count: jobs.body?.jobs?.length ?? 0, name: board.body?.name ?? null };
  }
  if (adapter === "lever") {
    const r = await json(`https://api.lever.co/v0/postings/${t}?mode=json&limit=100`);
    return r.status === 200 && Array.isArray(r.body) ? { count: r.body.length, name: null } : null;
  }
  if (adapter === "ashby") {
    const r = await json(`https://api.ashbyhq.com/posting-api/job-board/${t}`);
    return r.status === 200 && Array.isArray(r.body?.jobs) ? { count: r.body.jobs.length, name: null } : null;
  }
  if (adapter === "smartrecruiters") {
    const r = await json(`https://api.smartrecruiters.com/v1/companies/${t}/postings?limit=1`);
    return r.status === 200 ? { count: r.body?.totalFound ?? 0, name: null } : null;
  }
  if (adapter === "workable") {
    const r = await json(`https://apply.workable.com/api/v1/widget/accounts/${t}`);
    return r.status === 200 ? { count: r.body?.jobs?.length ?? 0, name: r.body?.name ?? null } : null;
  }
  return null;
}

function nameMatches(employer: string, published: string | null): boolean {
  if (!published) return false;
  const a = normalizeEmployer(employer);
  const b = normalizeEmployer(published);
  return a === b || a.includes(b) || b.includes(a);
}

function slugGuesses(name: string): string[] {
  const base = normalizeEmployer(name).replace(/[^a-z0-9 ]/g, "").trim();
  const words = base.split(/\s+/).filter(Boolean);
  return [...new Set([words.join(""), words.join("-"), words[0] ?? ""].filter((s) => s.length >= 3))];
}

export async function detectAts(s: { employerName: string; careersUrl: string | null; website: string | null }): Promise<AtsDetection> {
  // 1. The suggested careers URL is itself a known ATS board.
  for (const candidate of [s.careersUrl, s.website]) {
    const direct = candidate ? atsFromUrl(candidate) : null;
    if (direct) {
      const probe = await probeBoard(direct.adapter, direct.boardToken);
      if (probe) return { ...direct, verified: true, postingCount: probe.count, note: `Public ${direct.adapter} board answered with ${probe.count} posting(s).` };
    }
  }
  // 2. The careers page embeds an ATS, or carries schema.org job markup.
  if (s.careersUrl && /^https:\/\//.test(s.careersUrl)) {
    if (!(await robotsAllows(new URL(s.careersUrl)))) {
      return { adapter: null, boardToken: null, verified: false, postingCount: null, note: "The careers page's robots.txt disallows reading it; kept as a proposal for review." };
    }
    try {
      const res = await fetch(s.careersUrl, { headers: { "User-Agent": USER_AGENT, Accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(15_000) });
      if (res.ok) {
        const html = await res.text();
        const embedded = atsFromUrl(`${res.url} ${html}`);
        if (embedded) {
          const probe = await probeBoard(embedded.adapter, embedded.boardToken);
          if (probe) return { ...embedded, verified: true, postingCount: probe.count, note: `Careers page uses ${embedded.adapter}; the board answered with ${probe.count} posting(s).` };
        }
        const markup = extractJobPostings(html);
        if (!markup.length) {
          // A careers platform that lists jobs in its sitemap and marks each job page up.
          const listed = await sitemapJobUrls(new URL(res.url));
          if (listed.length >= 10) {
            const sample = await fetch(listed[0]!, { headers: { "User-Agent": USER_AGENT, Accept: "text/html" }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
            if (sample?.ok && extractJobPostings(await sample.text()).length) {
              return { adapter: "jsonld", boardToken: res.url, verified: true, postingCount: listed.length, note: `Careers site lists ${listed.length} job page(s) in its sitemap, each with schema.org JobPosting markup.` };
            }
          }
        }
        if (markup.length) return { adapter: "jsonld", boardToken: res.url, verified: true, postingCount: markup.length, note: `Careers page publishes ${markup.length} schema.org JobPosting(s).` };
      } else {
        return { adapter: null, boardToken: null, verified: false, postingCount: null, note: `Careers URL returned HTTP ${res.status}.` };
      }
    } catch (err) {
      return { adapter: null, boardToken: null, verified: false, postingCount: null, note: `Careers URL could not be read: ${(err as Error).message.slice(0, 120)}` };
    }
  }
  // 3. A Greenhouse board named after the employer (the board's published name must match).
  for (const guess of slugGuesses(s.employerName)) {
    const probe = await probeBoard("greenhouse", guess);
    if (probe && nameMatches(s.employerName, probe.name)) {
      return { adapter: "greenhouse", boardToken: guess, verified: true, postingCount: probe.count, note: `Greenhouse board "${probe.name}" matches by name.` };
    }
  }
  return { adapter: null, boardToken: null, verified: false, postingCount: null, note: "No public job board could be verified; kept as a proposal for review." };
}
