import { afterEach, describe, expect, it, vi } from "vitest";
import { detectAts } from "./detect-ats.js";

afterEach(() => vi.unstubAllGlobals());

describe("careers page detection", () => {
  it("does not read a careers page its robots.txt disallows", async () => {
    const requested: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      requested.push(String(url));
      if (String(url).endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow: /careers\n");
      return new Response('<script type="application/ld+json">{"@type":"JobPosting","title":"Engineer"}</script>', { headers: { "content-type": "text/html" } });
    });
    const d = await detectAts({ employerName: "Zzqx Example Employer", careersUrl: "https://employer.test/careers", website: null });
    expect(d.verified).toBe(false);
    expect(d.note).toMatch(/robots\.txt/);
    expect(requested).not.toContain("https://employer.test/careers");
  });

  it("reads it when robots.txt allows", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      String(url).endsWith("/robots.txt")
        ? new Response("User-agent: *\nDisallow: /private\n")
        : new Response('<script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"Engineer","datePosted":"2026-12-01","hiringOrganization":{"name":"X"}}</script>', { headers: { "content-type": "text/html" } }),
    );
    const d = await detectAts({ employerName: "Zzqx Example Employer", careersUrl: "https://employer.test/careers", website: null });
    expect(d).toMatchObject({ adapter: "jsonld", verified: true });
  });
});
