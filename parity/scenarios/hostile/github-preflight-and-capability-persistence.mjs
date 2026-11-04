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

export default {
  id: "hostile/github-preflight-and-capability-persistence",
  title: "GitHub installation preflight failures, invalid permission levels, and sticky denied capabilities",
  area: "hostile",
  description:
    "Exercises H-STATE-06 and H-INP-05: (1) invalid installation permission level 'admin' rejected; (2) suspended installation rejected; (3) sticky 'denied' capability in github_installation_capabilities is preserved when a subsequent preflight probe returns 'unknown'.",
  tags: ["hostile", "github", "preflight", "capabilities", "permissions"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/github-preflight-and-capability-persistence",
  roles: ["web", "worker"],
  env: baseEnv(),

  fakes: {
    github: baseGithubFake({
      permissions: {
        checks: "none",
      },
      extraCommits: [
        {
          sha: SHA3,
          parentSha: SHA2,
          branch: "feature/div",
          message: "feat: update div",
          author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T12:02:00Z" },
          files: {
            "src/index.ts": "export const div = (a: number, b: number) => a / b;\n",
          },
        },
      ],
      rules: [
        {
          id: "invalid-admin-permission-level-once",
          match: {
            method: "POST",
            pathPattern: "^/app/installations/42/access_tokens$",
          },
          times: 1,
          respond: {
            action: "status",
            status: 201,
            body: {
              token: joinParts("gh", "s_testInvalidPermToken", "0".repeat(16)),
              expires_at: "2026-01-15T13:00:00Z",
              permissions: {
                pull_requests: "admin",
                issues: "write",
                contents: "write",
                metadata: "read",
              },
              repository_selection: "all",
            },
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
      label: "open PR triggers invalid admin permission on first token fetch then recovers with checks denied",
      event: "pull_request",
      delivery: "b4000001-0000-4000-8000-000000000001",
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
      label: "wait for review to finish and persist checks=denied capability",
      timeoutMs: 15000,
      tickClockMs: 1000,
    },
    {
      type: "dbSnapshot",
      label: "after-checks-denied-persisted",
      tables: ["github_installation_capabilities"],
    },
    {
      type: "programFakes",
      label: "simulate suspended installation on next preflight",
      github: {
        updatePullRequest: {
          owner: "acme",
          repo: "demo",
          prNumber: 1,
          headSha: SHA3,
          state: "open",
          merged: false,
          updatedAt: "2026-01-15T12:10:00Z",
        },
        addRules: [
          {
            id: "installation-suspended",
            match: {
              method: "GET",
              pathPattern: "^/app/installations/42$",
            },
            times: 5,
            respond: {
              action: "status",
              status: 200,
              body: {
                id: 42,
                app_id: 12345,
                suspended_at: "2026-01-15T12:09:00Z",
                repository_selection: "all",
                account: { login: "acme", id: 10, type: "Organization" },
              },
            },
          },
        ],
      },
    },
    {
      type: "webhook",
      label: "synchronize PR while installation is suspended",
      event: "pull_request",
      delivery: "b4000001-0000-4000-8000-000000000002",
      payload: pullRequestPayload({
        action: "synchronize",
        beforeSha: SHA2,
        headSha: SHA3,
        updatedAt: "2026-01-15T12:10:00Z",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for suspended installation preflight failure",
      timeoutMs: 15000,
      tickClockMs: 1000,
    },
  ],

  reach: {
    webhookResponses: [
      {
        label: "open PR triggers invalid admin permission on first token fetch then recovers with checks denied",
        status: 202,
      },
      { label: "synchronize PR while installation is suspended", status: 202 },
    ],
    logs: [
      { event: "github_preflight_failed", minCount: 1 },
    ],
    dbRows: [
      {
        table: "github_installation_capabilities",
        where: { installation_id: 42, checks: "denied" },
        minCount: 1,
      },
    ],
  },
};
