import {
  baseEnv,
  baseFakes,
  baseGithubFake,
  issueCommentPayload,
} from "./fixtures/common.mjs";

export default {
  id: "intake/webhook-handler-error-and-bot-prewarm-fallback",
  title: "GitHub App bot identity prewarm failure tolerance, 503 webhook_handler_error, and lazy bot identity recovery",
  area: "intake",
  description:
    "Injects a missing-slug /app response for the first 2 GET /app requests so (1) startup prewarmAppBotIdentity fails gracefully without crashing web, (2) the first issue_comment webhook fails getAppBotIdentity and returns 503 service unavailable (webhook_handler_error) with no DB rows written, and (3) the second issue_comment webhook succeeds once GET /app returns the valid slug.",
  tags: ["webhook", "503", "handler-error", "bot-identity", "prewarm", "recovery"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "intake/webhook-handler-error-and-bot-prewarm-fallback",
  roles: ["web"],
  env: baseEnv(),
  fakes: baseFakes({
    github: baseGithubFake({
      rules: [
        {
          id: "missing-app-slug-twice",
          match: {
            method: "GET",
            pathPattern: "^/app$",
          },
          times: 2,
          respond: {
            action: "status",
            status: 200,
            headers: { "content-type": "application/json" },
            body: { id: 12345, name: "pr-agent-test-without-slug" },
          },
        },
      ],
    }),
  }),

  steps: [
    {
      type: "probe",
      label: "web GET /ready succeeds even when prewarmAppBotIdentity failed on startup",
      target: "web",
      method: "GET",
      path: "/ready",
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "first issue_comment fails getAppBotIdentity and returns 503 service unavailable",
      event: "issue_comment",
      delivery: "err-503-bot-lookup-1",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7801,
        body: "/help",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 503,
    },
    {
      type: "webhook",
      label: "retry of same issue_comment delivery succeeds with 200 once GET /app returns valid slug",
      event: "issue_comment",
      delivery: "err-503-bot-lookup-1",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7801,
        body: "/help",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "dbSnapshot",
      label: "after-503-handler-error-and-recovery",
      tables: "all",
    },
  ],

  reach: {
    webhookResponses: [
      {
        label: "first issue_comment fails getAppBotIdentity and returns 503 service unavailable",
        status: 503,
      },
      {
        label: "retry of same issue_comment delivery succeeds with 200 once GET /app returns valid slug",
        status: 200,
      },
    ],
    httpCalls: [
      { service: "github", method: "GET", pathPattern: "^/app$", minCount: 3 },
      { service: "github", method: "GET", pathPattern: "^/users/pr-agent-test", minCount: 1 },
    ],
    gitCalls: [],
    logs: [
      { event: "app_bot_identity_prewarm_failed", minCount: 1 },
      { event: "webhook_handler_error", minCount: 1 },
      { event: "webhook_handled", minCount: 1 },
    ],
    dbRows: [
      {
        table: "webhook_events",
        where: {
          dedupe_key: "delivery:err-503-bot-lookup-1",
          processing_decision: "slash_help",
        },
        minCount: 1,
      },
    ],
  },
};
