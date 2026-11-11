import { z } from "zod";
import { EMPLOYMENT_TYPES, REMOTE_SCOPES, SALARY_PERIODS, WORKPLACE_TYPES } from "./constants.js";

export const salarySchema = z.object({
  min: z.number().nonnegative().nullable(),
  max: z.number().nonnegative().nullable(),
  currency: z.string().nullable(),
  period: z.enum(SALARY_PERIODS).nullable(),
  text: z.string().nullable(),
});
export type Salary = z.infer<typeof salarySchema>;

/** The one shape every discovery adapter must produce. */
export const canonicalPostingSchema = z.object({
  adapter: z.enum(["greenhouse", "lever", "ashby", "smartrecruiters", "workable", "jsonld"]),
  sourceJobId: z.string().min(1),
  sourceUrl: z.string().url(),
  applyUrl: z.string().url().nullable(),
  employerName: z.string().min(1),
  title: z.string().min(1),
  department: z.string().nullable(),
  locationText: z.string().nullable(),
  city: z.string().nullable(),
  region: z.string().nullable(),
  country: z.string().nullable(),
  workplaceType: z.enum(WORKPLACE_TYPES),
  remoteScope: z.enum(REMOTE_SCOPES),
  remoteRestrictions: z.string().nullable(),
  employmentType: z.enum(EMPLOYMENT_TYPES),
  salary: salarySchema.nullable(),
  descriptionText: z.string(),
  postedAt: z.string().datetime({ offset: true }).nullable(),
  sourceUpdatedAt: z.string().datetime({ offset: true }).nullable(),
  contentHash: z.string().length(64),
});
export type CanonicalPosting = z.infer<typeof canonicalPostingSchema>;

export const prescreenResultSchema = z.object({
  categoryKey: z.string().nullable(),
  score: z.number().int(),
  passed: z.boolean(),
  reasons: z.array(z.string()),
});
export type PrescreenResult = z.infer<typeof prescreenResultSchema>;

/** Output of a deterministic discovery_fetch task, submitted by the worker. */
export const discoveryOutputSchema = z.object({
  sources: z.array(
    z.object({
      sourceId: z.string().uuid(),
      status: z.enum(["ok", "error", "not_found"]),
      postingCount: z.number().int().nonnegative(),
      relevantCount: z.number().int().nonnegative(),
      error: z.string().nullable(),
      /** Every source job id seen in this fetch, so closed reqs can be detected. */
      seenSourceJobIds: z.array(z.string()),
    }),
  ),
  postings: z.array(
    z.object({
      sourceId: z.string().uuid(),
      posting: canonicalPostingSchema,
      prescreen: prescreenResultSchema,
    }),
  ),
});
export type DiscoveryOutput = z.infer<typeof discoveryOutputSchema>;
