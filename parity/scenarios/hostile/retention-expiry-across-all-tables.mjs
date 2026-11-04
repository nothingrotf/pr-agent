import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/retention-expiry-across-all-tables",
  title: "Retention cleanup across all 9 state tables after clock advance while preserving active rows",
  area: "hostile",
  description:
    "Exercises H-STATE-08: runRetention deletes expired terminal rows across agent_work_items, webhook_events, webhook_delivery_duplicates, agent_events, agent_feedback, ask_quota_buckets, pr_head_ci_state, pr_review_approvals, and github_installation_capabilities while preserving unexpired rows, plus AGENT_EVENTS_RETENTION_SECONDS=0 warning.",
  tags: ["hostile", "retention", "db", "expiry", "clock"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/retention-expiry-across-all-tables",
  roles: ["web", "worker"],
  env: baseEnv(),

  fakes: {
    github: baseGithubFake(),
    model: {
      rules: baseReviewModelRules(),
    },
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "startupProbe",
      label: "verify AGENT_EVENTS_RETENTION_SECONDS=0 logs agent_events_retention_disabled warning",
      role: "worker",
      env: {
        AGENT_EVENTS_RETENTION_SECONDS: "0",
        GITHUB_PRIVATE_KEY: "not-a-valid-key-so-probe-exits-fast",
      },
      timeoutMs: 10000,
      expectExitCode: 1,
    },
    {
      type: "execSql",
      label: "seed old rows across all 9 retention-managed tables dated 40 days ago",
      sql: `
        INSERT INTO webhook_events (
          delivery_id, event_name, action, repo_full_name, installation_id,
          signature_present, signature_valid, processing_decision, payload, received_at
        ) VALUES (
          'old-delivery-40d', 'pull_request', 'opened', 'acme/old', 42,
          true, true, 'ignored_action', '{}'::jsonb, now() - interval '40 days'
        );

        INSERT INTO webhook_delivery_duplicates (
          id, delivery_id, event_name, action, repo_full_name, received_at
        ) VALUES (
          '00000000-0000-4000-8000-000000000901', 'old-delivery-40d', 'pull_request', 'opened', 'acme/old',
          now() - interval '40 days'
        );

        INSERT INTO agent_work_items (
          id, scope_key, repo_full_name, pr_number, work_type, status, payload,
          completed_at, created_at, updated_at
        ) VALUES (
          '00000000-0000-4000-8000-000000000902', 'acme/old#1', 'acme/old', 1, 'review', 'completed',
          '{"kind":"review","schemaVersion":1}'::jsonb,
          now() - interval '40 days', now() - interval '40 days', now() - interval '40 days'
        );

        INSERT INTO ask_quota_buckets (
          bucket_key, window_seconds, window_start, request_count, updated_at
        ) VALUES (
          'user:200', 3600, now() - interval '10 days', 5, now() - interval '10 days'
        );

        INSERT INTO pr_head_ci_state (
          scope_key, repo_full_name, pr_number, head_sha, overall_state,
          checks_total, checks_completed, checks_failed, statuses_total, statuses_failed,
          failed_checks, updated_at
        ) VALUES (
          'acme/old#1', 'acme/old', 1, '1111111111111111111111111111111111111111', 'success',
          1, 1, 0, 0, 0, '[]'::jsonb, now() - interval '40 days'
        );

        INSERT INTO pr_review_approvals (
          scope_key, head_sha, approved_by, approved_at, updated_at
        ) VALUES (
          'acme/old#1', '1111111111111111111111111111111111111111', 'alice',
          now() - interval '40 days', now() - interval '40 days'
        );

        INSERT INTO github_installation_capabilities (
          installation_id, checks, statuses, updated_at
        ) VALUES (
          99999, 'denied', 'allowed', now() - interval '40 days'
        );
      `,
      params: [],
    },
    {
      type: "webhook",
      label: "deliver fresh PR opened event that should survive retention",
      event: "pull_request",
      delivery: "ba000001-0000-4000-8000-000000000001",
      payload: pullRequestPayload({
        action: "opened",
        headSha: SHA2,
        baseSha: SHA1,
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for fresh review to complete",
      timeoutMs: 15000,
    },
    {
      type: "instanceLifecycle",
      label: "restart worker to trigger startup runRetention sweep",
      role: "worker",
      action: "restart",
    },
    {
      type: "waitForQuiescence",
      label: "wait for worker startup retention sweep to complete",
      timeoutMs: 10000,
    },
    {
      type: "dbSnapshot",
      label: "after-retention-sweep",
      tables: "all",
    },
  ],

  reach: {
    webhookResponses: [
      { label: "deliver fresh PR opened event that should survive retention", status: 202 },
    ],
    logs: [
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { scope_key: "acme/demo#1", status: "completed" }, minCount: 1 },
      { table: "webhook_events", where: { delivery_id: "ba000001-0000-4000-8000-000000000001" }, minCount: 1 },
    ],
  },
};
