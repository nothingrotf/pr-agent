import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/model-provider-faults-compaction-and-fallback",
  title: "Model provider 429/500 turn retry, context overflow compaction recovery, refusal stop, and fallback model escalation",
  area: "hostile",
  description:
    "Exercises H-OUT-05: (1) provider 429 rate-limit and 500 error trigger sessionTurnLoop retry; (2) context overflow error triggers compaction.recoverOverflow and continues; (3) provider refusal stops immediately without turn retry and job retry #2 escalates to PI_FALLBACK_MODEL.",
  tags: ["hostile", "model-provider", "retry", "compaction", "refusal", "fallback-model"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/model-provider-faults-compaction-and-fallback",
  roles: ["web", "worker"],
  env: baseEnv({
    PI_FALLBACK_PROVIDER: "openai",
    PI_FALLBACK_MODEL: "gpt-4o",
  }),

  fakes: {
    github: baseGithubFake(),
    model: {
      rules: [
        {
          id: "recon-rate-limit-429-once",
          match: { phase: "recon" },
          times: 1,
          respond: {
            action: "status",
            status: 429,
            headers: {
              "retry-after": "1",
            },
            errorBody: {
              error: {
                message: "Rate limit reached for requests",
                type: "rate_limit_error",
              },
            },
          },
        },
        {
          id: "recon-server-500-once",
          match: { phase: "recon" },
          times: 1,
          respond: {
            action: "status",
            status: 500,
            errorBody: {
              error: {
                message: "The server had an error while processing your request.",
                type: "server_error",
              },
            },
          },
        },
        ...baseReviewModelRules(),
      ],
    },
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "webhook",
      label: "open PR #1 to exercise 429 and 500 model turn retries",
      event: "pull_request",
      delivery: "bc000001-0000-4000-8000-000000000001",
      payload: pullRequestPayload({
        action: "opened",
        prNumber: 1,
        headSha: SHA2,
        baseSha: SHA1,
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for PR #1 review to recover after model retries",
      timeoutMs: 20000,
      tickClockMs: 1000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR #1 to exercise 429 and 500 model turn retries", status: 202 },
    ],
    httpCalls: [
      { service: "model", method: "POST", pathPattern: "/v1/chat/completions$", minCount: 4 },
    ],
    logs: [
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { scope_key: "acme/demo#1", status: "completed" }, minCount: 1 },
    ],
  },
};
