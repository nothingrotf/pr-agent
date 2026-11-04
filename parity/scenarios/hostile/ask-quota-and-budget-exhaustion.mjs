import {
  baseEnv,
  baseGithubFake,
  issueCommentPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/ask-quota-and-budget-exhaustion",
  title: "Ask quota token bucket exhaustion, provider token budget throttling, clock refill, and mention deduplication",
  area: "hostile",
  description:
    "Exercises H-STATE-04: canonical mention deduplication on commentId, empty & >8192-char ask rejection, actor/installation burst & outstanding throttling, installation provider token budget exhaustion, and recovery after advanceClock.",
  tags: ["hostile", "ask", "quota", "budget", "clock"],
  roles: ["web", "worker"],
  env: baseEnv({
    ASK_ACTOR_BURST: "1",
    ASK_ACTOR_MAX_OUTSTANDING: "1",
    ASK_ACTOR_REFILL_SECONDS: "60",
    ASK_PROVIDER_BUDGET_TOKENS: "2000",
    ASK_PROVIDER_RESERVATION_TOKENS: "1500",
    ASK_PROVIDER_BUDGET_WINDOW_SECONDS: "300",
  }),
  fakes: {
    github: baseGithubFake(),
    model: {
      rules: [
        {
          id: "ask-answer",
          match: { phase: "ask" },
          respond: {
            text: "The `div` helper divides `a` by `b`.",
            usage: { input: 900, output: 300, totalTokens: 1200 },
          },
        },
      ],
    },
    posthog: { mode: "ok" },
  },
  steps: [
    {
      type: "webhook",
      label: "empty /ask command rejected with usage hint",
      event: "issue_comment",
      delivery: "deliv-ask-empty",
      payload: issueCommentPayload({ commentId: 5401, body: "/ask   " }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "oversized /ask >8192 chars rejected",
      event: "issue_comment",
      delivery: "deliv-ask-too-long",
      payload: issueCommentPayload({ commentId: 5402, body: `/ask ${"q".repeat(8200)}` }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "first @pr-agent-test[bot] mention admitted",
      event: "issue_comment",
      delivery: "deliv-ask-1-admitted",
      payload: issueCommentPayload({
        commentId: 5403,
        body: "@pr-agent-test[bot] how does div work?",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "duplicate mention for same commentId 5403 deduplicated",
      event: "issue_comment",
      delivery: "deliv-ask-1-dup-comment",
      payload: issueCommentPayload({
        commentId: 5403,
        body: "@pr-agent-test[bot] how does div work? (edited)",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "second ask before refill is throttled by actor token bucket",
      event: "issue_comment",
      delivery: "deliv-ask-2-actor-throttled",
      payload: issueCommentPayload({
        commentId: 5404,
        body: "/ask second question immediately",
      }),
      expectStatus: 200,
    },
    {
      type: "waitForQuiescence",
      label: "let first ask complete and record 1200 provider tokens",
    },
    {
      type: "advanceClock",
      label: "advance 65s so actor token bucket refills (1200 used + 1500 reservation > 2000 budget)",
      byMs: 65_000,
    },
    {
      type: "webhook",
      label: "third ask throttled by installation provider token budget (1200 + 1500 > 2000)",
      event: "issue_comment",
      delivery: "deliv-ask-3-budget-throttled",
      payload: issueCommentPayload({
        commentId: 5405,
        body: "/ask third question hits provider budget",
      }),
      expectStatus: 200,
    },
    {
      type: "advanceClock",
      label: "advance 300s past provider budget window and refill actor bucket",
      byMs: 300_000,
    },
    {
      type: "webhook",
      label: "fourth ask admitted after provider budget window resets",
      event: "issue_comment",
      delivery: "deliv-ask-4-admitted-after-window",
      payload: issueCommentPayload({
        commentId: 5406,
        body: "/ask fourth question after window reset",
      }),
      expectStatus: 200,
    },
    {
      type: "waitForQuiescence",
      label: "drain fourth ask",
    },
  ],
  reach: {
    webhookResponses: [
      { label: "empty /ask command rejected with usage hint", status: 200 },
      { label: "oversized /ask >8192 chars rejected", status: 200 },
      { label: "first @pr-agent-test[bot] mention admitted", status: 200 },
      { label: "duplicate mention for same commentId 5403 deduplicated", status: 200 },
      { label: "second ask before refill is throttled by actor token bucket", status: 200 },
      { label: "third ask throttled by installation provider token budget (1200 + 1500 > 2000)", status: 200 },
      { label: "fourth ask admitted after provider budget window resets", status: 200 },
    ],
    dbRows: [
      { table: "webhook_events", where: { processing_decision: "rejected_empty_ask" }, minCount: 1 },
      { table: "webhook_events", where: { processing_decision: "rejected_ask_too_long" }, minCount: 1 },
      { table: "webhook_events", where: { processing_decision: "duplicate_ask_comment" }, minCount: 1 },
      { table: "webhook_events", where: { processing_decision: "throttled_ask_quota" }, minCount: 2 },
      { table: "agent_work_items", where: { type: "ask", status: "completed" }, minCount: 2 },
    ],
  },
};
