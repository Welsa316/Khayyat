import { createRouter, createWebHistory } from "vue-router";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "dashboard", component: () => import("../views/DashboardView.vue") },
    { path: "/profiles", name: "profiles", component: () => import("../views/ProfilesView.vue") },
    {
      path: "/profiles/new",
      name: "profile-new",
      component: () => import("../views/ProfileEditView.vue"),
    },
    {
      path: "/profiles/:id",
      name: "profile-edit",
      component: () => import("../views/ProfileEditView.vue"),
    },
    { path: "/jobs", name: "jobs", component: () => import("../views/JobsView.vue") },
    { path: "/jobs/new", name: "job-new", component: () => import("../views/JobNewView.vue") },
    { path: "/jobs/:id", name: "job-detail", component: () => import("../views/JobDetailView.vue") },
    { path: "/tailor", name: "tailor", component: () => import("../views/TailorView.vue") },
    {
      path: "/applications",
      name: "applications",
      component: () => import("../views/ApplicationsView.vue"),
    },
    { path: "/settings", name: "settings", component: () => import("../views/SettingsView.vue") },
  ],
});
