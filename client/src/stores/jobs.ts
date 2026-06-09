import { defineStore } from "pinia";
import type { CreateJobInput, JobDto } from "@khayyat/shared";
import { api, ApiError } from "../lib/api";

interface JobsState {
  jobs: JobDto[];
  loading: boolean;
  error: string | null;
  parsingId: string | null;
  parseError: string | null;
}

function message(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export const useJobsStore = defineStore("jobs", {
  state: (): JobsState => ({
    jobs: [],
    loading: false,
    error: null,
    parsingId: null,
    parseError: null,
  }),
  actions: {
    async fetchAll() {
      this.loading = true;
      this.error = null;
      try {
        this.jobs = await api.get<JobDto[]>("/jobs");
      } catch (err) {
        this.error = message(err, "Could not load jobs");
      } finally {
        this.loading = false;
      }
    },
    async fetchOne(id: string): Promise<JobDto | null> {
      try {
        return await api.get<JobDto>(`/jobs/${id}`);
      } catch {
        return null;
      }
    },
    async create(input: CreateJobInput): Promise<JobDto> {
      const job = await api.post<JobDto>("/jobs", input);
      await this.fetchAll();
      return job;
    },
    async parse(id: string): Promise<JobDto | null> {
      this.parsingId = id;
      this.parseError = null;
      try {
        const job = await api.post<JobDto>(`/jobs/${id}/parse`);
        this.jobs = this.jobs.map((j) => (j.id === job.id ? job : j));
        return job;
      } catch (err) {
        this.parseError = message(err, "Parse failed — is Ollama running?");
        return null;
      } finally {
        this.parsingId = null;
      }
    },
  },
});
