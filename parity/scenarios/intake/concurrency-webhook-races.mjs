import {
  SHA_HEAD_1,
  baseEnv,
  baseFakes,
  issueCommentPayload,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "intake/concurrency-webhook-races",
  title: "Barrier-ordered concurrent webhook races across delivery_key, body_replay, slash_active, and ask quota",
  area: "intake",
  description:
    "Exercises concurrent POST /webhooks arrivals ordered deterministically via barriers (no timing delays): (1) identical X-GitHub-Delivery race, (2) identical body with distinct delivery IDs (body_replay race), (3) concurrent /review commands on the same PR, and (4) concurrent /ask commands racing for a single actor quota slot.",
  tags: ["concurrency", "race", "dedupe", "slash_active", "quota", "barrier"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "intake/concurrency-webhook-races",
  roles: ["web"],
  env: baseEnv({
    FEATURE_REVIEW: "auto",
    FEATURE_ASK: "auto",
    ASK_ACTOR_BURST: "1",
    ASK_ACTOR_MAX_OUTSTANDING: "1",
  }),
  fakes: baseFakes(),

  steps: [
    {
      type: "concurrent",
      label: "race 1: concurrent identical X-GitHub-Delivery deliveries",
      orderMode: "strict",
      branches: [
        {
          id: "deliv-race-a",
          signalBarrierOnStart: "deliv-race-a-started",
          step: {
            type: "webhook",
            label: "deliv-race branch A",
            event: "pull_request",
            delivery: "race-same-delivery-1",
            payload: pullRequestPayload({
              action: "opened",
              prNumber: 1,
              headSha: SHA_HEAD_1,
            }),
            expectStatus: 200,
          },
        },
        {
          id: "deliv-race-b",
          waitForBarrier: "deliv-race-a-started",
          step: {
            type: "webhook",
            label: "deliv-race branch B",
            event: "pull_request",
            delivery: "race-same-delivery-1",
            payload: pullRequestPayload({
              action: "opened",
              prNumber: 1,
              headSha: SHA_HEAD_1,
            }),
            expectStatus: 200,
          },
        },
      ],
    },
    {
      type: "concurrent",
      label: "race 2: concurrent identical body bytes with distinct delivery IDs (body_replay)",
      orderMode: "strict",
      branches: [
        {
          id: "replay-race-a",
          signalBarrierOnStart: "replay-race-a-started",
          step: {
            type: "webhook",
            label: "replay-race branch A",
            event: "pull_request",
            delivery: "race-replay-deliv-a",
            payload: pullRequestPayload({
              action: "opened",
              prNumber: 2,
              headSha: SHA_HEAD_1,
            }),
            expectStatus: 200,
          },
        },
        {
          id: "replay-race-b",
          waitForBarrier: "replay-race-a-started",
          step: {
            type: "webhook",
            label: "replay-race branch B",
            event: "pull_request",
            delivery: "race-replay-deliv-b",
            payload: pullRequestPayload({
              action: "opened",
              prNumber: 2,
              headSha: SHA_HEAD_1,
            }),
            expectStatus: 200,
          },
        },
      ],
    },
    {
      type: "concurrent",
      label: "race 3: concurrent /review slash commands on PR #1",
      orderMode: "strict",
      branches: [
        {
          id: "slash-race-a",
          signalBarrierOnStart: "slash-race-a-started",
          step: {
            type: "webhook",
            label: "slash-race /review branch A",
            event: "issue_comment",
            delivery: "race-slash-review-a",
            payload: issueCommentPayload({
              prNumber: 1,
              commentId: 7701,
              body: "/review first concurrent",
              authorAssociation: "MEMBER",
            }),
            expectStatus: 200,
          },
        },
        {
          id: "slash-race-b",
          waitForBarrier: "slash-race-a-started",
          step: {
            type: "webhook",
            label: "slash-race /review branch B",
            event: "issue_comment",
            delivery: "race-slash-review-b",
            payload: issueCommentPayload({
              prNumber: 1,
              commentId: 7702,
              body: "/review second concurrent",
              authorAssociation: "MEMBER",
            }),
            expectStatus: 200,
          },
        },
      ],
    },
    {
      type: "concurrent",
      label: "race 4: concurrent /ask commands racing for single actor quota slot (ASK_ACTOR_MAX_OUTSTANDING=1)",
      orderMode: "strict",
      branches: [
        {
          id: "ask-race-a",
          signalBarrierOnStart: "ask-race-a-started",
          step: {
            type: "webhook",
            label: "ask-race branch A",
            event: "issue_comment",
            delivery: "race-ask-a",
            payload: issueCommentPayload({
              prNumber: 1,
              commentId: 7703,
              body: "/ask First concurrent question?",
              userId: 210,
              userLogin: "racer",
              authorAssociation: "MEMBER",
            }),
            expectStatus: 200,
          },
        },
        {
          id: "ask-race-b",
          waitForBarrier: "ask-race-a-started",
          step: {
            type: "webhook",
            label: "ask-race branch B",
            event: "issue_comment",
            delivery: "race-ask-b",
            payload: issueCommentPayload({
              prNumber: 1,
              commentId: 7704,
              body: "/ask Second concurrent question?",
              userId: 210,
              userLogin: "racer",
              authorAssociation: "MEMBER",
            }),
            expectStatus: 200,
          },
        },
      ],
    },
    {
      type: "dbSnapshot",
      label: "after-concurrent-webhook-races",
      tables: "all",
    },
  ],

  reach: {
    webhookResponses: [
      { label: "deliv-race branch A", status: 200 },
      { label: "deliv-race branch B", status: 200 },
      { label: "replay-race branch A", status: 200 },
      { label: "replay-race branch B", status: 200 },
      { label: "slash-race /review branch A", status: 200 },
      { label: "slash-race /review branch B", status: 200 },
      { label: "ask-race branch A", status: 200 },
      { label: "ask-race branch B", status: 200 },
    ],
    httpCalls: [
      { service: "github", method: "GET", pathPattern: "^/app$", minCount: 1 },
    ],
    gitCalls: [],
    logs: [
      { event: "deduped_delivery", minCount: 2 },
      { event: "agent_work_enqueued", minCount: 4 },
      { event: "agent_work_throttled", minCount: 1 },
    ],
    dbRows: [
      {
        table: "webhook_delivery_duplicates",
        where: { dedupe_reason: "delivery_key" },
        minCount: 1,
      },
      {
        table: "webhook_delivery_duplicates",
        where: { dedupe_reason: "body_replay" },
        minCount: 1,
      },
      {
        table: "agent_work_items",
        where: { resource_key: "acme/demo#1", type: "review", source: "slash", status: "queued" },
        minCount: 1,
      },
      {
        table: "agent_work_items",
        where: { resource_key: "acme/demo#1", type: "ask", status: "queued" },
        minCount: 1,
      },
    ],
  },
};
