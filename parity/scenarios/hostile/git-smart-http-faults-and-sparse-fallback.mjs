import {
  SHA1,
  SHA2,
  SHA3,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  joinParts,
  pullRequestPayload,
} from "./fixtures/common.mjs";

const GIT_FATAL_WITH_INSTALL_TOKEN = joinParts(
  "fatal: internal server error for https://",
  "x-access",
  "-token:",
  "gh",
  "s_secretInstallationToken123456",
  "@",
  "github.com/acme/demo.git/",
);

export default {
  id: "hostile/git-smart-http-faults-and-sparse-fallback",
  title: "Git smart-HTTP upload-pack connection reset fallback to sparse clone and persistent failure token redaction",
  area: "hostile",
  description:
    "Exercises H-DEP-02: (1) full clone upload-pack connection reset falls back to sparse clone (git_workspace_full_clone_fallback) and completes review; (2) persistent git smart-HTTP 500 failure fails workspace preparation while redacting x-access-token credentials from git stderr.",
  tags: ["hostile", "git", "smart-http", "sparse-clone", "redaction"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/git-smart-http-faults-and-sparse-fallback",
  roles: ["web", "worker"],
  env: baseEnv({
    GIT_CLONE_TIMEOUT_MS: "5000",
  }),

  fakes: {
    github: baseGithubFake({
      extraCommits: [
        {
          sha: SHA3,
          parentSha: SHA2,
          branch: "feature/div",
          message: "feat: second commit",
          author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T12:01:00Z" },
          files: {
            "README.md": "# Demo\n",
            "src/index.ts":
              "export function add(a: number, b: number) {\n  return a + b;\n}\nexport function div(a: number, b: number) {\n  if (b === 0) return 0;\n  return a / b;\n}\n",
          },
        },
      ],
      gitRules: [
        {
          id: "upload-pack-reset-once-for-sparse-fallback",
          match: { owner: "acme", repo: "demo", phase: "upload-pack" },
          times: 1,
          respond: {
            action: "resetConnection",
          },
        },
      ],
    }),
    model: {
      rules: baseReviewModelRules(),
    },
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "webhook",
      label: "open PR triggers full clone failure then sparse fallback",
      event: "pull_request",
      delivery: "b1000001-0000-4000-8000-000000000001",
      payload: pullRequestPayload({
        action: "opened",
        headSha: SHA2,
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for sparse-fallback review to complete",
      timeoutMs: 15000,
      tickClockMs: 500,
    },
    {
      type: "programFakes",
      label: "make all subsequent git upload-pack calls return 500 and advance PR head",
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
        addGitRules: [
          {
            id: "upload-pack-persistent-500",
            match: { owner: "acme", repo: "demo", phase: "upload-pack" },
            times: 10,
            respond: {
              action: "status",
              status: 500,
              rawBody: GIT_FATAL_WITH_INSTALL_TOKEN,
            },
          },
        ],
      },
    },
    {
      type: "webhook",
      label: "synchronize PR with persistent git smart-HTTP 500 failure",
      event: "pull_request",
      delivery: "b1000001-0000-4000-8000-000000000002",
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
      label: "wait for second review attempt to fail after git clone error",
      timeoutMs: 15000,
      tickClockMs: 1000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR triggers full clone failure then sparse fallback", status: 202 },
      { label: "synchronize PR with persistent git smart-HTTP 500 failure", status: 202 },
    ],
    gitCalls: [
      { argsContain: ["fetch"], minCount: 1 },
    ],
    logs: [
      { event: "git_workspace_full_clone_fallback", minCount: 1 },
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 1 },
      { table: "agent_work_items", where: { work_type: "review", status: "failed" }, minCount: 1 },
    ],
  },
};
