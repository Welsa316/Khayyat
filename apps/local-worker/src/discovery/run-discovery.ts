import { prescreen, titleFitsACategory, type PrescreenConfig } from "@ra/job-scoring";
import { canonicalPostingSchema, type DiscoveryOutput } from "@ra/shared";
import { z } from "zod";
import { ADAPTERS, BoardNotFoundError, type SourceRef } from "./adapters.js";
import { EXTRA_ADAPTERS, type ExtraSourceRef } from "./adapters-extra.js";
import { truncate } from "./text.js";

export const discoveryTaskInputSchema = z.object({
  sources: z.array(
    z.object({
      sourceId: z.string().uuid(),
      adapter: z.enum(["greenhouse", "lever", "ashby", "smartrecruiters", "workable", "jsonld"]),
      boardToken: z.string(),
      displayName: z.string(),
    }),
  ),
  prescreen: z.custom<PrescreenConfig>((v) => typeof v === "object" && v !== null && "categories" in v),
});
export type DiscoveryTaskInput = z.infer<typeof discoveryTaskInputSchema>;

const PASSED_DESCRIPTION_MAX = 15_000;
// Filtered-out postings stay visible in the feed with their reasons, but
// their full text is not worth storing.
const REJECTED_DESCRIPTION_MAX = 600;

/**
 * Deterministic discovery: fetch each public board, normalize to the canonical
 * format and pre-screen. No model is involved. Postings whose title fits no
 * category are counted but not submitted.
 */
export async function runDiscovery(input: DiscoveryTaskInput, log: (msg: string) => void, signal?: AbortSignal): Promise<DiscoveryOutput> {
  const output: DiscoveryOutput = { sources: [], postings: [] };
  for (const source of input.sources as (SourceRef | ExtraSourceRef)[]) {
    if (signal?.aborted) throw new Error("discovery cancelled");
    try {
      const fetched =
        source.adapter in ADAPTERS
          ? await ADAPTERS[(source as SourceRef).adapter](source as SourceRef)
          : await EXTRA_ADAPTERS[(source as ExtraSourceRef).adapter](source as ExtraSourceRef, {
              wantTitle: (title) => titleFitsACategory(title, input.prescreen),
            });
      // A sitemap source fetches only promising pages but lists every open job.
      const postings = Array.isArray(fetched) ? fetched : fetched.postings;
      const seen = Array.isArray(fetched) ? postings.map((p) => p.sourceJobId) : fetched.seenSourceJobIds;
      let relevant = 0;
      for (const posting of postings) {
        const result = prescreen(posting, input.prescreen);
        if (!result.categoryKey) continue;
        const trimmed = {
          ...posting,
          descriptionText: truncate(posting.descriptionText, result.passed ? PASSED_DESCRIPTION_MAX : REJECTED_DESCRIPTION_MAX),
        };
        const valid = canonicalPostingSchema.safeParse(trimmed);
        if (!valid.success) {
          log(`  skipped malformed posting ${posting.sourceJobId} from ${source.displayName}: ${valid.error.issues[0]?.message}`);
          continue;
        }
        relevant += 1;
        output.postings.push({ sourceId: source.sourceId, posting: valid.data, prescreen: result });
      }
      output.sources.push({
        sourceId: source.sourceId,
        status: "ok",
        postingCount: seen.length,
        relevantCount: relevant,
        error: null,
        seenSourceJobIds: seen,
      });
      log(`  ${source.displayName}: ${seen.length} postings${seen.length !== postings.length ? ` (${postings.length} read)` : ""}, ${relevant} in a category`);
    } catch (err) {
      const notFound = err instanceof BoardNotFoundError || (err as { notFound?: boolean }).notFound === true;
      output.sources.push({
        sourceId: source.sourceId,
        status: notFound ? "not_found" : "error",
        postingCount: 0,
        relevantCount: 0,
        error: (err as Error).message.slice(0, 500),
        seenSourceJobIds: [],
      });
      log(`  ${source.displayName}: ${notFound ? "board not found" : `error — ${(err as Error).message}`}`);
    }
    await new Promise((r) => setTimeout(r, 400)); // be polite to public APIs
  }
  return output;
}
