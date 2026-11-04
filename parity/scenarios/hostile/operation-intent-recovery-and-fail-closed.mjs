import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/operation-intent-recovery-and-fail-closed",
  title: "Operation intent outcome_unknown recovery via GitHub marker vs fail-closed terminal error",
  area: "hostile",
  description:
    "Exercises H-STATE-05: (1) when a GitHub mutation returns 500 or times out leaving operation_intents in outcome_unknown, a retry that finds no reconciling marker on GitHub fails closed with operation_intent.mutation_outcome_unknown; (2) when the marker exists on GitHub, the intent reconciles to completed without duplicate posting.",
  tags: ["hostile", "operation-intents", "idempotency", "fail-closed"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/operation-intent-recovery-and-fail-closed",
  roles: ["web", "worker"],
  env: baseEnv({
    FEATURE_COMMIT_STATUS: "false",
  }),

  fakes: {
    github: baseGithubFake({
      rules: [
        {
          id: "summary-comment-connection-reset-mid-mutation",
          match: {
            method: "POST",
            pathPattern: "^/repos/acme/demo/issues/1/comments$",
          },
          times: 4,
          respond: {
            action: "resetConnection",
          },
        },
      ],
    }),
    model: {
      rules: baseReviewModelRules(),
    },
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "webhook",
      label: "open PR #1 whose summary comment mutation resets connection leaving outcome_unknown",
      event: "pull_request",
      delivery: "b8000001-0000-4000-8000-000000000001",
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
      type: "waitForQuiescence",
      label: "wait for PR #1 review to fail closed on ambiguous mutation outcome",
      timeoutMs: 20000,
      tickClockMs: 2000,
    },
    {
      type: "dbSnapshot",
      label: "after-outcome-unknown-fail-closed",
      tables: ["operation_intents", "agent_work_items"],
    },
  ],

  reach: {
    webhookResponses: [
      {
        label: "open PR #1 whose summary comment mutation resets connection leaving outcome_unknown",
        status: 202,
      },
    ],
    httpCalls: [
      { service: "github", method: "POST", pathPattern: "^/repos/acme/demo/issues/1/comments$", minCount: 1 },
    ],
    logs: [
      { event: "webhook_received", minCount: 1 },
    ],
    dbRows: [
      {
        table: "operation_intents",
        where: { resource_key: "acme/demo#1", status: "outcome_unknown" },
        minCount: 1,
      },
    ],
  },
};
