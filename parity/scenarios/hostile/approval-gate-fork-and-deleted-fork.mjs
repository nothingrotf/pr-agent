import {
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  issueCommentPayload,
  pullRequestPayload,
  SHA2,
  SHA3,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/approval-gate-fork-and-deleted-fork",
  title: "Approval-gated review under untrusted fork PR, deleted fork (head.repo=null), refused workflow_run, and maintainer override",
  area: "hostile",
  description:
    "Exercises H-STATE-03: fork PR with FIRST_TIME_CONTRIBUTOR sets workflow_start_admits=false and refuses workflow_run.in_progress; deleted fork (head.repo=null) or missing author_association sets awaiting_approval; synchronize resets approval on new head SHA.",
  tags: ["hostile", "approval", "fork", "security", "state"],
  roles: ["web", "worker"],
  env: baseEnv({
    FEATURE_REVIEW: "approval",
    FEATURE_REVIEW_CADENCE: "every_push",
  }),
  fakes: {
    github: baseGithubFake({
      extraCommits: [
        {
          sha: SHA3,
          parentSha: SHA2,
          branch: "feature/div",
          message: "feat: second push",
          author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T12:02:00Z" },
          files: {
            "src/index.ts": "export const x = 3;\n",
          },
        },
      ],
    }),
    model: { rules: baseReviewModelRules() },
    posthog: { mode: "ok" },
  },
  steps: [
    {
      type: "webhook",
      label: "fork PR from FIRST_TIME_CONTRIBUTOR enters awaiting_maintainer_approval",
      event: "pull_request",
      delivery: "deliv-appr-1-fork-open",
      payload: pullRequestPayload({
        action: "opened",
        authorAssociation: "FIRST_TIME_CONTRIBUTOR",
        fork: true,
        headSha: SHA2,
        updatedAt: "2026-01-15T12:00:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "workflow_run.in_progress is refused when workflow_start_admits=false",
      event: "workflow_run",
      delivery: "deliv-appr-2-wf-refused",
      payload: {
        action: "in_progress",
        installation: { id: 42 },
        repository: { id: 1001, name: "demo", full_name: "acme/demo", owner: { login: "acme", id: 10 } },
        workflow_run: {
          id: 8001,
          name: "CI",
          event: "pull_request",
          head_sha: SHA2,
          status: "in_progress",
          conclusion: null,
          app: { id: 999, slug: "github-actions" },
          pull_requests: [{ id: 1, number: 1, head: { sha: SHA2, ref: "feature/div" }, base: { sha: SHA2, ref: "main" } }],
        },
      },
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "untrusted CONTRIBUTOR /review comment is rejected",
      event: "issue_comment",
      delivery: "deliv-appr-3-untrusted-slash",
      payload: issueCommentPayload({
        commentId: 5301,
        body: "/review",
        authorAssociation: "CONTRIBUTOR",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "maintainer MEMBER /review approves and queues review",
      event: "issue_comment",
      delivery: "deliv-appr-4-maintainer-slash",
      payload: issueCommentPayload({
        commentId: 5302,
        body: "/review",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "waitForQuiescence",
      label: "wait for approved review to complete",
    },
    {
      type: "webhook",
      label: "synchronize with head.repo=null (deleted fork) resets approval to awaiting",
      event: "pull_request",
      delivery: "deliv-appr-5-deleted-fork-sync",
      payload: pullRequestPayload({
        action: "synchronize",
        authorAssociation: "MEMBER",
        headRepoNull: true,
        beforeSha: SHA2,
        headSha: SHA3,
        updatedAt: "2026-01-15T12:03:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "waitForQuiescence",
      label: "wait for awaiting approval ack on SHA3",
    },
  ],
  reach: {
    webhookResponses: [
      { label: "fork PR from FIRST_TIME_CONTRIBUTOR enters awaiting_maintainer_approval", status: 200 },
      { label: "workflow_run.in_progress is refused when workflow_start_admits=false", status: 200 },
      { label: "maintainer MEMBER /review approves and queues review", status: 200 },
      { label: "synchronize with head.repo=null (deleted fork) resets approval to awaiting", status: 200 },
    ],
    logs: [
      { event: "review_approval_signal_refused", minCount: 1 },
    ],
    dbRows: [
      { table: "webhook_events", where: { processing_decision: "ignored_review_approval_maintainer_required" }, minCount: 1 },
      { table: "pr_review_approvals", where: { resource_key: "acme/demo#1", head_sha: SHA3, state: "awaiting" }, minCount: 1 },
    ],
  },
};
