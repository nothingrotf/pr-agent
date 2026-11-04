import pg from "pg";

const { Client } = pg;

export function getAdminPgConfig(dbName = "postgres") {
  return {
    host: process.env.PARITY_PG_HOST || "127.0.0.1",
    port: Number.parseInt(process.env.PARITY_PG_PORT || "5432", 10),
    user: process.env.PARITY_PG_USER || "pr_agent",
    password: process.env.PARITY_PG_PASSWORD || "pr_agent",
    database: dbName,
  };
}

export async function withPgClient(dbName, fn) {
  const client = new Client(getAdminPgConfig(dbName));
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

export async function createScenarioDatabase({
  dbName = "parity_scen",
  initialIso = "2026-01-15T12:00:00.000Z",
} = {}) {
  await withPgClient("postgres", async (admin) => {
    await admin.query(
      `SELECT pg_terminate_backend(pid)
         FROM pg_stat_activity
        WHERE datname = $1
          AND pid <> pg_backend_pid()`,
      [dbName],
    );
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}"`);
    await admin.query(`CREATE DATABASE "${dbName}"`);
  });

  await withPgClient(dbName, async (client) => {
    await client.query(`
      CREATE SCHEMA parity_sys;

      CREATE TABLE parity_sys.clock_state (
        id int PRIMARY KEY,
        current_ts timestamptz NOT NULL
      );

      INSERT INTO parity_sys.clock_state (id, current_ts)
      VALUES (1, $1::timestamptz);

      CREATE SEQUENCE parity_sys.uuid_seq START 1;

      CREATE TABLE parity_sys.rng_draws (
        draw_seq bigint PRIMARY KEY,
        source text NOT NULL,
        value text NOT NULL
      );

      CREATE OR REPLACE FUNCTION parity_sys.now()
      RETURNS timestamptz
      LANGUAGE sql
      STABLE
      AS $$
        SELECT current_ts FROM parity_sys.clock_state WHERE id = 1
      $$;

      CREATE OR REPLACE FUNCTION parity_sys.clock_timestamp()
      RETURNS timestamptz
      LANGUAGE sql
      VOLATILE
      AS $$
        SELECT current_ts FROM parity_sys.clock_state WHERE id = 1
      $$;

      CREATE OR REPLACE FUNCTION parity_sys.gen_random_uuid()
      RETURNS uuid
      LANGUAGE plpgsql
      VOLATILE
      AS $$
      DECLARE
        seq bigint;
        val uuid;
      BEGIN
        seq := nextval('parity_sys.uuid_seq');
        val := ('00000000-0000-4000-9000-' || lpad(to_hex(seq), 12, '0'))::uuid;
        INSERT INTO parity_sys.rng_draws (draw_seq, source, value)
        VALUES (seq, 'postgres.gen_random_uuid', val::text)
        ON CONFLICT (draw_seq) DO NOTHING;
        RETURN val;
      END;
      $$;

      CREATE OR REPLACE FUNCTION parity_sys.override_pgboss_job_now()
      RETURNS event_trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF EXISTS (
          SELECT 1
            FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'pgboss'
             AND p.proname = 'job_now'
             AND p.prosrc LIKE '%pg_catalog.now%'
        ) THEN
          EXECUTE 'CREATE OR REPLACE FUNCTION pgboss.job_now() RETURNS timestamptz LANGUAGE sql STABLE AS $fn$ SELECT current_ts FROM parity_sys.clock_state WHERE id = 1 $fn$';
        END IF;
      END;
      $$;

      CREATE EVENT TRIGGER parity_override_job_now_trg
        ON ddl_command_end
        WHEN TAG IN ('CREATE FUNCTION')
        EXECUTE FUNCTION parity_sys.override_pgboss_job_now();
    `, [initialIso]);

    await client.query(
      `ALTER DATABASE "${dbName}" SET search_path = parity_sys, public, pg_catalog`,
    );
    await client.query(`ALTER DATABASE "${dbName}" SET timezone = 'UTC'`);
  });
}

export async function setPostgresVirtualClock({ dbName = "parity_scen", isoTimestamp }) {
  await withPgClient(dbName, async (client) => {
    await client.query(
      `UPDATE parity_sys.clock_state SET current_ts = $1::timestamptz WHERE id = 1`,
      [isoTimestamp],
    );
  });
}

export async function execScenarioSql({ dbName = "parity_scen", sql, params = [] }) {
  return withPgClient(dbName, async (client) => {
    const res = await client.query(sql, params);
    return {
      command: res.command,
      rowCount: res.rowCount,
      rows: res.rows,
    };
  });
}

export async function readPostgresRngDraws({ dbName = "parity_scen" }) {
  return withPgClient(dbName, async (client) => {
    const seqRes = await client.query(
      `SELECT last_value, is_called FROM parity_sys.uuid_seq`,
    );
    const row = seqRes.rows[0];
    const totalDraws = row && row.is_called ? Number(row.last_value) : 0;
    const draws = [];
    for (let i = 1; i <= totalDraws; i++) {
      const val = `00000000-0000-4000-9000-${i.toString(16).padStart(12, "0")}`;
      draws.push({
        kind: "rng_draw",
        role: "postgres",
        source: "postgres.gen_random_uuid",
        counter: i,
        value: val,
        caller: "postgres",
      });
    }
    return draws;
  });
}

export async function queryWorkState({ dbName = "parity_scen" }) {
  return withPgClient(dbName, async (client) => {
    const pgbossExists = await client.query(
      `SELECT to_regclass('pgboss.job') IS NOT NULL AS exists`,
    );
    let runnableJobs = 0;
    let activeJobs = 0;
    let deferredJobs = 0;
    if (pgbossExists.rows[0]?.exists) {
      const jobCounts = await client.query(`
        SELECT
          count(*) FILTER (WHERE state IN ('created', 'retry') AND start_after <= parity_sys.now() AND name <> 'agent-work-retention')::int AS runnable,
          count(*) FILTER (WHERE state = 'active' AND name <> 'agent-work-retention')::int AS active,
          count(*) FILTER (WHERE state IN ('created', 'retry') AND start_after > parity_sys.now() AND name <> 'agent-work-retention')::int AS deferred
        FROM pgboss.job
      `);
      runnableJobs = jobCounts.rows[0]?.runnable ?? 0;
      activeJobs = jobCounts.rows[0]?.active ?? 0;
      deferredJobs = jobCounts.rows[0]?.deferred ?? 0;
    }

    const workTableExists = await client.query(
      `SELECT to_regclass('public.agent_work_items') IS NOT NULL AS exists`,
    );
    let queuedWorkItems = 0;
    let runningWorkItems = 0;
    if (workTableExists.rows[0]?.exists) {
      const workCounts = await client.query(`
        SELECT
          count(*) FILTER (WHERE status = 'queued')::int AS queued,
          count(*) FILTER (WHERE status = 'running')::int AS running
        FROM public.agent_work_items
      `);
      queuedWorkItems = workCounts.rows[0]?.queued ?? 0;
      runningWorkItems = workCounts.rows[0]?.running ?? 0;
    }

    return {
      runnableJobs,
      activeJobs,
      deferredJobs,
      queuedWorkItems,
      runningWorkItems,
    };
  });
}

export async function dropScenarioDatabase({ dbName = "parity_scen" }) {
  await withPgClient("postgres", async (admin) => {
    await admin.query(
      `SELECT pg_terminate_backend(pid)
         FROM pg_stat_activity
        WHERE datname = $1
          AND pid <> pg_backend_pid()`,
      [dbName],
    );
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}"`);
  });
}
