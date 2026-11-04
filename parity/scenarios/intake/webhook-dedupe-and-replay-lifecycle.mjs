import {
  SHA_HEAD_1,
  SHA_HEAD_2,
  baseEnv,
  baseFakes,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "intake/webhook-dedupe-and-replay-lifecycle",
  title: "Webhook deduplication across delivery_key, body_key, and cross-delivery body_replay",
  area: "intake",
  description:
    "Verifies webhook_events, webhook_event_replays, and webhook_delivery_duplicates across exact delivery_key duplicates, missing X-GitHub-Delivery body_key duplicates, and cross-delivery body_replay duplicates.",
  tags: ["webhook", "dedupe", "replay", "idempotency"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "intake/webhook-dedupe-and-replay-lifecycle",
  roles: ["web"],
  env: baseEnv(),
  fakes: baseFakes(),

  steps: [
    {
      type: "webhook",
      label: "deliver initial pull_request opened with deliv-1",
      event: "pull_request",
      delivery: "deliv-1",
      payload: pullRequestPayload({ action: "opened", headSha: SHA_HEAD_1 }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "redeliver identical payload with same deliv-1 (delivery_key duplicate)",
      event: "pull_request",
      delivery: "deliv-1",
      payload: pullRequestPayload({ action: "opened", headSha: SHA_HEAD_1 }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "deliver identical payload bytes with new deliv-2 (body_replay duplicate)",
      event: "pull_request",
      delivery: "deliv-2",
      payload: pullRequestPayload({ action: "opened", headSha: SHA_HEAD_1 }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "deliver synchronize payload without X-GitHub-Delivery header (body:<sha256>)",
      event: "pull_request",
      delivery: null,
      payload: pullRequestPayload({
        action: "synchronize",
        before: SHA_HEAD_1,
        headSha: SHA_HEAD_2,
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "redeliver synchronize payload without X-GitHub-Delivery header (body_key duplicate)",
      event: "pull_request",
      delivery: null,
      payload: pullRequestPayload({
        action: "synchronize",
        before: SHA_HEAD_1,
        headSha: SHA_HEAD_2,
      }),
      expectStatus: 200,
    },
    {
      type: "dbSnapshot",
      label: "after-dedupe-and-replay-sequence",
      tables: "all",
    },
  ],

  reach: {
    webhookResponses: [
      { label: "deliver initial pull_request opened with deliv-1", status: 200 },
      { label: "redeliver identical payload with same deliv-1 (delivery_key duplicate)", status: 200 },
      { label: "deliver identical payload bytes with new deliv-2 (body_replay duplicate)", status: 200 },
      { label: "deliver synchronize payload without X-GitHub-Delivery header (body:<sha256>)", status: 200 },
      { label: "redeliver synchronize payload without X-GitHub-Delivery header (body_key duplicate)", status: 200 },
    ],
    httpCalls: [
      { service: "github", method: "GET", pathPattern: "^/app$", minCount: 1 },
    ],
    gitCalls: [],
    logs: [
      { event: "deduped_delivery", minCount: 3 },
      { event: "missing_delivery_id_using_body_hash", minCount: 2 },
    ],
    dbRows: [
      {
        table: "webhook_events",
        where: { dedupe_key: "delivery:deliv-1", processing_decision: "automated_review_enqueued" },
        minCount: 1,
      },
      {
        table: "webhook_events",
        where: { processing_decision: "automated_review_supersede_requested" },
        minCount: 1,
      },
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
        table: "webhook_delivery_duplicates",
        where: { dedupe_reason: "body_key" },
        minCount: 1,
      },
      {
        table: "webhook_event_replays",
        where: {},
        minCount: 2,
      },
    ],
  },
};
