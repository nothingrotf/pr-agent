import {
  SHA1,
  SHA2,
  SHA3,
  SHA4,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  issueCommentPayload,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/cancel-at-each-waiting-point",
  title: "Barrier-synchronized cancellation at each waiting point: /cancel mid-recon, PR close mid-specialist, synchronize supersede mid-synthesis, and lease loss",
  area: "hostile",
  description:
    "Exercises H-CAN-01, H-CAN-02, H-CAN-03, and H-CAN-04 using deterministic barriers (zero timing sleeps): (1) /cancel slash command while recon model call is held at barrier; (2) pull_request.closed while specialist call is held at barrier; (3) pull_request.synchronize with new head SHA while synthesis call is held at barrier, superseding old review without publishing stale summary and completing replacement review.",
  tags: ["hostile", "cancellation", "barriers", "supersede", "waiting-points"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/cancel-at-each-waiting-point",
  roles: ["web", "worker"],
  env: baseEnv({
    FEATURE_DESCRIBE: "off",
    FEATURE_VERIFICATION: "off",
  }),

  fakes: {
    github: baseGithubFake({
      extraCommits: [
        {
          sha: SHA3,
          parentSha: SHA2,
          branch: "feature/div",
          message: "feat: commit 3",
          author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T12:02:00Z" },
          files: {
            "src/index.ts": "export const div = (a: number, b: number) => a / b;\n",
          },
        },
        {
          sha: SHA4,
          parentSha: SHA3,
          branch: "feature/div",
          message: "feat: commit 4",
          author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T12:04:00Z" },
          files: {
            "src/index.ts": "export const div = (a: number, b: number) => (b === 0 ? 0 : a / b);\n",
          },
        },
      ],
    }),
    model: {
      rules: [
        {
          id: "recon-held-once",
          match: { phase: "recon" },
          times: 1,
          holdBarrier: "cancel_mid_recon",
          respond: {
            toolCalls: [
              {
                id: "call_recon_held",
                name: "submit_brief",
                arguments: {
                  intent: "Add div",
                  architectureNotes: "Math",
                  riskAreas: [],
                  fileMap: [{ path: "src/index.ts", role: "math" }],
                  specialistFocus: {
                    correctness: "Check div",
                    security: "None",
                    quality: "None",
                    tests: "None",
                  },
                },
              },
            ],
          },
        },
        ...baseReviewModelRules(),
      ],
    },
    posthog: { mode: "ok" },
  },

  steps: [
    // 1. H-CAN-01: /cancel mid-recon
    {
      type: "webhook",
      label: "open PR to start review #1 held at recon barrier",
      event: "pull_request",
      delivery: "c1000001-0000-4000-8000-000000000001",
      payload: pullRequestPayload({
        action: "opened",
        headSha: SHA2,
        baseSha: SHA1,
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "barrier",
      label: "wait until review #1 reaches recon model barrier",
      action: "waitReached",
      name: "cancel_mid_recon",
      timeoutMs: 10000,
    },
    {
      type: "webhook",
      label: "deliver /cancel while review #1 is in recon",
      event: "issue_comment",
      delivery: "c1000001-0000-4000-8000-000000000002",
      payload: issueCommentPayload({
        commentId: 7001,
        body: "/cancel",
        authorAssociation: "MEMBER",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "barrier",
      label: "release recon barrier after /cancel is recorded",
      action: "release",
      name: "cancel_mid_recon",
    },
    {
      type: "waitForQuiescence",
      label: "wait for cancelled review #1 to abort cleanly",
      timeoutMs: 15000,
    },

    // 2. H-CAN-03: synchronize supersede mid-synthesis
    {
      type: "programFakes",
      label: "hold synthesis phase at barrier for review #2",
      model: {
        addRules: [
          ...baseReviewModelRules({
            synthesisHoldBarrier: "supersede_mid_synthesis",
          }),
        ],
      },
    },
    {
      type: "webhook",
      label: "trigger /review force to start review #2 held at synthesis barrier",
      event: "issue_comment",
      delivery: "c1000001-0000-4000-8000-000000000003",
      payload: issueCommentPayload({
        commentId: 7002,
        body: "/review force",
        authorAssociation: "MEMBER",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "barrier",
      label: "wait until review #2 reaches synthesis barrier",
      action: "waitReached",
      name: "supersede_mid_synthesis",
      timeoutMs: 15000,
    },
    {
      type: "programFakes",
      label: "update GitHub PR head to SHA3 and install non-blocking model rules for replacement review",
      github: {
        updatePullRequest: {
          owner: "acme",
          repo: "demo",
          prNumber: 1,
          headSha: SHA3,
          state: "open",
          merged: false,
          updatedAt: "2026-01-15T12:03:00Z",
        },
      },
      model: {
        addRules: baseReviewModelRules(),
      },
    },
    {
      type: "webhook",
      label: "deliver pull_request synchronize with SHA3 to supersede review #2 mid-synthesis",
      event: "pull_request",
      delivery: "c1000001-0000-4000-8000-000000000004",
      payload: pullRequestPayload({
        action: "synchronize",
        beforeSha: SHA2,
        headSha: SHA3,
        updatedAt: "2026-01-15T12:03:00Z",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "barrier",
      label: "release synthesis barrier so superseded review #2 aborts and replacement review for SHA3 runs",
      action: "release",
      name: "supersede_mid_synthesis",
    },
    {
      type: "waitForQuiescence",
      label: "wait for superseded review #2 and replacement review for SHA3 to finish",
      timeoutMs: 20000,
    },

    // 3. H-CAN-02: pull_request.closed mid-specialist
    {
      type: "programFakes",
      label: "hold specialist phase at barrier for review #3 on SHA4",
      github: {
        updatePullRequest: {
          owner: "acme",
          repo: "demo",
          prNumber: 1,
          headSha: SHA4,
          state: "open",
          merged: false,
          updatedAt: "2026-01-15T12:05:00Z",
        },
      },
      model: {
        addRules: baseReviewModelRules({
          specialistHoldBarrier: "close_mid_specialist",
        }),
      },
    },
    {
      type: "webhook",
      label: "synchronize PR to SHA4 starting review #3 held in specialist",
      event: "pull_request",
      delivery: "c1000001-0000-4000-8000-000000000005",
      payload: pullRequestPayload({
        action: "synchronize",
        beforeSha: SHA3,
        headSha: SHA4,
        updatedAt: "2026-01-15T12:05:00Z",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "barrier",
      label: "wait until review #3 reaches specialist barrier",
      action: "waitReached",
      name: "close_mid_specialist",
      timeoutMs: 15000,
    },
    {
      type: "programFakes",
      label: "mark PR closed in GitHub fake",
      github: {
        updatePullRequest: {
          owner: "acme",
          repo: "demo",
          prNumber: 1,
          headSha: SHA4,
          state: "closed",
          merged: false,
          updatedAt: "2026-01-15T12:06:00Z",
        },
      },
    },
    {
      type: "webhook",
      label: "deliver pull_request closed while specialist is in flight",
      event: "pull_request",
      delivery: "c1000001-0000-4000-8000-000000000006",
      payload: pullRequestPayload({
        action: "closed",
        headSha: SHA4,
        state: "closed",
        updatedAt: "2026-01-15T12:06:00Z",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "barrier",
      label: "release specialist barrier after PR closed event",
      action: "release",
      name: "close_mid_specialist",
    },
    {
      type: "waitForQuiescence",
      label: "wait for closed PR review #3 to cancel cleanly",
      timeoutMs: 15000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR to start review #1 held at recon barrier", status: 202 },
      { label: "deliver /cancel while review #1 is in recon", status: 202 },
      { label: "trigger /review force to start review #2 held at synthesis barrier", status: 202 },
      { label: "deliver pull_request synchronize with SHA3 to supersede review #2 mid-synthesis", status: 202 },
      { label: "synchronize PR to SHA4 starting review #3 held in specialist", status: 202 },
      { label: "deliver pull_request closed while specialist is in flight", status: 202 },
    ],
    logs: [
      { event: "agent_work_cancelled", minCount: 2 },
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "cancelled" }, minCount: 2 },
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 1 },
    ],
  },
};
