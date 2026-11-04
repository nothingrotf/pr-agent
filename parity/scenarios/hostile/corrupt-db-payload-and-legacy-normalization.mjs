import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/corrupt-db-payload-and-legacy-normalization",
  title: "Corrupted persisted agent_work_items JSONB payload failure and legacy field normalization",
  area: "hostile",
  description:
    "Exercises H-INP-07: (1) queued work item whose persisted payload violates parsePersistedPayload fails deterministically with agent_work.invalid_payload; (2) legacy staleHeadReplacementWorkItemId and review-<lens> strings normalize cleanly.",
  tags: ["hostile", "db", "corrupt-payload", "legacy-normalization"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/corrupt-db-payload-and-legacy-normalization",
  roles: ["web"],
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
      type: "webhook",
      label: "enqueue valid review item while worker is stopped",
      event: "pull_request",
      delivery: "b3000001-0000-4000-8000-000000000001",
      payload: pullRequestPayload({
        action: "opened",
        prNumber: 1,
        headSha: SHA2,
        baseSha: SHA1,
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "webhook",
      label: "enqueue second PR review item to corrupt its persisted payload",
      event: "pull_request",
      delivery: "b3000001-0000-4000-8000-000000000002",
      payload: pullRequestPayload({
        action: "opened",
        prNumber: 2,
        headSha: SHA2,
        baseSha: SHA1,
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "execSql",
      label: "inject legacy staleHeadReplacementWorkItemId on PR #1 and corrupt payload on PR #2",
      sql: `
        UPDATE agent_work_items
        SET payload = payload || '{"staleHeadReplacementWorkItemId": null}'::jsonb
        WHERE scope_key = 'acme/demo#1' AND work_type = 'review';

        UPDATE agent_work_items
        SET payload = '{"kind": "review", "schemaVersion": 999, "corrupted": true}'::jsonb
        WHERE scope_key = 'acme/demo#2' AND work_type = 'review';
      `,
      params: [],
    },
    {
      type: "instanceLifecycle",
      label: "start worker to process legacy-normalized PR #1 and corrupted PR #2",
      role: "worker",
      action: "start",
    },
    {
      type: "waitForQuiescence",
      label: "wait for both work items to settle",
      timeoutMs: 15000,
      tickClockMs: 500,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "enqueue valid review item while worker is stopped", status: 202 },
      { label: "enqueue second PR review item to corrupt its persisted payload", status: 202 },
    ],
    logs: [
      { event: "agent_work_failed", minCount: 1 },
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      {
        table: "agent_work_items",
        where: { scope_key: "acme/demo#2", status: "failed", error_code: "agent_work.invalid_payload" },
        minCount: 1,
      },
      {
        table: "agent_work_items",
        where: { scope_key: "acme/demo#1", status: "completed" },
        minCount: 1,
      },
    ],
  },
};
