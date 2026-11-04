import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  issueCommentPayload,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/concurrent-webhook-and-slash-races",
  title: "Barrier-ordered concurrent webhook deliveries and concurrent /review, /review force, and /cancel slash races",
  area: "hostile",
  description:
    "Exercises H-CONC-01 and H-CONC-02 using deterministic barriers (zero timing sleeps): (1) concurrent identical X-GitHub-Delivery requests racing for the intake uniqueness constraint (orderMode: 'outcome_set'); (2) barrier-ordered concurrent /review, /review force, and /cancel commands on the same PR scope.",
  tags: ["hostile", "concurrency", "races", "dedupe", "slash-commands"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/concurrent-webhook-and-slash-races",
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
    // 1. H-CONC-01: Two simultaneous deliveries with the SAME X-GitHub-Delivery ID racing at intake
    {
      type: "concurrent",
      label: "concurrent identical X-GitHub-Delivery race",
      orderMode: "outcome_set",
      branches: [
        {
          id: "dup-race-a",
          step: {
            type: "webhook",
            label: "delivery race branch A",
            event: "pull_request",
            delivery: "c6000001-0000-4000-8000-000000000001",
            payload: pullRequestPayload({
              action: "opened",
              headSha: SHA2,
              baseSha: SHA1,
            }),
            signature: "valid",
          },
        },
        {
          id: "dup-race-b",
          step: {
            type: "webhook",
            label: "delivery race branch B",
            event: "pull_request",
            delivery: "c6000001-0000-4000-8000-000000000001",
            payload: pullRequestPayload({
              action: "opened",
              headSha: SHA2,
              baseSha: SHA1,
            }),
            signature: "valid",
          },
        },
      ],
    },
    {
      type: "waitForQuiescence",
      label: "wait for initial review from deduplicated race to complete",
      timeoutMs: 15000,
    },

    // 2. H-CONC-02: Barrier-ordered /review then /review force then /cancel on same PR scope
    {
      type: "concurrent",
      label: "barrier-ordered /review, /review force, and /cancel sequence",
      orderMode: "strict",
      branches: [
        {
          id: "slash-1-review",
          signalBarrierOnStart: "slash-1-started",
          step: {
            type: "webhook",
            label: "concurrent /review command",
            event: "issue_comment",
            delivery: "c6000001-0000-4000-8000-000000000002",
            payload: issueCommentPayload({
              commentId: 7601,
              body: "/review",
              authorAssociation: "MEMBER",
            }),
            signature: "valid",
            expectStatus: 202,
          },
        },
        {
          id: "slash-2-review-force",
          waitForBarrier: "slash-1-started",
          signalBarrierOnStart: "slash-2-started",
          step: {
            type: "webhook",
            label: "concurrent /review force command",
            event: "issue_comment",
            delivery: "c6000001-0000-4000-8000-000000000003",
            payload: issueCommentPayload({
              commentId: 7602,
              body: "/review force",
              authorAssociation: "MEMBER",
            }),
            signature: "valid",
            expectStatus: 202,
          },
        },
        {
          id: "slash-3-cancel",
          waitForBarrier: "slash-2-started",
          step: {
            type: "webhook",
            label: "concurrent /cancel command",
            event: "issue_comment",
            delivery: "c6000001-0000-4000-8000-000000000004",
            payload: issueCommentPayload({
              commentId: 7603,
              body: "/cancel",
              authorAssociation: "MEMBER",
            }),
            signature: "valid",
            expectStatus: 202,
          },
        },
      ],
    },
    {
      type: "waitForQuiescence",
      label: "wait for slash command race to settle",
      timeoutMs: 15000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "concurrent /review command", status: 202 },
      { label: "concurrent /review force command", status: 202 },
      { label: "concurrent /cancel command", status: 202 },
    ],
    logs: [
      { event: "webhook_received", minCount: 4 },
    ],
    dbRows: [
      {
        table: "webhook_events",
        where: { delivery_id: "c6000001-0000-4000-8000-000000000001" },
        minCount: 1,
      },
      {
        table: "webhook_delivery_duplicates",
        where: { delivery_id: "c6000001-0000-4000-8000-000000000001" },
        minCount: 1,
      },
    ],
  },
};
