import {
  SHA_HEAD_1,
  baseEnv,
  baseFakes,
  issueCommentPayload,
  pullRequestPayload,
  statusPayload,
} from "./fixtures/common.mjs";

export default {
  id: "intake/state-expiry-and-quota-window-reset",
  title: "Ask reservation release trigger, provider budget window expiry reset, and retention expiry across intake tables",
  area: "intake",
  description:
    "Drives ask execution to completion so release_ask_quota_reservation decrements outstanding_count and provider_tokens_reserved while charging provider_tokens_used; advances the clock past ASK_PROVIDER_BUDGET_WINDOW_SECONDS so the next /ask resets provider_tokens_used=0 and provider_window_started_at; then advances past retention cutoffs and runs agent-work-retention to expire webhook_events (cascading to webhook_event_replays), webhook_delivery_duplicates, pr_review_approvals, pr_head_ci_state, ask_quota_buckets, and terminal agent_work_items.",
  tags: ["ask", "quota", "retention", "expiry", "trigger", "clock"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "intake/state-expiry-and-quota-window-reset",
  roles: ["web", "worker"],
  env: baseEnv({
    FEATURE_REVIEW: "approval",
    FEATURE_DESCRIBE: "manual",
    FEATURE_ASK: "auto",
    ASK_ACTOR_BURST: "5",
    ASK_ACTOR_MAX_OUTSTANDING: "5",
    ASK_INSTALLATION_BURST: "1",
    ASK_INSTALLATION_REFILL_SECONDS: "60",
    ASK_PROVIDER_BUDGET_TOKENS: "1000",
    ASK_PROVIDER_RESERVATION_TOKENS: "600",
    ASK_PROVIDER_BUDGET_WINDOW_SECONDS: "120",
    RETENTION_ENABLED: "true",
    AGENT_WORK_RETENTION_SECONDS: "300",
    WEBHOOK_EVENTS_RETENTION_SECONDS: "300",
  }),
  fakes: baseFakes({
    model: {
      rules: [
        {
          id: "ask-answer-model",
          match: { phase: "ask" },
          respond: {
            content: "`div(a, b)` returns `a / b`.",
            text: "`div(a, b)` returns `a / b`.",
            usage: {
              inputTokens: 400,
              outputTokens: 300,
              promptTokens: 400,
              completionTokens: 300,
            },
          },
        },
      ],
    },
  }),

  steps: [
    {
      type: "webhook",
      label: "open fork PR #2 by NONE so pr_review_approvals is created in awaiting state",
      event: "pull_request",
      delivery: "exp-1-fork-open",
      payload: pullRequestPayload({
        action: "opened",
        prNumber: 2,
        authorAssociation: "NONE",
        headRepoId: 2002,
        baseRepoId: 1001,
        headSha: SHA_HEAD_1,
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "duplicate delivery of exp-1-fork-open records webhook_delivery_duplicates",
      event: "pull_request",
      delivery: "exp-1-fork-open",
      payload: pullRequestPayload({
        action: "opened",
        prNumber: 2,
        authorAssociation: "NONE",
        headRepoId: 2002,
        baseRepoId: 1001,
        headSha: SHA_HEAD_1,
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "close fork PR #2 so pr_review_approvals transitions to withdrawn",
      event: "pull_request",
      delivery: "exp-2-fork-close",
      payload: pullRequestPayload({
        action: "closed",
        prNumber: 2,
        state: "closed",
        merged: false,
        authorAssociation: "NONE",
        headRepoId: 2002,
        baseRepoId: 1001,
        headSha: SHA_HEAD_1,
        updatedAt: "2026-01-15T12:00:10Z",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "record status check on SHA_HEAD_1 in pr_head_ci_state",
      event: "status",
      delivery: "exp-3-status",
      payload: statusPayload({
        sha: SHA_HEAD_1,
        context: "ci/build",
        state: "success",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "submit Ask #1 on PR #1 (reserving 600 tokens and consuming 700 tokens on completion)",
      event: "issue_comment",
      delivery: "exp-4-ask-1",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7901,
        body: "/ask What does div(a, b) return?",
        userId: 220,
        userLogin: "eve",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "waitForQuiescence",
      label: "wait for Ask #1 to complete and fire release_ask_quota_reservation trigger",
      timeoutMs: 30000,
    },
    {
      type: "dbSnapshot",
      label: "after-ask-1-completed-and-reservation-released",
      tables: ["agent_work_items", "ask_quota_reservations", "ask_quota_buckets"],
    },
    {
      type: "webhook",
      label: "Ask #2 at t=0s after Ask #1 completion is throttled on installation_rate (outstanding=0, tokens=0)",
      event: "issue_comment",
      delivery: "exp-5-ask-throttled-installation-rate",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7902,
        body: "/ask What if b is negative?",
        userId: 220,
        userLogin: "eve",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "advanceClock",
      label: "advance clock by 60s to refill 1.0 installation token while staying inside 120s provider budget window",
      byMs: 60_000,
    },
    {
      type: "webhook",
      label: "Ask #3 at t=60s before window expiry is throttled on provider_budget (700 used + 600 reserved > 1000)",
      event: "issue_comment",
      delivery: "exp-6-ask-throttled-before-window-reset",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7903,
        body: "/ask What if b is 0?",
        userId: 220,
        userLogin: "eve",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "advanceClock",
      label: "advance clock by 120s (total 180s > ASK_PROVIDER_BUDGET_WINDOW_SECONDS=120s) to expire provider budget window",
      byMs: 120_000,
    },
    {
      type: "webhook",
      label: "Ask #4 at t=180s after window expiry resets provider_tokens_used=0 and is admitted",
      event: "issue_comment",
      delivery: "exp-7-ask-admitted-after-window-reset",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7904,
        body: "/ask Does div(a, b) throw on 0?",
        userId: 220,
        userLogin: "eve",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "waitForQuiescence",
      label: "wait for Ask #4 to complete so all ask buckets have outstanding_count=0 and reserved=0",
      timeoutMs: 30000,
    },
    {
      type: "advanceClock",
      label: "advance clock by 400s (> 300s retention cutoff) so all rows become eligible for retention expiry",
      byMs: 400_000,
    },
    {
      type: "execSql",
      label: "enqueue agent-work-retention job to trigger runRetention cleanup",
      sql: "INSERT INTO pgboss.job (name, data) VALUES ('agent-work-retention', '{}'::jsonb)",
    },
    {
      type: "waitForQuiescence",
      label: "wait for retention job to delete expired rows across intake tables",
      timeoutMs: 30000,
    },
    {
      type: "dbSnapshot",
      label: "after-retention-expiry-cleanup",
      tables: "all",
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open fork PR #2 by NONE so pr_review_approvals is created in awaiting state", status: 200 },
      { label: "duplicate delivery of exp-1-fork-open records webhook_delivery_duplicates", status: 200 },
      { label: "close fork PR #2 so pr_review_approvals transitions to withdrawn", status: 200 },
      { label: "record status check on SHA_HEAD_1 in pr_head_ci_state", status: 200 },
      {
        label: "submit Ask #1 on PR #1 (reserving 600 tokens and consuming 700 tokens on completion)",
        status: 200,
      },
      {
        label: "Ask #2 at t=0s after Ask #1 completion is throttled on installation_rate (outstanding=0, tokens=0)",
        status: 200,
      },
      {
        label: "Ask #3 at t=60s before window expiry is throttled on provider_budget (700 used + 600 reserved > 1000)",
        status: 200,
      },
      {
        label: "Ask #4 at t=180s after window expiry resets provider_tokens_used=0 and is admitted",
        status: 200,
      },
    ],
    httpCalls: [
      { service: "github", method: "POST", pathPattern: "^/repos/acme/demo/issues/1/comments$", minCount: 2 },
    ],
    gitCalls: [
      { argsContain: ["clone"], minCount: 1 },
    ],
    logs: [
      { event: "agent_work_enqueued", minCount: 2 },
      { event: "agent_work_throttled", minCount: 2 },
      { event: "retention_cleanup", minCount: 1 },
    ],
    dbRows: [
      {
        table: "pr_review_lifecycle",
        where: { resource_key: "acme/demo#2", state: "closed" },
        minCount: 1,
      },
    ],
  },
};
