import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Db } from "@ra/database";
import express, { Router } from "express";
import type { Orchestrator } from "../orchestrator/loop.js";
import { AgencyOAuthProvider, SCOPES, verifyClientSecret } from "./oauth.js";
import { buildMcpServer, resolveExecutor } from "./server.js";

/**
 * The remote MCP endpoint (/mcp) and its OAuth authorization server, both
 * served by the API. Only mounted when PUBLIC_URL is configured; refuses all
 * tokens while the mcp_enabled flag is off.
 */
export function mcpRouter(db: Db, orchestrator: Orchestrator, timezone: string, publicUrl: string): Router {
  const issuer = new URL(publicUrl);
  const resource = new URL("/mcp", issuer);
  const provider = new AgencyOAuthProvider(db, resource);
  const router = Router();

  router.use(["/token", "/revoke"], express.urlencoded({ extended: false }), express.json({ limit: "20kb" }), verifyClientSecret(db));
  router.use(
    mcpAuthRouter({
      provider,
      issuerUrl: issuer,
      resourceServerUrl: resource,
      scopesSupported: [...SCOPES],
      resourceName: "Recruitment agency",
    }),
  );

  const bearer = requireBearerAuth({
    verifier: provider,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resource),
    expectedResource: resource,
  });

  router.all("/mcp", bearer, express.json({ limit: "1mb" }), async (req, res) => {
    const executor = await resolveExecutor(db, req.auth!);
    if (!executor) {
      res.status(403).json({ error: "This connection has no approved executor. Reconnect and approve it in the dashboard." });
      return;
    }
    // Stateless: one server and transport per request.
    const server = buildMcpServer(db, orchestrator, timezone, executor);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  return router;
}
