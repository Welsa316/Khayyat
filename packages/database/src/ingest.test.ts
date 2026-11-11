import type { CanonicalPosting, DiscoveryOutput } from "@ra/shared";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ingestDiscoveryOutput } from "./ingest.js";
import { withTransaction, type Db } from "./pool.js";
import { freshTestDb } from "./testing.js";

let db: Db;
let sourceA: string;
let sourceB: string;

function posting(overrides: Partial<CanonicalPosting> = {}): CanonicalPosting {
  return {
    adapter: "greenhouse", sourceJobId: "100", sourceUrl: "https://boards.greenhouse.io/acme/jobs/100", applyUrl: null,
    employerName: "Acme, Inc.", title: "Software Engineer I", department: null, locationText: "Remote - US", city: null,
    region: null, country: "US", workplaceType: "remote", remoteScope: "us", remoteRestrictions: null, employmentType: "full_time",
    salary: { min: 70000, max: 90000, currency: "USD", period: "year", text: null }, descriptionText: "Build things.",
    postedAt: new Date().toISOString(), sourceUpdatedAt: null, contentHash: "a".repeat(64),
    ...overrides,
  };
}

function output(sourceId: string, postings: CanonicalPosting[], passed = true): DiscoveryOutput {
  return {
    sources: [{ sourceId, status: "ok", postingCount: postings.length, relevantCount: postings.length, error: null, seenSourceJobIds: postings.map((p) => p.sourceJobId) }],
    postings: postings.map((p) => ({ sourceId, posting: p, prescreen: { categoryKey: "software_engineering", score: 70, passed, reasons: [] } })),
  };
}

