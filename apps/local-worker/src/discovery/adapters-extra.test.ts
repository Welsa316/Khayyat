import { describe, expect, it } from "vitest";
import { atsFromUrl } from "../scouting/detect-ats.js";
import { extractJobPostings, parseJobPostingLd, parseSmartRecruitersPosting, parseWorkableJob } from "./adapters-extra.js";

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
