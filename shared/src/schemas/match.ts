import { z } from "zod";

const stringList = z
  .array(z.string())
  .nullish()
  .transform((v) => v ?? []);

export const matchReportSchema = z.object({
  score: z
    .number()
    .min(0)
    .max(100)
    .transform((n) => Math.round(n)),
  matchedKeywords: stringList,
  missingKeywords: stringList,
  gaps: stringList,
  suggestions: stringList,
});

export type MatchReport = z.infer<typeof matchReportSchema>;
