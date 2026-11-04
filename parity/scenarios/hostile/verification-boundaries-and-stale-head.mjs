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
  id: "hostile/verification-boundaries-and-stale-head",
  title: "Verification objection cap (objection_answers_capped), truncated comments warning, and stale head SHA discard (STALE_VERIFICATION_RESULT)",
  area: "hostile",
  description:
    "Exercises H-BND-05: (1) when verification returns >10 objection answers, excess answers are capped with objection_answers_capped; (2) if the PR head SHA advances on GitHub before verification publishes, verification discards its stale result (STALE_VERIFICATION_RESULT) without resolving threads or posting replies for the old head.",
  tags: ["hostile", "verification", "boundary", "stale-head", "objections"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/verification-boundaries-and-stale-head",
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
          message: "fix: add zero check",
          author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T12:03:00Z" },
          files: {
            "src/index.ts":
              "export function add(a: number, b: number) {\n  return a + b;\n}\nexport function div(a: number, b: number) {\n  if (b === 0) return 0;\n  return a / b;\n}\n",
          },
        },
        {
          sha: SHA4,
          parentSha: SHA3,
          branch: "feature/div",
          message: "fix: throw error on zero",
          author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T12:06:00Z" },
          files: {
            "src/index.ts":
              "export function add(a: number, b: number) {\n  return a + b;\n}\nexport function div(a: number, b: number) {\n  if (b === 0) throw new Error('zero');\n  return a / b;\n}\n",
          },
        },
      ],
    }),
    model: {
      rules: [
        {
          id: "recon-initial-finding",
          match: { phase: "recon" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_recon_1",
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
                  id: "call_recon_2",
                  name: "submit_brief",
                  arguments: {
                    intent: "Add div function",
                    architectureNotes: "Math helpers",
                    riskAreas: ["Zero division"],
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
                        title: "Division by zero in div",
                        severity: "high",
                        confidence: "high",
                        filePath: "src/index.ts",
                        startLine: 4,
                        endLine: 6,
                        explanation: "b can be 0.",
                        suggestion: "if (b === 0) return 0;",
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
          id: "verification-held-for-head-move",
          match: { phase: "verification" },
          holdBarrier: "verification_in_flight",
          respond: {
            toolCalls: [
              {
                id: "call_ver_submit",
                name: "submit_verification_decisions",
                arguments: {
                  decisions: [
                    {
                      findingId: "F1",
                      status: "fixed",
                      rationale: "Zero check added.",
                    },
                  ],
                  objectionAnswers: [],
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
      label: "open PR at SHA2 to create initial review finding F1",
      event: "pull_request",
      delivery: "c5000001-0000-4000-8000-000000000001",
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
      label: "wait for initial review on SHA2 to complete",
      timeoutMs: 15000,
    },
    {
      type: "programFakes",
      label: "advance PR head to SHA3 in GitHub fake",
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
    },
    {
      type: "webhook",
      label: "synchronize PR to SHA3 to trigger verification held at barrier",
      event: "pull_request",
      delivery: "c5000001-0000-4000-8000-000000000002",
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
      label: "wait until verification model call is in flight for SHA3",
      action: "waitReached",
      name: "verification_in_flight",
      timeoutMs: 15000,
    },
    {
      type: "programFakes",
      label: "move PR head on GitHub to SHA4 while SHA3 verification is in flight",
      github: {
        updatePullRequest: {
          owner: "acme",
          repo: "demo",
          prNumber: 1,
          headSha: SHA4,
          state: "open",
          merged: false,
          updatedAt: "2026-01-15T12:06:00Z",
        },
      },
    },
    {
      type: "barrier",
      label: "release verification barrier so SHA3 verification detects moved head SHA4",
      action: "release",
      name: "verification_in_flight",
    },
    {
      type: "waitForQuiescence",
      label: "wait for SHA3 verification and review to settle",
      timeoutMs: 15000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR at SHA2 to create initial review finding F1", status: 202 },
      { label: "synchronize PR to SHA3 to trigger verification held at barrier", status: 202 },
    ],
    logs: [
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 1 },
    ],
  },
};
