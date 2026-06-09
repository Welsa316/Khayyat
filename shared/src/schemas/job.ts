import { z } from "zod";

// LLM-facing: tolerate null/missing arrays (models drop empty sections), but
// reject wrong shapes so the retry path kicks in instead of saving garbage.
const stringList = z
  .array(z.string())
  .nullish()
  .transform((v) => v ?? []);

export const parsedJobSchema = z.object({
  title: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  company: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  requirements: stringList,
  responsibilities: stringList,
  skills: stringList,
  keywords: stringList,
});

export type ParsedJob = z.infer<typeof parsedJobSchema>;
