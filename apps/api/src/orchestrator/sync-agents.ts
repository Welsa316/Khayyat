import { createHash } from "node:crypto";
import { AGENTS } from "@ra/agents";
import type { Queryable } from "@ra/database";
import { z } from "zod";

/**
 * Seed agent_configs from the reviewed definitions. New agents are inserted
 * with their defaults (enabled when they have a task kind). Existing rows keep the
 * dashboard-tuned model, enabled flag and limits; descriptive fields and the
 * definition hash are refreshed so drift is visible.
 */
export async function syncAgentConfigs(db: Queryable): Promise<void> {
  for (const agent of AGENTS) {
    const hash = createHash("sha256")
      .update(
        JSON.stringify({
          prompt: agent.systemPrompt,
          tools: agent.tools,
          output: z.toJSONSchema(agent.outputSchema),
          permissions: agent.permissions,
        }),
      )
      .digest("hex");
    await db.query(
      `INSERT INTO agent_configs (agent_key, group_key, display_name, description, phase, model, fallback_model, effort,
                                  enabled, max_concurrency, timeout_seconds, max_turns, daily_run_limit, tools, definition_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (agent_key) DO UPDATE SET
         group_key = EXCLUDED.group_key, display_name = EXCLUDED.display_name, description = EXCLUDED.description,
         phase = EXCLUDED.phase, tools = EXCLUDED.tools, definition_hash = EXCLUDED.definition_hash`,
      [
        agent.key,
        agent.group,
        agent.displayName,
        agent.description,
        agent.phase,
        agent.model,
        agent.fallbackModel,
        agent.effort,
        agent.taskKind !== null,
        agent.limits.maxConcurrency,
        agent.limits.timeoutSeconds,
        agent.limits.maxTurns,
        agent.limits.dailyRunLimit,
        agent.tools,
        hash,
      ],
    );
  }
}
