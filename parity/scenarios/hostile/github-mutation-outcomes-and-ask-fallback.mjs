import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  reviewCommentPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/github-mutation-outcomes-and-ask-fallback",
  title: "Inline review comment /ask 404/403 fallback to PR issue comment and GitHub 5xx retry",
  area: "hostile",
  description:
    "Exercises H-OUT-02: when an inline review comment /ask reply fails with 404 (deleted thread) or 403 on pulls/comments/replies, replyToReviewCommentWithFallback falls back to creating a top-level PR conversation comment (ask_inline_reply_fallback).",
  tags: ["hostile", "github", "ask", "fallback", "mutations"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/github-mutation-outcomes-and-ask-fallback",
  roles: ["web", "worker"],
  env: baseEnv({
    FEATURE_REVIEW: "off",
    FEATURE_ASK: "auto",
  }),

  fakes: {
    github: baseGithubFake({
      rules: [
        {
          id: "inline-reply-404-deleted-thread",
          match: {
            method: "POST",
            pathPattern: "^/repos/acme/demo/pulls/1/comments/6001/replies$",
          },
          times: 2,
          respond: {
            action: "status",
            status: 404,
            body: { message: "Not Found" },
          },
        },
        {
          id: "inline-reply-403-forbidden",
          match: {
            method: "POST",
            pathPattern: "^/repos/acme/demo/pulls/1/comments/6002/replies$",
          },
          times: 2,
          respond: {
            action: "status",
            status: 403,
            body: { message: "Resource not accessible by integration" },
          },
        },
      ],
    }),
    model: {
      rules: [
        {
          id: "ask-answer-reply",
          match: { phase: "ask" },
          respond: {
            toolCalls: [
              {
                id: "call_ask_1",
                name: "submit_answer",
                arguments: {
                  answer: "Division by zero returns Infinity in IEEE-754 floating point.",
                  citations: [{ path: "src/index.ts", startLine: 4, endLine: 6 }],
                },
              },
            ],
          },
        },
      ],
    },
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "webhook",
      label: "inline /ask where review comment reply endpoint returns 404",
      event: "pull_request_review_comment",
      delivery: "b6000001-0000-4000-8000-000000000001",
      payload: reviewCommentPayload({
        commentId: 6001,
        body: "/ask what happens if b is 0?",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for first inline ask fallback to complete",
      timeoutMs: 15000,
    },
    {
      type: "webhook",
      label: "inline /ask where review comment reply endpoint returns 403",
      event: "pull_request_review_comment",
      delivery: "b6000001-0000-4000-8000-000000000002",
      payload: reviewCommentPayload({
        commentId: 6002,
        body: "/ask should we guard against NaN?",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for second inline ask fallback to complete",
      timeoutMs: 15000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "inline /ask where review comment reply endpoint returns 404", status: 202 },
      { label: "inline /ask where review comment reply endpoint returns 403", status: 202 },
    ],
    httpCalls: [
      { service: "github", method: "POST", pathPattern: "/pulls/1/comments/6001/replies$", minCount: 1 },
      { service: "github", method: "POST", pathPattern: "/pulls/1/comments/6002/replies$", minCount: 1 },
      { service: "github", method: "POST", pathPattern: "/issues/1/comments$", minCount: 2 },
    ],
    logs: [
      { event: "ask_inline_reply_fallback", minCount: 2 },
      { event: "agent_work_completed", minCount: 2 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "ask", status: "completed" }, minCount: 2 },
    ],
  },
};
