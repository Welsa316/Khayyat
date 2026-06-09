import { z } from "zod";

// JSON Resume schema (https://jsonresume.org/schema). Kept permissive on purpose:
// every field optional, unknown keys preserved, dates as plain strings ("2021-03").
// LLM output is validated against this before anything is saved.

const dateString = z.string();

const resumeLocationObjectSchema = z
  .object({
    address: z.string().optional(),
    postalCode: z.string().optional(),
    city: z.string().optional(),
    countryCode: z.string().optional(),
    region: z.string().optional(),
  })
  .passthrough();

// LLMs sometimes emit location as a plain string ("Amman, Jordan") — accept it.
export const resumeLocationSchema = z.preprocess(
  (value) => (typeof value === "string" ? { address: value } : value),
  resumeLocationObjectSchema,
);

export const resumeProfileLinkSchema = z
  .object({
    network: z.string().optional(),
    username: z.string().optional(),
    url: z.string().optional(),
  })
  .passthrough();

export const resumeBasicsSchema = z
  .object({
    name: z.string().optional(),
    label: z.string().optional(),
    image: z.string().optional(),
    email: z.string().optional(),
    phone: z.string().optional(),
    url: z.string().optional(),
    summary: z.string().optional(),
    location: resumeLocationSchema.optional(),
    profiles: z.array(resumeProfileLinkSchema).optional(),
  })
  .passthrough();

export const resumeWorkSchema = z
  .object({
    name: z.string().optional(),
    position: z.string().optional(),
    url: z.string().optional(),
    location: z.string().optional(),
    startDate: dateString.optional(),
    endDate: dateString.optional(),
    summary: z.string().optional(),
    highlights: z.array(z.string()).optional(),
  })
  .passthrough();

export const resumeVolunteerSchema = z
  .object({
    organization: z.string().optional(),
    position: z.string().optional(),
    url: z.string().optional(),
    startDate: dateString.optional(),
    endDate: dateString.optional(),
    summary: z.string().optional(),
    highlights: z.array(z.string()).optional(),
  })
  .passthrough();

export const resumeEducationSchema = z
  .object({
    institution: z.string().optional(),
    url: z.string().optional(),
    area: z.string().optional(),
    studyType: z.string().optional(),
    startDate: dateString.optional(),
    endDate: dateString.optional(),
    score: z.string().optional(),
    courses: z.array(z.string()).optional(),
  })
  .passthrough();

export const resumeAwardSchema = z
  .object({
    title: z.string().optional(),
    date: dateString.optional(),
    awarder: z.string().optional(),
    summary: z.string().optional(),
  })
  .passthrough();

export const resumeCertificateSchema = z
  .object({
    name: z.string().optional(),
    date: dateString.optional(),
    issuer: z.string().optional(),
    url: z.string().optional(),
  })
  .passthrough();

export const resumeSkillSchema = z
  .object({
    name: z.string().optional(),
    level: z.string().optional(),
    keywords: z.array(z.string()).optional(),
  })
  .passthrough();

export const resumeLanguageSchema = z
  .object({
    language: z.string().optional(),
    fluency: z.string().optional(),
  })
  .passthrough();

export const resumeProjectSchema = z
  .object({
    name: z.string().optional(),
    description: z.string().optional(),
    highlights: z.array(z.string()).optional(),
    keywords: z.array(z.string()).optional(),
    startDate: dateString.optional(),
    endDate: dateString.optional(),
    url: z.string().optional(),
    roles: z.array(z.string()).optional(),
    entity: z.string().optional(),
    type: z.string().optional(),
  })
  .passthrough();

export const jsonResumeSchema = z
  .object({
    basics: resumeBasicsSchema.optional(),
    work: z.array(resumeWorkSchema).optional(),
    volunteer: z.array(resumeVolunteerSchema).optional(),
    education: z.array(resumeEducationSchema).optional(),
    awards: z.array(resumeAwardSchema).optional(),
    certificates: z.array(resumeCertificateSchema).optional(),
    skills: z.array(resumeSkillSchema).optional(),
    languages: z.array(resumeLanguageSchema).optional(),
    projects: z.array(resumeProjectSchema).optional(),
  })
  .passthrough();

const RESUME_SECTION_KEYS = [
  "basics",
  "work",
  "volunteer",
  "education",
  "awards",
  "certificates",
  "skills",
  "languages",
  "projects",
] as const;

// Stricter contract for LLM imports: jsonResumeSchema alone would accept any
// object (every section is optional), letting a weak model's junk through.
export const importedResumeSchema = jsonResumeSchema.refine(
  (resume) =>
    RESUME_SECTION_KEYS.some((key) => {
      const value = resume[key];
      if (Array.isArray(value)) return value.length > 0;
      return value !== undefined && value !== null && Object.keys(value).length > 0;
    }),
  { message: "No recognizable JSON Resume sections (basics, work, education, …) found" },
);

export type JsonResume = z.infer<typeof jsonResumeSchema>;
export type ResumeWork = z.infer<typeof resumeWorkSchema>;
export type ResumeSkill = z.infer<typeof resumeSkillSchema>;
