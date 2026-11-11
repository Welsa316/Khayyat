import { createHash } from "node:crypto";
import {
  formatSalary,
  locationKey,
  normalizeEmployer,
  normalizeTitle,
  type CanonicalPosting,
  type DiscoveryOutput,
} from "@ra/shared";
import { openHumanAction } from "./audit.js";
import type { DbClient } from "./pool.js";

export function jobFingerprint(p: Pick<CanonicalPosting, "employerName" | "title" | "workplaceType" | "remoteScope" | "city" | "region" | "locationText">): string {
  const key = [normalizeEmployer(p.employerName), normalizeTitle(p.title), locationKey(p)].join("|");
  return createHash("sha256").update(key).digest("hex");
}

export interface IngestResult {
  newJobs: number;
  newEligibleJobIds: string[];
  updatedJobs: number;
  prescreenRejected: number;
  closedPostings: number;
}

async function upsertEmployer(client: DbClient, name: string): Promise<string> {
  const normalized = normalizeEmployer(name) || name.toLowerCase();
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO employers (name, normalized_name) VALUES ($1, $2)
     ON CONFLICT (normalized_name) DO UPDATE SET name = employers.name
     RETURNING id`,
    [name, normalized],
  );
  return rows[0]!.id;
}

/**
 * Store a discovery batch. Dedupe happens at two levels, both enforced by
 * unique constraints: (source, source_job_id) for the listing, and the
 * cross-source fingerprint for the canonical job. Re-ingesting the same batch
 * is a no-op apart from freshness timestamps.
 */
export async function ingestDiscoveryOutput(client: DbClient, output: DiscoveryOutput, fetchedAt: Date): Promise<IngestResult> {
  const result: IngestResult = { newJobs: 0, newEligibleJobIds: [], updatedJobs: 0, prescreenRejected: 0, closedPostings: 0 };

  for (const { sourceId, posting, prescreen } of output.postings) {
    const employerId = await upsertEmployer(client, posting.employerName);
    await client.query(`UPDATE discovery_sources SET employer_id = $2 WHERE id = $1 AND employer_id IS NULL`, [sourceId, employerId]);
    // A range must never be inverted (it would violate the CHECK and abort
    // the whole batch); swap a reversed pair rather than drop the posting.
    const raw = posting.salary;
    const salary =
      raw && raw.min != null && raw.max != null && raw.min > raw.max ? { ...raw, min: raw.max, max: raw.min } : raw;
    const { rows } = await client.query<{ id: string; inserted: boolean }>(
      `INSERT INTO jobs (
         employer_id, fingerprint, title, normalized_title, category_key, department, employment_type,
         workplace_type, location_text, city, region, country, remote_scope, remote_restrictions,
         salary_min, salary_max, salary_currency, salary_period, salary_text, description_text,
         posted_at, source_updated_at, first_seen_at, last_seen_at, pipeline_status,
         prescreen_score, prescreen_reasons)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$23,$24,$25,$26)
       ON CONFLICT (fingerprint) DO UPDATE SET
         last_seen_at = EXCLUDED.last_seen_at,
         is_active = true,
         closed_at = NULL,
         description_text = EXCLUDED.description_text,
         source_updated_at = GREATEST(jobs.source_updated_at, EXCLUDED.source_updated_at),
         posted_at = LEAST(jobs.posted_at, EXCLUDED.posted_at),
         -- Pay is one statement: take the new one only when none is stored yet,
         -- never mix two postings' figures column by column.
         salary_min = CASE WHEN jobs.salary_min IS NULL AND jobs.salary_max IS NULL THEN EXCLUDED.salary_min ELSE jobs.salary_min END,
         salary_max = CASE WHEN jobs.salary_min IS NULL AND jobs.salary_max IS NULL THEN EXCLUDED.salary_max ELSE jobs.salary_max END,
         salary_period = CASE WHEN jobs.salary_min IS NULL AND jobs.salary_max IS NULL THEN EXCLUDED.salary_period ELSE jobs.salary_period END,
         salary_currency = CASE WHEN jobs.salary_min IS NULL AND jobs.salary_max IS NULL THEN EXCLUDED.salary_currency ELSE jobs.salary_currency END,
         salary_text = CASE WHEN jobs.salary_min IS NULL AND jobs.salary_max IS NULL THEN EXCLUDED.salary_text ELSE jobs.salary_text END,
         -- Jobs no agent has touched yet follow the current pre-screen rules,
         -- so loosening or tightening a rule takes effect on the next fetch.
         pipeline_status = CASE WHEN jobs.pipeline_status IN ('prescreen_rejected', 'awaiting_triage') THEN EXCLUDED.pipeline_status ELSE jobs.pipeline_status END,
         category_key = CASE WHEN jobs.pipeline_status IN ('prescreen_rejected', 'awaiting_triage') THEN EXCLUDED.category_key ELSE jobs.category_key END,
         prescreen_score = CASE WHEN jobs.pipeline_status IN ('prescreen_rejected', 'awaiting_triage') THEN EXCLUDED.prescreen_score ELSE jobs.prescreen_score END,
         prescreen_reasons = CASE WHEN jobs.pipeline_status IN ('prescreen_rejected', 'awaiting_triage') THEN EXCLUDED.prescreen_reasons ELSE jobs.prescreen_reasons END
       RETURNING id, (xmax = 0) AS inserted`,
      [
        employerId,
        jobFingerprint(posting),
        posting.title,
        normalizeTitle(posting.title),
        prescreen.categoryKey,
        posting.department,
        posting.employmentType,
        posting.workplaceType,
        posting.locationText,
        posting.city,
        posting.region,
        posting.country,
        posting.remoteScope,
        posting.remoteRestrictions,
        salary?.min ?? null,
        salary?.max ?? null,
        salary?.currency ?? null,
        salary?.period ?? null,
        salary ? (salary.text ?? formatSalary(salary)) : null,
        posting.descriptionText,
        posting.postedAt,
        posting.sourceUpdatedAt,
        fetchedAt,
        prescreen.passed ? "awaiting_triage" : "prescreen_rejected",
        prescreen.score,
        prescreen.reasons,
      ],
    );
    const job = rows[0]!;
    if (job.inserted) {
      result.newJobs += 1;
      if (prescreen.passed) result.newEligibleJobIds.push(job.id);
      else result.prescreenRejected += 1;
    } else {
      result.updatedJobs += 1;
    }

    await client.query(
      `INSERT INTO job_postings (job_id, source_id, source_job_id, source_url, apply_url, content_hash, first_seen_at, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
       ON CONFLICT (source_id, source_job_id) DO UPDATE SET
         job_id = EXCLUDED.job_id, source_url = EXCLUDED.source_url, apply_url = EXCLUDED.apply_url,
         content_hash = EXCLUDED.content_hash, last_seen_at = EXCLUDED.last_seen_at, is_active = true`,
      [job.id, sourceId, posting.sourceJobId, posting.sourceUrl, posting.applyUrl, posting.contentHash, fetchedAt],
    );
  }

  for (const source of output.sources) {
    if (source.status === "ok") {
      // Freshness: a listing absent from a successful fetch has been taken down.
      const closed = await client.query(
        `UPDATE job_postings SET is_active = false
          WHERE source_id = $1 AND is_active AND NOT (source_job_id = ANY($2::text[]))`,
        [source.sourceId, source.seenSourceJobIds],
      );
      result.closedPostings += closed.rowCount ?? 0;
    }
    const { rows } = await client.query<{ consecutive_failures: number; display_name: string }>(
      `UPDATE discovery_sources SET
         last_fetched_at = $2, last_status = $3, last_error = $4,
         last_posting_count = $5, last_relevant_count = $6,
         consecutive_failures = CASE WHEN $3 = 'ok' THEN 0 ELSE consecutive_failures + 1 END,
         fetch_count = fetch_count + 1,
         success_count = success_count + CASE WHEN $3 = 'ok' THEN 1 ELSE 0 END,
         last_success_at = CASE WHEN $3 = 'ok' THEN $2 ELSE last_success_at END
       WHERE id = $1
       RETURNING consecutive_failures, display_name`,
      [source.sourceId, fetchedAt, source.status, source.error, source.postingCount, source.relevantCount],
    );
    const updated = rows[0];
    if (updated && updated.consecutive_failures >= 3) {
      await openHumanAction(client, {
        kind: "source_failing",
        title: `Discovery source "${updated.display_name}" has failed ${updated.consecutive_failures} times in a row`,
        detail: `Last status: ${source.status}. ${source.error ?? ""} The board may have moved to a different ATS — update or disable it on the Discovery page.`,
        priority: "low",
        dedupeKey: `source_failing:${source.sourceId}`,
      });
    }
  }

  // A canonical job with no remaining live postings is closed.
  await client.query(
    `UPDATE jobs j SET is_active = false, closed_at = now()
      WHERE j.is_active AND NOT EXISTS (SELECT 1 FROM job_postings p WHERE p.job_id = j.id AND p.is_active)`,
  );
  return result;
}
