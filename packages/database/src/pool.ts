import pg from "pg";

export type Db = pg.Pool;
export type DbClient = pg.PoolClient;
/** Anything that can run a query: the pool or a client inside a transaction. */
export type Queryable = Pick<pg.Pool, "query">;

// Return BIGINT/NUMERIC as JS numbers. Every numeric column here (money,
// counts, scores) is far below 2^53, so this is safe and keeps DTOs simple.
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

export function createPool(connectionString: string, opts: { max?: number } = {}): Db {
  const local = /localhost|127\.0\.0\.1|\.railway\.internal/.test(connectionString);
  return new pg.Pool({
    connectionString,
    max: opts.max ?? 10,
    // Railway's public proxy requires TLS; private networking and local dev do not.
    ssl: local ? undefined : { rejectUnauthorized: false },
    idleTimeoutMillis: 30_000,
  });
}

export async function withTransaction<T>(db: Db, fn: (client: DbClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
