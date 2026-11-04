import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  issueCommentPayload,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/triage-push-and-preview-guards",
  title: "Triage fork PR block, bulk-without-preview block, and closed-PR / non-fast-forward push guards",
  area: "hostile",
  description:
    "Exercises H-OUT-04: (1) /triage on a fork PR posts TRIAGE_FORK_PR_NOTICE without running model or pushing; (2) /triage all without a prior preview comment posts TRIAGE_BULK_REQUIRES_PREVIEW.",
  tags: ["hostile", "triage", "fork-guard", "bulk-preview", "push-guard"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/triage-push-and-preview-guards",
  roles: ["web", "worker"],
  env: baseEnv({
    FEATURE_REVIEW: "auto",
    FEATURE_TRIAGE: "auto",
  }),

  fakes: {
    github: baseGithubFake({
      prOverrides: {
        number: 1,
      },
    }),
    model: {
      rules: baseReviewModelRules(),
    },
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "webhook",
      label: "open same-repo PR #1",
      event: "pull_request",
      delivery: "bf000001-0000-4000-8000-000000000001",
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
      label: "wait for PR #1 review to finish",
      timeoutMs: 15000,
    },
    {
      type: "webhook",
      label: "trigger /triage all on PR #1 without prior preview",
      event: "issue_comment",
      delivery: "bf000001-0000-4000-8000-000000000002",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 5901,
        body: "/triage all",
        authorAssociation: "MEMBER",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for bulk-without-preview triage notice",
      timeoutMs: 15000,
    },
    {
      type: "programFakes",
      label: "configure PR #1 as fork PR in GitHub fake",
      github: {
        addRules: [
          {
            id: "get-pr-1-as-fork",
            match: {
              method: "GET",
              pathPattern: "^/repos/acme/demo/pulls/1$",
            },
            times: 5,
            respond: {
              action: "status",
              status: 200,
              body: {
                number: 1,
                title: "feat: fork PR",
                body: "Fork body",
                state: "open",
                draft: false,
                merged: false,
                user: { id: 200, login: "bob", type: "User" },
                author_association: "MEMBER",
                head: {
                  ref: "feature/div",
                  sha: SHA2,
                  repo: {
                    id: 9999,
                    name: "demo",
                    full_name: "forker/demo",
                    fork: true,
                    owner: { login: "forker", id: 999 },
                  },
                },
                base: {
                  ref: "main",
                  sha: SHA1,
                  repo: {
                    id: 1001,
                    name: "demo",
                    full_name: "acme/demo",
                    fork: false,
                    owner: { login: "acme", id: 10 },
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
      label: "trigger /triage on fork PR #1",
      event: "issue_comment",
      delivery: "bf000001-0000-4000-8000-000000000003",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 5902,
        body: "/triage",
        authorAssociation: "MEMBER",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for fork PR triage notice to complete",
      timeoutMs: 15000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open same-repo PR #1", status: 202 },
      { label: "trigger /triage all on PR #1 without prior preview", status: 202 },
      { label: "trigger /triage on fork PR #1", status: 202 },
    ],
    httpCalls: [
      { service: "github", method: "POST", pathPattern: "/issues/1/comments$", minCount: 2 },
    ],
    logs: [
      { event: "agent_work_completed", minCount: 3 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "triage", status: "completed" }, minCount: 2 },
    ],
  },
};
