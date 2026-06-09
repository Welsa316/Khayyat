import { defineStore } from "pinia";
import type { ApplicationDto, ApplicationStatus } from "@khayyat/shared";
import { api, ApiError } from "../lib/api";

interface ApplicationsState {
  applications: ApplicationDto[];
  loading: boolean;
  error: string | null;
  statusFilter: ApplicationStatus | "all";
}

export const useApplicationsStore = defineStore("applications", {
  state: (): ApplicationsState => ({
    applications: [],
    loading: false,
    error: null,
    statusFilter: "all",
  }),
  getters: {
    filtered(state): ApplicationDto[] {
      if (state.statusFilter === "all") return state.applications;
      return state.applications.filter((a) => a.status === state.statusFilter);
    },
    countByStatus(state): Record<string, number> {
      const counts: Record<string, number> = {};
      for (const app of state.applications) {
        counts[app.status] = (counts[app.status] ?? 0) + 1;
      }
      return counts;
    },
  },
  actions: {
    async fetchAll() {
      this.loading = true;
      this.error = null;
      try {
        this.applications = await api.get<ApplicationDto[]>("/applications");
      } catch (err) {
        this.error = err instanceof ApiError ? err.message : "Could not load applications";
      } finally {
        this.loading = false;
      }
    },
    async fetchOne(id: string): Promise<ApplicationDto | null> {
      try {
        return await api.get<ApplicationDto>(`/applications/${id}`);
      } catch {
        return null;
      }
    },
    async setStatus(id: string, status: ApplicationStatus) {
      const updated = await api.put<ApplicationDto>(`/applications/${id}`, { status });
      this.applications = this.applications.map((a) => (a.id === id ? updated : a));
    },
  },
});
