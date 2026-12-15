import { openHumanAction, type Queryable } from "@ra/database";

// Bounds on how far the agency widens what it reads without a human decision.
// A verified public board may start being read automatically, but only this
// many per week and never past the total; beyond that it waits as a proposal.
export const SOURCE_CAPS = {
  activationsPerWeek: 10,
  maxEnabledSources: 400,
  /** A source producing no in-scope role for this long is proposed for pausing. */
  idleDays: 60,
} as const;

/**
 * A model's suggestion sometimes carries its own working-out ("Folgers? no -
 * Zatarain's", "Textron? placeholder"). Those are not employers.
 */
export function isPlausibleEmployerName(name: string): boolean {
  const n = name.trim();
  if (n.length < 2 || n.length > 120) return false;
  return !/\?|placeholder|\bTBD\b|…|\.\.\.|\s-\s*$|\bno\s+-\s/i.test(n);
}

/** Whether one more automatically verified source may be switched on now. */
export async function activationAllowed(db: Queryable): Promise<{ ok: true } | { ok: false; reason: string }> {
  const { rows } = await db.query<{ enabled: number; recent: number }>(
    `SELECT (SELECT count(*) FROM discovery_sources WHERE enabled)::int AS enabled,
            (SELECT count(*) FROM employer_watchlist
              WHERE origin <> 'manual' AND status = 'active' AND discovery_source_id IS NOT NULL
                AND created_at > now() - interval '7 days')::int AS recent`,
  );
  const { enabled, recent } = rows[0]!;
  if (enabled >= SOURCE_CAPS.maxEnabledSources) {
    return { ok: false, reason: `the agency already reads ${enabled} sources, the most it switches on by itself` };
  }
  if (recent >= SOURCE_CAPS.activationsPerWeek) {
    return { ok: false, reason: `${recent} sources were already switched on automatically this week (the limit is ${SOURCE_CAPS.activationsPerWeek})` };
  }
  return { ok: true };
}

/**
 * Propose pausing sources that have produced nothing in scope for a while.
 * Only proposes: pausing is Walid's decision, made on the Discovery page.
 */
export async function proposeIdleSourcePauses(db: Queryable): Promise<number> {
  const { rows } = await db.query<{ id: string; display_name: string; adapter: string; seen: number }>(
    `SELECT s.id, s.display_name, s.adapter,
            (SELECT count(DISTINCT p.job_id) FROM job_postings p WHERE p.source_id = s.id AND p.first_seen_at > now() - make_interval(days => $1))::int AS seen
       FROM discovery_sources s
      WHERE s.enabled AND s.created_at < now() - make_interval(days => $1) AND s.last_status = 'ok'
        AND NOT EXISTS (
          SELECT 1 FROM job_postings p JOIN jobs j ON j.id = p.job_id
           WHERE p.source_id = s.id AND NOT j.is_test AND j.pipeline_status <> 'prescreen_rejected'
             AND j.first_seen_at > now() - make_interval(days => $1))
        -- Once dismissed, don't ask again for 90 days.
        AND NOT EXISTS (
          SELECT 1 FROM human_actions h
           WHERE h.dedupe_key = 'source-idle:' || s.id AND h.status = 'dismissed' AND h.created_at > now() - interval '90 days')
      ORDER BY s.display_name`,
    [SOURCE_CAPS.idleDays],
  );
  for (const s of rows) {
    await openHumanAction(db, {
      kind: "agent_proposal",
      title: `Pause ${s.display_name}?`,
      detail:
        `In the last ${SOURCE_CAPS.idleDays} days this ${s.adapter} source listed ${s.seen} new role(s) and none passed the prescreen. ` +
        `Pausing it stops the daily fetch; it can be switched back on from the Discovery page at any time. Nothing changes unless you pause it.`,
      priority: "low",
      dedupeKey: `source-idle:${s.id}`,
      requiredAction: "Pause the source on the Discovery page, or dismiss this to keep reading it.",
    });
  }
  return rows.length;
}
