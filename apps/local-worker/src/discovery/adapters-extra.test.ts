import { afterEach, describe, expect, it, vi } from "vitest";
import { atsFromUrl } from "../scouting/detect-ats.js";
import { extractJobPostings, fetchJsonLd, parseJobPostingLd, parseSmartRecruitersPosting, parseWorkableJob, sitemapJobUrls, titleFromJobUrl } from "./adapters-extra.js";

describe("SmartRecruiters adapter", () => {
  it("normalizes a posting from the public Posting API", () => {
    const p = parseSmartRecruitersPosting(
      {
        id: "744000012345",
        name: " IT Support Specialist ",
        releasedDate: "2026-11-05T10:00:00.000Z",
        location: { city: "Metairie", region: "LA", country: "us", remote: false },
        typeOfEmployment: { label: "Full-time" },
        company: { name: "Gulf Health" },
        jobAd: { sections: { jobDescription: { text: "<p>Support 300 users. Pay $22 - $26 per hour.</p>" }, qualifications: { text: "<ul><li>A+ preferred</li></ul>" } } },
      },
      "GulfHealth",
      "fallback",
    );
    expect(p).toMatchObject({
      adapter: "smartrecruiters",
      title: "IT Support Specialist",
      employerName: "Gulf Health",
      employmentType: "full_time",
      sourceUrl: "https://jobs.smartrecruiters.com/GulfHealth/744000012345",
      postedAt: "2026-11-05T10:00:00.000Z",
    });
    expect(p.descriptionText).toMatch(/A\+ preferred/);
    expect(p.salary).toMatchObject({ min: 22, max: 26, period: "hour" });
  });
});

describe("Workable adapter", () => {
  it("normalizes a job from the public widget API", () => {
    const p = parseWorkableJob(
      { title: "Junior Developer", shortcode: "AB12CD", employment_type: "Full-time", telecommuting: true, country: "United States", description: "<p>Vue and Node.</p>", published_on: "2026-11-01" },
      "acme",
      "Acme",
    );
    expect(p).toMatchObject({ adapter: "workable", sourceJobId: "AB12CD", workplaceType: "remote", country: "US", sourceUrl: "https://apply.workable.com/acme/j/AB12CD/" });
  });
});

describe("schema.org JobPosting adapter", () => {
  const html = `<html><head>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"X"},{"@type":"JobPosting","title":"Operations Coordinator","description":"&lt;p&gt;Coordinate dispatch.&lt;/p&gt;","datePosted":"2026-11-02","employmentType":"FULL_TIME","hiringOrganization":{"@type":"Organization","name":"Crescent Logistics"},"jobLocation":{"@type":"Place","address":{"addressLocality":"Harahan","addressRegion":"LA","addressCountry":"US"}},"baseSalary":{"currency":"USD","value":{"minValue":45000,"maxValue":52000,"unitText":"YEAR"}},"identifier":{"value":"OC-7"}}]}</script>
<script type="application/ld+json">{ not json </script></head></html>`;

  it("finds postings inside @graph and skips malformed blocks", () => {
    expect(extractJobPostings(html)).toHaveLength(1);
  });

  it("normalizes employer, location, pay and identifier", () => {
    const p = parseJobPostingLd(extractJobPostings(html)[0]!, "https://crescent.example/careers", "fallback")!;
    expect(p).toMatchObject({
      adapter: "jsonld",
      title: "Operations Coordinator",
      employerName: "Crescent Logistics",
      locationText: "Harahan, LA, US",
      sourceJobId: "OC-7",
      salary: { min: 45000, max: 52000, period: "year", currency: "USD" },
    });
    expect(p.descriptionText).toBe("Coordinate dispatch.");
  });
});

describe("ATS detection from a careers URL", () => {
  it("recognizes each public board host", () => {
    expect(atsFromUrl("https://boards.greenhouse.io/embed/job_board?for=acmehealth")).toEqual({ adapter: "greenhouse", boardToken: "acmehealth" });
    expect(atsFromUrl("https://job-boards.greenhouse.io/acme/jobs/123")).toEqual({ adapter: "greenhouse", boardToken: "acme" });
    expect(atsFromUrl("https://jobs.lever.co/acme/abc")).toEqual({ adapter: "lever", boardToken: "acme" });
    expect(atsFromUrl("https://jobs.ashbyhq.com/acme")).toEqual({ adapter: "ashby", boardToken: "acme" });
    expect(atsFromUrl("https://careers.smartrecruiters.com/GulfHealth")).toEqual({ adapter: "smartrecruiters", boardToken: "GulfHealth" });
    expect(atsFromUrl("https://apply.workable.com/acme/")).toEqual({ adapter: "workable", boardToken: "acme" });
    expect(atsFromUrl("https://www.acme.com/careers")).toBeNull();
  });
});

