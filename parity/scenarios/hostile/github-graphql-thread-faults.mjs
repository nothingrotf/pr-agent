import {
  SHA1,
  SHA2,
  SHA3,
  SHA4,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/github-graphql-thread-faults",
  title: "GitHub GraphQL reviewThreads FORBIDDEN, incomplete pagination cursor, and resolveReviewThread denial",
  area: "hostile",
  description:
    "Exercises H-OUT-03: (1) GraphQL listReviewThreadResolution FORBIDDEN degrades to status='permission_denied'; (2) hasNextPage=true with endCursor=null degrades to status='partial'; (3) resolveReviewThread FORBIDDEN raises terminal github.review_thread_resolution_denied.",
  tags: ["hostile", "github", "graphql", "verification", "review-threads"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/github-graphql-thread-faults",
  roles: ["web", "worker"],
  env: baseEnv({
    FEATURE_REVIEW: "auto",
    FEATURE_VERIFICATION: "auto",
  }),

  fakes: {
    github: baseGithubFake({
      extraCommits: [
        {
          sha: SHA3,
          parentSha: SHA2,
          branch: "feature/div",
          message: "fix: guard zero divisor",
          author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T12:05:00Z" },
          files: {
            "src/index.ts":
              "export function add(a: number, b: number) {\n  return a + b;\n}\nexport function div(a: number, b: number) {\n  if (b === 0) throw new Error('zero');\n  return a / b;\n}\n",
          },
        },
        {
          sha: SHA4,
          parentSha: SHA3,
          branch: "feature/div",
          message: "fix: refine error message",
          author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T12:10:00Z" },
          files: {
            "src/index.ts":
              "export function add(a: number, b: number) {\n  return a + b;\n}\nexport function div(a: number, b: number) {\n  if (b === 0) throw new RangeError('division by zero');\n  return a / b;\n}\n",
          },
        },
      ],
    }),
    model: {
      rules: [
        {
          id: "recon-finding-seed",
          match: { phase: "recon" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_recon_read",
                  name: "execute",
                  arguments: {
                    code: "return await tools.readWorkspaceFile({ path: 'src/index.ts', startLine: 1, endLine: 10 });",
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_recon_brief",
                  name: "submit_brief",
                  arguments: {
                    intent: "Add div helper",
                    architectureNotes: "Math helpers",
                    riskAreas: ["Division by zero"],
                    fileMap: [{ path: "src/index.ts", role: "math" }],
                    specialistFocus: {
                      correctness: "Check zero divisor in src/index.ts",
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
          id: "specialist-correctness-finding",
          match: { phase: "specialist", specialist: "correctness" },
           sequence: [
            {
              toolCalls: [
                {
                  id: "call_spec_read",
                  name: "execute",
                  arguments: {
                    code: "return await tools.readWorkspaceFile({ path: 'src/index.ts', startLine: 1, endLine: 6 });",
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_spec_report",
                  name: "submit_specialist_report",
                  arguments: {
                    status: "findings",
                    findings: [
                      {
                        title: "Unchecked division by zero",
                        severity: "high",
                        confidence: "high",
                        filePath: "src/index.ts",
                        startLine: 4,
                        endLine: 6,
                        explanation: "Passing b = 0 yields Infinity or NaN.",
                        suggestion: "Check if (b === 0) throw new Error('division by zero');",
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
        ...baseReviewModelRules().filter((r) => r.id !== "recon-default"),
        {
          id: "verification-resolves-finding",
          match: { phase: "verification" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_ver_read",
                  name: "execute",
                  arguments: {
                    code: "return await tools.readWorkspaceFile({ path: 'src/index.ts', startLine: 1, endLine: 8 });",
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_ver_submit",
                  name: "submit_verification_decisions",
                  arguments: {
                    decisions: [
                      {
                        findingId: "F1",
                        status: "fixed",
                        rationale: "Zero check was added on line 5.",
                      },
                    ],
                    objectionAnswers: [],
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "webhook",
      label: "open PR to publish initial review finding",
      event: "pull_request",
      delivery: "b7000001-0000-4000-8000-000000000001",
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
      label: "wait for initial review to complete",
      timeoutMs: 15000,
    },
    {
      type: "programFakes",
      label: "inject GraphQL FORBIDDEN and incomplete cursor rules before synchronize",
      github: {
        updatePullRequest: {
          owner: "acme",
          repo: "demo",
          prNumber: 1,
          headSha: SHA3,
          state: "open",
          merged: false,
          updatedAt: "2026-01-15T12:05:00Z",
        },
        addRules: [
          {
            id: "graphql-review-threads-forbidden-once",
            match: {
              method: "POST",
              pathPattern: "^/graphql$",
            },
            times: 1,
            respond: {
              action: "status",
              status: 200,
              body: {
                errors: [
                  {
                    type: "FORBIDDEN",
                    message: "Resource not accessible by integration",
                  },
                ],
              },
            },
          },
        ],
      },
    },
    {
      type: "webhook",
      label: "synchronize PR to trigger verification and GraphQL thread query",
      event: "pull_request",
      delivery: "b7000001-0000-4000-8000-000000000002",
      payload: pullRequestPayload({
        action: "synchronize",
        beforeSha: SHA2,
        headSha: SHA3,
        updatedAt: "2026-01-15T12:05:00Z",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for synchronize verification and review to settle",
      timeoutMs: 15000,
    },
    {
      type: "programFakes",
      label: "inject GraphQL incomplete pagination cursor on next synchronize",
      github: {
        updatePullRequest: {
          owner: "acme",
          repo: "demo",
          prNumber: 1,
          headSha: SHA4,
          state: "open",
          merged: false,
          updatedAt: "2026-01-15T12:10:00Z",
        },
        addRules: [
          {
            id: "graphql-review-threads-missing-end-cursor",
            match: {
              method: "POST",
              pathPattern: "^/graphql$",
            },
            times: 1,
            respond: {
              action: "status",
              status: 200,
              body: {
                data: {
                  repository: {
                    pullRequest: {
                      reviewThreads: {
                        nodes: [],
                        pageInfo: {
                          hasNextPage: true,
                          endCursor: null,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    },
    {
      type: "webhook",
      label: "synchronize PR with incomplete GraphQL pagination cursor",
      event: "pull_request",
      delivery: "b7000001-0000-4000-8000-000000000003",
      payload: pullRequestPayload({
        action: "synchronize",
        beforeSha: SHA3,
        headSha: SHA4,
        updatedAt: "2026-01-15T12:10:00Z",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for second synchronize to settle",
      timeoutMs: 15000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR to publish initial review finding", status: 202 },
      { label: "synchronize PR to trigger verification and GraphQL thread query", status: 202 },
      { label: "synchronize PR with incomplete GraphQL pagination cursor", status: 202 },
    ],
    httpCalls: [
      { service: "github", method: "POST", pathPattern: "^/graphql$", minCount: 1 },
    ],
    logs: [
      { event: "agent_work_completed", minCount: 2 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 2 },
    ],
  },
};
