import {
  SHA_HEAD_1,
  SHA_HEAD_2,
  baseEnv,
  baseFakes,
  fastReviewModelRules,
  issueCommentPayload,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "intake/pr-review-cadence-once-vs-every-push",
  title: "Every-push synchronize during running slash review stamps pushFollowUp without superseding",
  area: "intake",
  description:
    "Starts a slash /review on web+worker held at the recon model barrier, delivers pull_request.synchronize under FEATURE_REVIEW_CADENCE=every_push, verifies payload.pushFollowUp is stamped on the running slash review without superseding it, then releases the barrier.",
  tags: ["pull_request", "cadence", "every_push", "slash", "pushFollowUp", "barrier"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "intake/pr-review-cadence-once-vs-every-push",
  roles: ["web", "worker"],
  env: baseEnv({
    FEATURE_REVIEW: "auto",
    FEATURE_REVIEW_CADENCE: "every_push",
  }),
  fakes: baseFakes({
    model: {
      rules: fastReviewModelRules([
        {
          id: "hold-recon-once",
          match: { phase: "recon" },
          times: 1,
          holdBarrier: "slash_recon_in_flight",
          respond: {
            toolCalls: [
              {
                id: "call_recon_brief_1",
                name: "submit_brief",
                arguments: {
                  intent: "Add math helpers to src/index.ts",
                  architectureNotes: "Single module math utilities",
                  riskAreas: ["Arithmetic edge cases"],
                  fileMap: [{ path: "src/index.ts", role: "math helpers" }],
                  specialistFocus: {
                    correctness: "Check arithmetic edge cases",
                    security: "None",
                    quality: "None",
                    tests: "Check unit test coverage",
                  },
                },
              },
            ],
          },
        },
      ]),
    },
  }),

  steps: [
    {
      type: "webhook",
      label: "invoke /review to start a running slash review",
      event: "issue_comment",
      delivery: "cadence-ep-slash-1",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7101,
        body: "/review",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "barrier",
      label: "wait until worker enters running state and hits recon model call",
      action: "waitReached",
      name: "slash_recon_in_flight",
      timeoutMs: 15000,
    },
    {
      type: "webhook",
      label: "deliver synchronize while slash review is running under every_push",
      event: "pull_request",
      delivery: "cadence-ep-sync-1",
      payload: pullRequestPayload({
        action: "synchronize",
        prNumber: 1,
        before: SHA_HEAD_1,
        headSha: SHA_HEAD_2,
        updatedAt: "2026-01-15T12:02:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "dbSnapshot",
      label: "while-slash-review-running-with-push-followup",
      tables: ["agent_work_items", "pr_actor_leases", "webhook_events"],
    },
    {
      type: "barrier",
      label: "release recon model barrier so slash review and follow-up complete",
      action: "release",
      name: "slash_recon_in_flight",
      timeoutMs: 10000,
    },
    {
      type: "waitForQuiescence",
      label: "wait for slash review and push follow-up review to drain",
      timeoutMs: 20000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "invoke /review to start a running slash review", status: 200 },
      { label: "deliver synchronize while slash review is running under every_push", status: 200 },
    ],
    httpCalls: [
      { service: "github", method: "GET", pathPattern: "^/app$", minCount: 1 },
      { service: "model", method: "POST", pathPattern: "/v1/chat/completions$", minCount: 1 },
    ],
    gitCalls: [],
    logs: [
      { event: "webhook_handled", minCount: 2 },
    ],
    dbRows: [
      {
        table: "webhook_events",
        where: {
          dedupe_key: "delivery:cadence-ep-slash-1",
          processing_decision: "slash_review",
        },
        minCount: 1,
      },
      {
        table: "webhook_events",
        where: {
          dedupe_key: "delivery:cadence-ep-sync-1",
          processing_decision: "automated_review_supersede_requested",
        },
        minCount: 1,
      },
      {
        table: "agent_work_items",
        where: { resource_key: "acme/demo#1", type: "review", source: "slash" },
        minCount: 1,
      },
    ],
  },
};