const ingest = (out: DiscoveryOutput) => withTransaction(db, (client) => ingestDiscoveryOutput(client, out, new Date()));
const count = async (table: string) => (await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n as number;

beforeEach(async () => {
  db?.end();
  db = await freshTestDb();
  sourceA = (await db.query(`INSERT INTO discovery_sources (adapter, board_token, display_name) VALUES ('greenhouse', 'acme-a', 'Acme') RETURNING id`)).rows[0].id;
  sourceB = (await db.query(`INSERT INTO discovery_sources (adapter, board_token, display_name) VALUES ('lever', 'acme-b', 'Acme') RETURNING id`)).rows[0].id;
});
afterAll(() => db?.end());

describe("job ingestion and dedupe", () => {
  it("re-ingesting the same posting creates nothing new", async () => {
    const first = await ingest(output(sourceA, [posting()]));
    const second = await ingest(output(sourceA, [posting()]));
    expect(first.newJobs).toBe(1);
    expect(second.newJobs).toBe(0);
    expect(await count("jobs")).toBe(1);
    expect(await count("job_postings")).toBe(1);
  });

  it("collapses the same req found on two sources into one canonical job", async () => {
    await ingest(output(sourceA, [posting()]));
    await ingest(output(sourceB, [posting({ adapter: "lever", sourceJobId: "lev-9", sourceUrl: "https://jobs.lever.co/acme/lev-9", employerName: "ACME Inc" })]));
    expect(await count("jobs")).toBe(1);
    expect(await count("job_postings")).toBe(2);
    expect(await count("employers")).toBe(1); // "Acme, Inc." and "ACME Inc" normalize to one employer
  });

  it("keeps genuinely different roles separate", async () => {
    await ingest(output(sourceA, [posting(), posting({ sourceJobId: "101", title: "QA Engineer" })]));
    expect(await count("jobs")).toBe(2);
  });

  it("marks listings and jobs closed when a successful fetch no longer returns them", async () => {
    await ingest(output(sourceA, [posting(), posting({ sourceJobId: "101", title: "QA Engineer" })]));
    const closed = await ingest(output(sourceA, [posting()]));
    expect(closed.closedPostings).toBe(1);
    const qa = (await db.query(`SELECT is_active, closed_at FROM jobs WHERE title = 'QA Engineer'`)).rows[0];
    expect(qa.is_active).toBe(false);
    expect(qa.closed_at).not.toBeNull();
  });

  it("never merges two postings' pay column by column", async () => {
    await ingest(output(sourceA, [posting({ salary: { min: 120000, max: null, currency: "USD", period: "year", text: null } })]));
    await ingest(output(sourceB, [posting({ adapter: "lever", sourceJobId: "x", sourceUrl: "https://jobs.lever.co/acme/x", salary: { min: 45, max: 55, currency: "USD", period: "hour", text: null } })]));
    const job = (await db.query(`SELECT salary_min, salary_max, salary_period FROM jobs`)).rows[0];
    expect(job).toEqual({ salary_min: 120000, salary_max: null, salary_period: "year" });
  });

  it("re-screens a job no agent has touched when the rules change", async () => {
    await ingest(output(sourceA, [posting()], false));
    expect((await db.query(`SELECT pipeline_status FROM jobs`)).rows[0].pipeline_status).toBe("prescreen_rejected");
    await ingest(output(sourceA, [posting()], true));
    expect((await db.query(`SELECT pipeline_status FROM jobs`)).rows[0].pipeline_status).toBe("awaiting_triage");
  });

  it("stores pre-screen rejects as filtered, not as work", async () => {
    const result = await ingest(output(sourceA, [posting()], false));
    expect(result.newEligibleJobIds).toHaveLength(0);
    expect((await db.query(`SELECT pipeline_status FROM jobs`)).rows[0].pipeline_status).toBe("prescreen_rejected");
  });
});

describe("duplicate-application protection (database level)", () => {
  async function candidateId() {
    return (await db.query(`INSERT INTO candidates (full_name) VALUES ('Test Candidate') RETURNING id`)).rows[0].id as string;
  }

  it("rejects a second application to the same job", async () => {
    await ingest(output(sourceA, [posting()]));
    const cid = await candidateId();
    const job = (await db.query(`SELECT id FROM jobs`)).rows[0].id;
    await db.query(`INSERT INTO applications (candidate_id, job_id) VALUES ($1, $2)`, [cid, job]);
    await expect(db.query(`INSERT INTO applications (candidate_id, job_id) VALUES ($1, $2)`, [cid, job])).rejects.toMatchObject({ code: "23505" });
  });

  it("rejects the same employer + title even when listed under another location", async () => {
    await ingest(output(sourceA, [
      posting({ sourceJobId: "1", workplaceType: "onsite", remoteScope: "not_remote", city: "Austin", region: "TX", locationText: "Austin, TX" }),
      posting({ sourceJobId: "2", workplaceType: "onsite", remoteScope: "not_remote", city: "Denver", region: "CO", locationText: "Denver, CO" }),
    ]));
    const [a, b] = (await db.query(`SELECT id FROM jobs ORDER BY location_text`)).rows.map((r) => r.id);
    expect(a).not.toBe(b);
    const cid = await candidateId();
    await db.query(`INSERT INTO applications (candidate_id, job_id) VALUES ($1, $2)`, [cid, a]);
    await expect(db.query(`INSERT INTO applications (candidate_id, job_id) VALUES ($1, $2)`, [cid, b])).rejects.toMatchObject({ code: "23505" });
  });

  it("allows a new application once the earlier one was withdrawn", async () => {
    await ingest(output(sourceA, [
      posting({ sourceJobId: "1", workplaceType: "onsite", remoteScope: "not_remote", city: "Austin", region: "TX" }),
      posting({ sourceJobId: "2", workplaceType: "onsite", remoteScope: "not_remote", city: "Denver", region: "CO" }),
    ]));
    const [a, b] = (await db.query(`SELECT id FROM jobs ORDER BY city`)).rows.map((r) => r.id);
    const cid = await candidateId();
    const first = (await db.query(`INSERT INTO applications (candidate_id, job_id) VALUES ($1, $2) RETURNING id`, [cid, a])).rows[0].id;
    await db.query(`UPDATE applications SET status = 'withdrawn' WHERE id = $1`, [first]);
    await expect(db.query(`INSERT INTO applications (candidate_id, job_id) VALUES ($1, $2)`, [cid, b])).resolves.toBeTruthy();
  });
});
