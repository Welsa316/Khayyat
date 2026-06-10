import type { JsonResume } from "../schemas/resume";
import type { ParsedJob } from "../schemas/job";
import type { MatchReport } from "../schemas/match";
import type { ScreeningAnswer } from "../schemas/screening";
import type { ApplicationStatus } from "../schemas/api";

// API response shapes (what the server serializes). Dates travel as ISO strings.

export interface ProfileDto {
  id: string;
  userId: string;
  label: string;
  data: JsonResume;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface JobDto {
  id: string;
  userId: string;
  title: string;
  company: string | null;
  rawText: string;
  parsed: ParsedJob | null;
  sourceUrl: string | null;
  createdAt: string;
}

export interface ApplicationDto {
  id: string;
  userId: string;
  profileId: string;
  jobDescriptionId: string;
  tailoredResume: JsonResume | null;
  coverLetter: string | null;
  screeningAnswers: ScreeningAnswer[] | null;
  matchReport: MatchReport | null;
  modelUsed: string | null;
  status: ApplicationStatus;
  createdAt: string;
  updatedAt: string;
  profile?: Pick<ProfileDto, "id" | "label">;
  jobDescription?: Pick<JobDto, "id" | "title" | "company">;
}

export interface SavedAnswerDto {
  id: string;
  userId: string;
  question: string;
  answer: string;
  tags: string[];
  createdAt: string;
}

export interface SettingsDto {
  ollamaBaseUrl: string;
  defaultModel: string;
}

export interface HealthDto {
  server: boolean;
  db: boolean;
  ollama: boolean;
}
