import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/github-rate-limit-circuit-and-degradation",
  title: "GitHub secondary rate-limit retries opening RateLimitCircuit, searchCode short-circuit, and ci_projection deferral",
  area: "hostile",
  description:
    "Exercises H-OUT-01: 3 consecutive GitHub 403/429 rate-limit responses open the process-wide RateLimitCircuit for 60s, causing searchCode to return CIRCUIT_OPEN_TOOL_RESULT (status: 'unavailable', reason: 'rate_limited') and ci_projection to defer with ci_projection_deferred_rate_limit until clock advances.",
  tags: ["hostile", "github", "rate-limit", "circuit-breaker", "degradation"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/github-rate-limit-circuit-and-degradation",
  roles: ["web", "worker"],
  env: baseEnv(),

  fakes: {
    github: baseGithubFake({
      rules: [
        {
          id: "rate-limit-code-search-three-times",
          match: {
            method: "GET",
            pathPattern: "^/search/code",
          },
          times: 3,
          respond: {
            action: "status",
            status: 403,
            headers: {
              "x-ratelimit-remaining": "0",
              "retry-after": "1",
            },
            body: {
              message: "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.",
            },
          },
        },
      ],
    }),
    model: {
      rules: [
        {
          id: "recon-triggers-code-search-across-circuit-open",
          match: { phase: "recon" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_recon_search_1",
                  name: "execute",
                  arguments: {
                    code: "const first = await tools.searchCode({ query: 'div' }); const second = await tools.searchCode({ query: 'add' }); return { first, second };",
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_recon_submit",
                  name: "submit_brief",
                  arguments: {
                    intent: "Add div function",
                    architectureNotes: "Math module",
                    riskAreas: ["Zero division"],
                    fileMap: [{ path: "src/index.ts", role: "math" }],
                    specialistFocus: {
                      correctness: "Check zero divisor",
                      security: "None",
                      quality: "None",
                      tests: "None",
                    },
                  },
                },
              ],
            },
          ],
        },
        {
          id: "specialist-no-findings",
          match: { phase: "specialist" },
          respond: {
            toolCalls: [
              {
                id: "call_spec_1",
                name: "submit_specialist_report",
                arguments: {
                  status: "no_findings",
                  findings: [],
                },
              },
            ],
          },
        },
        {
          id: "synthesis-publish",
          match: { phase: "synthesis" },
          respond: {
            toolCalls: [
              {
                id: "call_synth_1",
                name: "publish_summary",
                arguments: {
                  size: "XS",
                  mergeability: "Easy revert and isolated helper addition",
                  blastRadius: "Isolated to callers of div",
                  followUps: [],
                  findings: [],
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
      label: "open PR whose recon triggers GitHub searchCode rate limit circuit",
      event: "pull_request",
      delivery: "b5000001-0000-4000-8000-000000000001",
      payload: pullRequestPayload({
        action: "opened",
        headSha: SHA2,
        baseSha: SHA1,
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for review and rate-limited ci_projection to settle",
      timeoutMs: 20000,
      tickClockMs: 5000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR whose recon triggers GitHub searchCode rate limit circuit", status: 202 },
    ],
    httpCalls: [
      { service: "github", method: "GET", pathPattern: "^/search/code", minCount: 3 },
    ],
    logs: [
      { event: "github_rate_limit_circuit_opened", minCount: 1 },
      { event: "github_code_search_circuit_open", minCount: 1 },
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 1 },
    ],
  },
};
