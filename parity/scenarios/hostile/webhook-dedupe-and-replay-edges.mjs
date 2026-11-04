import {
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  issueCommentPayload,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/webhook-dedupe-and-replay-edges",
  title: "Webhook deduplication across delivery_key, missing delivery header body_key, and different-delivery-id body_replay",
  area: "hostile",
  description:
    "Exercises H-STATE-01: duplicate X-GitHub-Delivery (delivery_key), missing X-GitHub-Delivery fallback to body:<sha256> and duplicate (body_key), and different X-GitHub-Delivery with identical raw bytes triggering webhook_event_replays conflict rollback (body_replay).",
  tags: ["hostile", "dedupe", "replay", "state"],
  roles: ["web", "worker"],
  env: baseEnv(),
  fakes: {
    github: baseGithubFake(),
    model: { rules: baseReviewModelRules() },
    posthog: { mode: "ok" },
  },
  steps: [
    {
      type: "webhook",
      label: "initial pull_request.opened delivery deliv-1",
      event: "pull_request",
      delivery: "deliv-dedupe-1",
      payload: pullRequestPayload({ updatedAt: "2026-01-15T12:00:00Z" }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "exact duplicate delivery ID deliv-dedupe-1 (reason=delivery_key)",
      event: "pull_request",
      delivery: "deliv-dedupe-1",
      payload: pullRequestPayload({ updatedAt: "2026-01-15T12:00:00Z" }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "different delivery ID deliv-dedupe-2 with identical body bytes (reason=body_replay)",
      event: "pull_request",
      delivery: "deliv-dedupe-2",
      payload: pullRequestPayload({ updatedAt: "2026-01-15T12:00:00Z" }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "missing X-GitHub-Delivery header falls back to body:<sha256>",
      event: "issue_comment",
      delivery: null,
      payload: issueCommentPayload({ commentId: 5201, body: "/help" }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "second missing X-GitHub-Delivery with same body (reason=body_key)",
      event: "issue_comment",
      delivery: null,
      payload: issueCommentPayload({ commentId: 5201, body: "/help" }),
      expectStatus: 200,
    },
    {
      type: "waitForQuiescence",
      label: "drain review and help jobs",
    },
  ],
  reach: {
    webhookResponses: [
      { label: "initial pull_request.opened delivery deliv-1", status: 200 },
      { label: "exact duplicate delivery ID deliv-dedupe-1 (reason=delivery_key)", status: 200 },
      { label: "different delivery ID deliv-dedupe-2 with identical body bytes (reason=body_replay)", status: 200 },
      { label: "missing X-GitHub-Delivery header falls back to body:<sha256>", status: 200 },
      { label: "second missing X-GitHub-Delivery with same body (reason=body_key)", status: 200 },
    ],
    logs: [
      { event: "missing_delivery_id_using_body_hash", minCount: 2 },
    ],
    dbRows: [
      { table: "webhook_delivery_duplicates", where: { dedupe_reason: "delivery_key" }, minCount: 1 },
      { table: "webhook_delivery_duplicates", where: { dedupe_reason: "body_replay" }, minCount: 1 },
      { table: "webhook_delivery_duplicates", where: { dedupe_reason: "body_key" }, minCount: 1 },
    ],
  },
};
