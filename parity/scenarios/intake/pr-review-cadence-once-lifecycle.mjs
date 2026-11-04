import {
  SHA_HEAD_1,
  SHA_HEAD_2,
  SHA_HEAD_3,
  baseEnv,
  baseFakes,
  fastReviewModelRules,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "intake/pr-review-cadence-once-lifecycle",
  title: "Review cadence 'once' replaces active auto review on push but ignores pushes after completion",
  area: "intake",
  description:
    "Under FEATURE_REVIEW=auto and FEATURE_REVIEW_CADENCE=once, verifies synchronize replaces an in-flight auto review (releasing lease and transferring progress_comment ownership) while a synchronize after completion does not enqueue a new review.",
  tags: ["pull_request", "cadence", "once", "supersede", "lease"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "intake/pr-review-cadence-once-lifecycle",
  roles: ["web", "worker"],
  env: baseEnv({
    FEATURE_REVIEW: "auto",
    FEATURE_REVIEW_CADENCE: "once",
  }),
  fakes: baseFakes({
    model: {
      rules: fastReviewModelRules([
        {
          id: "hold-first-auto-recon",
          match: { phase: "recon" },
          times: 1,
          holdBarrier: "auto_recon_in_flight",
          respond: {
            toolCalls: [
              {
                id: "call_recon_brief_once_1",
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
      label: "open PR #1 to start initial auto review",
      event: "pull_request",
      delivery: "once-1-open",
      payload: pullRequestPayload({
        action: "opened",
        prNumber: 1,
        headSha: SHA_HEAD_1,
        updatedAt: "2026-01-15T12:01:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "barrier",
      label: "wait until initial auto review is running in recon",
      action: "waitReached",
      name: "auto_recon_in_flight",
      timeoutMs: 15000,
    },
    {
      type: "webhook",
      label: "synchronize PR #1 to sha2 while first auto review is still active",
      event: "pull_request",
      delivery: "once-2-sync-active",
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
      label: "after-active-auto-review-superseded",
      tables: ["agent_work_items", "pr_actor_leases", "publish_records"],
    },
    {
      type: "barrier",
      label: "release recon barrier so superseded review exits and replacement completes",
      action: "release",
      name: "auto_recon_in_flight",
      timeoutMs: 10000,
    },
    {
      type: "waitForQuiescence",
      label: "wait for replacement auto review on sha2 to complete",
      timeoutMs: 20000,
    },
    {
      type: "webhook",
      label: "synchronize PR #1 to sha3 after auto review has completed under cadence=once",
      event: "pull_request",
      delivery: "once-3-sync-after-complete",
      payload: pullRequestPayload({
        action: "synchronize",
        prNumber: 1,
        before: SHA_HEAD_2,
        headSha: SHA_HEAD_3,
        updatedAt: "2026-01-15T12:05:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "waitForQuiescence",
      label: "verify no new review work item runs after completion under cadence=once",
      timeoutMs: 10000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR #1 to start initial auto review", status: 200 },
      { label: "synchronize PR #1 to sha2 while first auto review is still active", status: 200 },
      { label: "synchronize PR #1 to sha3 after auto review has completed under cadence=once", status: 200 },
    ],
    httpCalls: [
      { service: "github", method: "GET", pathPattern: "^/app$", minCount: 1 },
      { service: "model", method: "POST", pathPattern: "/v1/chat/completions$", minCount: 1 },
    ],
    gitCalls: [],
    logs: [
      { event: "agent_work_enqueued", minCount: 2 },
      { event: "webhook_handled", minCount: 3 },
    ],
    dbRows: [
      {
        table: "agent_work_items",
        where: { resource_key: "acme/demo#1", type: "review", status: "superseded" },
        minCount: 1,
      },
      {
        table: "agent_work_items",
        where: { resource_key: "acme/demo#1", type: "review", status: "completed" },
        minCount: 1,
      },
    ],
  },
};
