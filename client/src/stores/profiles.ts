import { defineStore } from "pinia";
import type { CreateProfileInput, JsonResume, ProfileDto, UpdateProfileInput } from "@khayyat/shared";
import { api, ApiError } from "../lib/api";

interface ProfilesState {
  profiles: ProfileDto[];
  loading: boolean;
  error: string | null;
  /** Draft produced by /profiles/import, awaiting human review. */
  importDraft: JsonResume | null;
  importing: boolean;
  importError: string | null;
}

function message(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export const useProfilesStore = defineStore("profiles", {
  state: (): ProfilesState => ({
    profiles: [],
    loading: false,
    error: null,
    importDraft: null,
    importing: false,
    importError: null,
  }),
  getters: {
    defaultProfile: (state) => state.profiles.find((p) => p.isDefault) ?? state.profiles[0],
  },
  actions: {
    async fetchAll() {
      this.loading = true;
      this.error = null;
      try {
        this.profiles = await api.get<ProfileDto[]>("/profiles");
      } catch (err) {
        this.error = message(err, "Could not load profiles");
      } finally {
        this.loading = false;
      }
    },
    async fetchOne(id: string): Promise<ProfileDto | null> {
      try {
        return await api.get<ProfileDto>(`/profiles/${id}`);
      } catch {
        return null;
      }
    },
    async create(input: CreateProfileInput): Promise<ProfileDto> {
      const profile = await api.post<ProfileDto>("/profiles", input);
      await this.fetchAll();
      return profile;
    },
    async update(id: string, input: UpdateProfileInput): Promise<ProfileDto> {
      const profile = await api.put<ProfileDto>(`/profiles/${id}`, input);
      await this.fetchAll();
      return profile;
    },
    async importResume(rawText: string): Promise<boolean> {
      this.importing = true;
      this.importError = null;
      try {
        const { draft } = await api.post<{ draft: JsonResume }>("/profiles/import", { rawText });
        this.importDraft = draft;
        return true;
      } catch (err) {
        this.importError = message(err, "Import failed — is Ollama running?");
        return false;
      } finally {
        this.importing = false;
      }
    },
    clearImportDraft() {
      this.importDraft = null;
    },
  },
});
