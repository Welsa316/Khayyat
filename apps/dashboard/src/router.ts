import { createRouter, createWebHistory } from "vue-router";

let authenticated: boolean | null = null;
export function setAuthenticated(value: boolean) {
  authenticated = value;
}

export const NAV = [
  { group: "Operate", items: [
    { name: "overview", label: "Overview", path: "/" },
    { name: "actions", label: "Needs you", path: "/actions" },
    { name: "shortlist", label: "Shortlist", path: "/shortlist" },
    { name: "discovery", label: "Discovery", path: "/discovery" },
    { name: "pipeline", label: "Pipeline", path: "/pipeline" },
    { name: "communications", label: "Communications", path: "/communications" },
  ] },
  { group: "Agents", items: [
    { name: "activity", label: "Activity", path: "/activity" },
    { name: "agents", label: "Team", path: "/agents" },
  ] },
  { group: "Configure", items: [
    { name: "profile", label: "Candidate", path: "/profile" },
    { name: "autonomy", label: "Autonomy", path: "/autonomy" },
    { name: "scheduling", label: "Scheduling", path: "/scheduling" },
    { name: "watchlist", label: "Watchlist", path: "/watchlist" },
    { name: "settings", label: "Settings", path: "/settings" },
  ] },
  { group: "Insight", items: [
    { name: "reports", label: "Reports", path: "/reports" },
    { name: "metrics", label: "Metrics", path: "/metrics" },
    { name: "system", label: "System", path: "/system" },
  ] },
] as const;

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: () => ({ top: 0 }),
  routes: [
    { path: "/login", name: "login", component: () => import("./views/LoginView.vue"), meta: { public: true, title: "Sign in" } },
    { path: "/", name: "overview", component: () => import("./views/OverviewView.vue"), meta: { title: "Overview" } },
    { path: "/actions", name: "actions", component: () => import("./views/ActionsView.vue"), meta: { title: "Needs you" } },
    { path: "/shortlist", name: "shortlist", component: () => import("./views/ShortlistView.vue"), meta: { title: "Shortlist" } },
    { path: "/discovery", name: "discovery", component: () => import("./views/DiscoveryView.vue"), meta: { title: "Discovery" } },
    { path: "/jobs/:id", name: "job", component: () => import("./views/JobView.vue"), meta: { title: "Job" } },
    { path: "/pipeline", name: "pipeline", component: () => import("./views/PipelineView.vue"), meta: { title: "Pipeline" } },
    { path: "/applications/:id", name: "application", component: () => import("./views/ApplicationView.vue"), meta: { title: "Application" } },
    { path: "/communications", name: "communications", component: () => import("./views/CommunicationsView.vue"), meta: { title: "Communications" } },
    { path: "/activity", name: "activity", component: () => import("./views/ActivityView.vue"), meta: { title: "Activity" } },
    { path: "/activity/:runId", name: "run", component: () => import("./views/RunView.vue"), meta: { title: "Run" } },
    { path: "/agents", name: "agents", component: () => import("./views/AgentsView.vue"), meta: { title: "Team" } },
    { path: "/profile", name: "profile", component: () => import("./views/ProfileView.vue"), meta: { title: "Candidate" } },
    { path: "/profile/facts", name: "facts", component: () => import("./views/FactsView.vue"), meta: { title: "Verified facts" } },
    { path: "/watchlist", name: "watchlist", component: () => import("./views/WatchlistView.vue"), meta: { title: "Watchlist" } },
    { path: "/settings", name: "settings", component: () => import("./views/SettingsView.vue"), meta: { title: "Settings" } },
    { path: "/scheduling", name: "scheduling", component: () => import("./views/SchedulingView.vue"), meta: { title: "Scheduling" } },
    { path: "/autonomy", name: "autonomy", component: () => import("./views/AutonomyView.vue"), meta: { title: "Autonomy" } },
    { path: "/reports", name: "reports", component: () => import("./views/ReportsView.vue"), meta: { title: "Reports" } },
    { path: "/metrics", name: "metrics", component: () => import("./views/MetricsView.vue"), meta: { title: "Metrics" } },
    { path: "/system", name: "system", component: () => import("./views/SystemView.vue"), meta: { title: "System" } },
    { path: "/connect/:id", name: "connect", component: () => import("./views/ConnectView.vue"), meta: { title: "Connect a remote agent" } },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});

router.beforeEach(async (to) => {
  document.title = `${(to.meta.title as string) ?? "Agency"} · Recruitment operations`;
  if (to.meta.public) return true;
  if (authenticated === null) {
    try {
      const res = await fetch("/api/auth/me", { credentials: "same-origin" });
      authenticated = res.ok && ((await res.json()) as { authenticated: boolean }).authenticated;
    } catch {
      authenticated = false;
    }
  }
  return authenticated ? true : { name: "login", query: { redirect: to.fullPath } };
});