describe("careers sites that list jobs in their sitemap", () => {
  const SITE = "https://careers.employer.test";
  const jobUrl = (slug: string, id: number) => `${SITE}/job/new-orleans/${slug}/47519/${id}`;
  const page = (title: string) =>
    `<html><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "JobPosting", title, datePosted: "2026-12-10", identifier: { value: "REQ-9" }, hiringOrganization: { name: "Employer Health" }, jobLocation: { address: { addressLocality: "New Orleans", addressRegion: "LA", addressCountry: "US" } } })}</script></html>`;

  function serve(opts: { robots?: string; sitemap: string; index?: Record<string, string> }) {
    const requested: string[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith("/robots.txt")) return new Response(opts.robots ?? "User-agent: *\nDisallow:\n");
      if (url === `${SITE}/sitemap.xml`) return new Response(opts.sitemap);
      if (opts.index?.[url]) return new Response(opts.index[url]);
      if (url.includes("/job/")) return new Response(page(decodeURIComponent(url.split("/")[5]!).replace(/-/g, " ")));
      return new Response("<html></html>");
    });
    return requested;
  }
  const urlset = (urls: string[]) => `<?xml version="1.0"?><urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join("")}<url><loc>${SITE}/category/nursing/1/2/1</loc></url><url><loc>https://other.test/job/x/it-analyst/1/2</loc></url></urlset>`;
  const source = { sourceId: "00000000-0000-4000-8000-000000000001", adapter: "jsonld" as const, boardToken: `${SITE}/`, displayName: "Employer Health" };
  const it_ = (t: string) => /it support|help desk/i.test(t);

  afterEach(() => vi.unstubAllGlobals());

  it("reads only the job pages whose titles could fit, and still lists every job as open", async () => {
    const urls = [...Array.from({ length: 12 }, (_, i) => jobUrl(`registered-nurse-unit-${i}`, 100 + i)), jobUrl("it-support-analyst", 1), jobUrl("help-desk-technician-nights", 2)];
    const requested = serve({ sitemap: urlset(urls) });
    const out = (await fetchJsonLd(source, { wantTitle: it_, spacingMs: 0 })) as { postings: { title: string; sourceJobId: string }[]; seenSourceJobIds: string[] };
    expect(out.postings.map((p) => p.title).sort()).toEqual(["help desk technician nights", "it support analyst"]);
    // The page URL, not the page's own identifier, is the id the sitemap can confirm next time.
    expect(out.postings.map((p) => p.sourceJobId).sort()).toEqual([jobUrl("help-desk-technician-nights", 2), jobUrl("it-support-analyst", 1)]);
    expect(out.seenSourceJobIds.sort()).toEqual([...urls].sort());
    expect(requested.filter((u) => u.includes("registered-nurse"))).toEqual([]);
    expect(requested.some((u) => u.startsWith("https://other.test"))).toBe(false);
  });

  it("follows a sitemap index on the same site", async () => {
    const urls = Array.from({ length: 11 }, (_, i) => jobUrl(`it-support-analyst-${i}`, i));
    serve({
      sitemap: `<sitemapindex><sitemap><loc>${SITE}/sitemap-jobs.xml</loc></sitemap><sitemap><loc>https://other.test/sitemap.xml</loc></sitemap></sitemapindex>`,
      index: { [`${SITE}/sitemap-jobs.xml`]: urlset(urls) },
    });
    expect((await sitemapJobUrls(new URL(SITE))).sort()).toEqual([...urls].sort());
  });

  it("skips job pages robots.txt disallows", async () => {
    const urls = Array.from({ length: 11 }, (_, i) => jobUrl(`it-support-analyst-${i}`, i));
    const requested = serve({ robots: "User-agent: *\nDisallow: /job/\n", sitemap: urlset(urls) });
    const out = (await fetchJsonLd(source, { wantTitle: it_, spacingMs: 0 })) as { postings: unknown[] };
    expect(out.postings).toEqual([]);
    expect(requested.some((u) => u.includes("/job/"))).toBe(false);
  });

  it("reads at most 60 pages per run", async () => {
    const urls = Array.from({ length: 80 }, (_, i) => jobUrl(`it-support-analyst-${i}`, i));
    const requested = serve({ sitemap: urlset(urls) });
    const out = (await fetchJsonLd(source, { wantTitle: it_, spacingMs: 0 })) as { postings: unknown[]; seenSourceJobIds: string[] };
    expect(out.postings).toHaveLength(60);
    expect(requested.filter((u) => u.includes("/job/"))).toHaveLength(60);
    expect(out.seenSourceJobIds).toHaveLength(80);
  });

  it("reads a title from the URL slug", () => {
    expect(titleFromJobUrl("https://careers.ochsner.org/job/slidell/phlebotomist-specimen-processor-smh-ed/47519/101921635568")).toBe("phlebotomist specimen processor smh ed");
  });
});

describe("careers URL that redirects to a separate careers site", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads the sitemap of the site it lands on", async () => {
    const CAREERS = "https://careers.employer.test";
    const jobs = Array.from({ length: 12 }, (_, i) => `${CAREERS}/job/new-orleans/it-support-analyst-${i}/1/${i}`);
    vi.stubGlobal("fetch", async (input: string) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow:\n");
      if (url === "https://www.employer.test/careers") {
        const r = new Response("<html></html>");
        Object.defineProperty(r, "url", { value: `${CAREERS}/` });
        return r;
      }
      if (url === `${CAREERS}/sitemap.xml`) return new Response(`<urlset>${jobs.map((j) => `<url><loc>${j}</loc></url>`).join("")}</urlset>`);
      if (url.includes("/job/")) return new Response(`<script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "IT Support Analyst", datePosted: "2026-12-10" })}</script>`);
      return new Response("", { status: 404 });
    });
    const out = await fetchJsonLd({ sourceId: "00000000-0000-4000-8000-000000000002", adapter: "jsonld", boardToken: "https://www.employer.test/careers", displayName: "Employer" }, { wantTitle: () => true, spacingMs: 0 });
    expect(Array.isArray(out)).toBe(false);
    expect((out as { seenSourceJobIds: string[] }).seenSourceJobIds).toHaveLength(12);
  });
});
