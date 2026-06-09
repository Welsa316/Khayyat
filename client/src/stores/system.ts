import { defineStore } from "pinia";
import type { HealthDto } from "@khayyat/shared";
import { api } from "../lib/api";

interface SystemState {
  server: boolean;
  db: boolean;
  ollama: boolean;
  checked: boolean;
  loading: boolean;
}

export const useSystemStore = defineStore("system", {
  state: (): SystemState => ({
    server: false,
    db: false,
    ollama: false,
    checked: false,
    loading: false,
  }),
  actions: {
    async checkHealth() {
      this.loading = true;
      try {
        const health = await api.get<HealthDto>("/health");
        this.server = health.server;
        this.db = health.db;
        this.ollama = health.ollama;
      } catch {
        this.server = false;
        this.db = false;
        this.ollama = false;
      } finally {
        this.checked = true;
        this.loading = false;
      }
    },
  },
});
