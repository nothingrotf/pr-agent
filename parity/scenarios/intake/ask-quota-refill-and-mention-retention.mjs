import {
  baseEnv,
  baseFakes,
  issueCommentPayload,
} from "./fixtures/common.mjs";

export default {
  id: "intake/ask-quota-refill-and-mention-retention",
  title: "Ask token-bucket rate throttling, clock-driven refill, and retained mention deduplication",
  area: "intake",
  description:
    "Exercises findRetainedAskForMention (already_exists_skipped when a retained ask work item already exists for the same commentId), actor_rate token-bucket exhaustion, deterministic refill via advanceClock, and subsequent provider_budget check.",
  tags: ["ask", "quota", "refill", "clock", "mention-retention"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "intake/ask-quota-refill-and-mention-retention",
  roles: ["web"],
  env: baseEnv({
    FEATURE_REVIEW: "manual",
    FEATURE_ASK: "auto",
    ASK_ACTOR_BURST: "1",
    ASK_ACTOR_REFILL_SECONDS: "60",
    ASK_ACTOR_MAX_OUTSTANDING: "5",
    ASK_REPO_BURST: "10",
    ASK_REPO_MAX_OUTSTANDING: "10",
    ASK_INSTALLATION_BURST: "10",
    ASK_INSTALLATION_MAX_OUTSTANDING: "10",
    ASK_PROVIDER_BUDGET_TOKENS: "1000",
    ASK_PROVIDER_RESERVATION_TOKENS: "600",
    ASK_PROVIDER_BUDGET_WINDOW_SECONDS: "300",
  }),
  fakes: baseFakes(),

  steps: [
    {
      type: "webhook",
      label: "admit Ask #1 on commentId=7601 consuming the single actor burst token",
      event: "issue_comment",
      delivery: "ask-refill-1-admit",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7601,
        body: "@pr-agent-test[bot] What is the time complexity of add(a, b)?",
        userId: 205,
        userLogin: "dave",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "second delivery for same commentId=7601 with updated issue title is skipped via findRetainedAskForMention",
      event: "issue_comment",
      delivery: "ask-refill-2-retained-mention",
      payload: {
        ...issueCommentPayload({
          prNumber: 1,
          commentId: 7601,
          body: "@pr-agent-test[bot] What is the time complexity of add(a, b)?",
          userId: 205,
          userLogin: "dave",
          authorAssociation: "MEMBER",
        }),
        issue: {
          number: 1,
          title: "feat: add divide function (updated title)",
          body: "Adds `div(a, b)` helper.",
          pull_request: { url: "https://api.github.com/repos/acme/demo/pulls/1" },
        },
      },
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "throttle Ask #2 on commentId=7602 at t=0 due to actor_rate (token_balance 0 < 1)",
      event: "issue_comment",
      delivery: "ask-refill-3-actor-rate",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7602,
        body: "/ask Does div(a, b) handle NaN?",
        userId: 205,
        userLogin: "dave",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "advanceClock",
      label: "advance virtual clock by 60s to refill 1.0 actor token",
      byMs: 60_000,
    },
    {
      type: "webhook",
      label: "after 60s refill, Ask #3 passes actor_rate and throttles on provider_budget (600 + 600 > 1000)",
      event: "issue_comment",
      delivery: "ask-refill-4-provider-budget-after-refill",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7603,
        body: "/ask Does div(a, b) handle Infinity?",
        userId: 205,
        userLogin: "dave",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "dbSnapshot",
      label: "after-ask-refill-and-mention-retention",
      tables: "all",
    },
  ],

  reach: {
    webhookResponses: [
      { label: "admit Ask #1 on commentId=7601 consuming the single actor burst token", status: 200 },
      {
        label: "second delivery for same commentId=7601 with updated issue title is skipped via findRetainedAskForMention",
        status: 200,
      },
      { label: "throttle Ask #2 on commentId=7602 at t=0 due to actor_rate (token_balance 0 < 1)", status: 200 },
      {
        label: "after 60s refill, Ask #3 passes actor_rate and throttles on provider_budget (600 + 600 > 1000)",
        status: 200,
      },
    ],
    httpCalls: [
      { service: "github", method: "GET", pathPattern: "^/app$", minCount: 1 },
    ],
    gitCalls: [],
    logs: [
      { event: "agent_work_enqueued", minCount: 1 },
      { event: "agent_work_throttled", minCount: 2 },
      { event: "webhook_handled", minCount: 4 },
    ],
    dbRows: [
      {
        table: "agent_work_items",
        where: { resource_key: "acme/demo#1", type: "ask", status: "queued" },
        minCount: 1,
      },
      {
        table: "ask_quota_reservations",
        where: { installation_id: 42 },
        minCount: 1,
      },
    ],
  },
};
