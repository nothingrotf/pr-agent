import { withPgClient } from "../env/postgres.mjs";

function normalizeValue(val) {
  if (val instanceof Date) {
    return val.toISOString();
  }
  if (Array.isArray(val)) {
    return val.map(normalizeValue);
  }
  if (val && typeof val === "object" && !Buffer.isBuffer(val)) {
    const sorted = {};
    for (const key of Object.keys(val).sort()) {
      sorted[key] = normalizeValue(val[key]);
    }
    return sorted;
  }
  if (Buffer.isBuffer(val)) {
    return `\\x${val.toString("hex")}`;
  }
  return val;
}

export async function captureDbSnapshot({ dbName = "parity_scen" } = {}) {
  return withPgClient(dbName, async (client) => {
    const tablesRes = await client.query(`
      SELECT table_name
        FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_type = 'BASE TABLE'
       ORDER BY table_name ASC
    `);

    const publicTables = {};
    for (const { table_name: tableName } of tablesRes.rows) {
      const colsRes = await client.query(
        `
        SELECT column_name
          FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = $1
         ORDER BY ordinal_position ASC
      `,
        [tableName],
      );
      const colNames = colsRes.rows.map((r) => `"${r.column_name}"`);
      const orderBy = colNames.length > 0 ? `ORDER BY ${colNames.join(", ")}` : "";
      const rowsRes = await client.query(`SELECT * FROM public."${tableName}" ${orderBy}`);
      publicTables[tableName] = rowsRes.rows.map((row) => normalizeValue(row));
    }

    const pgbossState = {
      queues: [],
      schedules: [],
      jobs: [],
      warnings: [],
    };

    const pgbossExists = await client.query(
      `SELECT to_regclass('pgboss.job') IS NOT NULL AS exists`,
    );
    if (pgbossExists.rows[0]?.exists) {
      const queuesRes = await client.query(`
        SELECT name, policy, retry_limit, retry_delay, retry_backoff, retry_delay_max,
               expire_seconds, retention_seconds, deletion_seconds, dead_letter, partition
          FROM pgboss.queue
         ORDER BY name ASC
      `);
      pgbossState.queues = queuesRes.rows.map((r) => normalizeValue(r));

      const schedRes = await client.query(`
        SELECT name, key, cron, timezone, data, options
          FROM pgboss.schedule
         ORDER BY name ASC, key ASC
      `);
      pgbossState.schedules = schedRes.rows.map((r) => normalizeValue(r));

      const jobsRes = await client.query(`
        SELECT name, priority, data, state::text AS state, retry_limit, retry_count,
               retry_delay, retry_backoff, retry_delay_max, start_after, started_on,
               singleton_key, singleton_on, expire_seconds, deletion_seconds,
               completed_on, keep_until, output, dead_letter, policy
          FROM pgboss.job
         ORDER BY name ASC, created_on ASC, id ASC
      `);
      pgbossState.jobs = jobsRes.rows.map((r) => normalizeValue(r));

      const warnRes = await client.query(`
        SELECT type, message, data, created_on
          FROM pgboss.warning
         ORDER BY created_on ASC, id ASC
      `);
      pgbossState.warnings = warnRes.rows.map((r) => normalizeValue(r));
    }

    return {
      public: publicTables,
      pgboss: pgbossState,
    };
  });
}
