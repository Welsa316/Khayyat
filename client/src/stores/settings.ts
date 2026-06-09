import { defineStore } from "pinia";
import type { SettingsDto } from "@khayyat/shared";
import { api, ApiError } from "../lib/api";

interface SettingsState {
  ollamaBaseUrl: string;
  defaultModel: string;
  models: string[];
  loading: boolean;
  modelsError: string | null;
  saving: boolean;
  saveError: string | null;
  saved: boolean;
}

export const useSettingsStore = defineStore("settings", {
  state: (): SettingsState => ({
    ollamaBaseUrl: "",
    defaultModel: "",
    models: [],
    loading: false,
    modelsError: null,
    saving: false,
    saveError: null,
    saved: false,
  }),
  actions: {
    async load() {
      this.loading = true;
      try {
        const settings = await api.get<SettingsDto>("/settings");
        this.ollamaBaseUrl = settings.ollamaBaseUrl;
        this.defaultModel = settings.defaultModel;
        await this.loadModels();
      } finally {
        this.loading = false;
      }
    },
    async loadModels() {
      this.modelsError = null;
      try {
        const data = await api.get<{ models: string[] }>("/models");
        this.models = data.models;
      } catch (err) {
        this.models = [];
        this.modelsError = err instanceof ApiError ? err.message : "Could not load models";
      }
    },
    async save(input: { ollamaBaseUrl?: string; defaultModel?: string }) {
      this.saving = true;
      this.saveError = null;
      this.saved = false;
      try {
        const settings = await api.put<SettingsDto>("/settings", input);
        this.ollamaBaseUrl = settings.ollamaBaseUrl;
        this.defaultModel = settings.defaultModel;
        this.saved = true;
        setTimeout(() => (this.saved = false), 2000);
      } catch (err) {
        this.saveError = err instanceof ApiError ? err.message : "Could not save settings";
      } finally {
        this.saving = false;
      }
    },
  },
});
