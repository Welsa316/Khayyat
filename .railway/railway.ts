import { defineRailway, project, service } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "api";
export default defineRailway(() => {
  const api = service("api", {
    build: { buildCommand: "npm run build:railway", buildEnvironment: "V3", builder: "RAILPACK" },
    start: "NODE_ENV=production node --enable-source-maps apps/api/dist/server.js",
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    replicas: { "europe-west4-drams3a": 1 },
  });

  // Service variables (session secret, password hash, database URL) stay
  // unmanaged: they live in Railway and never in this public repository.
  return project("recruitment-agency", {
    // Emitted by `railway config migrate --variables unmanaged` (CLI 5.71); the
    // CLI engine reads it, but SDK 3.16.0's types do not declare it yet.
    // @ts-expect-error -- remove once the SDK types include `variables`
    variables: { managed: false },
    resources: [api],
  });
});
