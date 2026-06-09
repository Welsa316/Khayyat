import { z } from "zod";
import { jsonResumeSchema } from "./resume";
import { screeningAnswersSchema } from "./screening";

// Request bodies, shared between server validation and client typing.

export const createProfileSchema = z.object({
  label: z.string().min(1, "Label is required"),
  data: jsonResumeSchema,
  isDefault: z.boolean().optional(),
});

export const updateProfileSchema = createProfileSchema.partial();

export const importProfileSchema = z.object({
  rawText: z.string().min(40, "Paste the full resume text"),
});

export const createJobSchema = z.object({
  title: z.string().min(1, "Title is required"),
  company: z.string().optional(),
  rawText: z.string().min(40, "Paste the full job description"),
  sourceUrl: z.string().optional(),
});

export const tailorPartSchema = z.enum(["resume", "coverLetter", "answers", "match"]);

export const tailorRequestSchema = z.object({
  profileId: z.string().min(1),
  jobId: z.string().min(1),
  parts: z.array(tailorPartSchema).min(1).optional(),
  questions: z.array(z.string().min(1)).optional(),
  applicationId: z.string().optional(),
});

export const applicationStatusSchema = z.enum(["draft", "ready", "applied", "archived"]);

export const updateApplicationSchema = z.object({
  tailoredResume: jsonResumeSchema.nullish(),
  coverLetter: z.string().nullish(),
  screeningAnswers: screeningAnswersSchema.nullish(),
  status: applicationStatusSchema.optional(),
});

export const createAnswerSchema = z.object({
  question: z.string().min(1),
  answer: z.string().min(1),
  tags: z.array(z.string()).default([]),
});

export const updateSettingsSchema = z.object({
  ollamaBaseUrl: z.string().url().optional(),
  defaultModel: z.string().min(1).optional(),
});

export type CreateProfileInput = z.infer<typeof createProfileSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type CreateJobInput = z.infer<typeof createJobSchema>;
export type TailorPart = z.infer<typeof tailorPartSchema>;
export type TailorRequest = z.infer<typeof tailorRequestSchema>;
export type ApplicationStatus = z.infer<typeof applicationStatusSchema>;
export type UpdateApplicationInput = z.infer<typeof updateApplicationSchema>;
export type CreateAnswerInput = z.infer<typeof createAnswerSchema>;
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
