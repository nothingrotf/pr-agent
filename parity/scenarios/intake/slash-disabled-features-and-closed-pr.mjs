import {
  SHA_HEAD_1,
  baseEnv,
  baseFakes,
  issueCommentPayload,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "intake/slash-disabled-features-and-closed-pr",
  title: "Disabled feature slash replies, every_push /help body, and /review refusal on closed/merged PRs",
  area: "intake",
  description:
    "Verifies disabled feature replies for /ask, /describe, /triage, and /verify when FEATURE_*=off, /help body under FEATURE_REVIEW_CADENCE=every_push, SLASH_ALLOWED_ASSOCIATIONS=*, and /review refusal on closed vs merged PRs.",
  tags: ["slash", "disabled-features", "closed-pr", "merged-pr", "help"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "intake/slash-disabled-features-and-closed-pr",
  roles: ["web"],
  env: baseEnv({
    FEATURE_REVIEW: "auto",
    FEATURE_REVIEW_CADENCE: "every_push",
    FEATURE_DESCRIBE: "off",
    FEATURE_VERIFICATION: "off",
    FEATURE_ASK: "off",
    FEATURE_TRIAGE: "off",
    SLASH_ALLOWED_ASSOCIATIONS: "*",
  }),
  fakes: baseFakes(),

  steps: [
    {
      type: "webhook",
      label: "/help from NONE author admitted by SLASH_ALLOWED_ASSOCIATIONS=* with every_push help text",
      event: "issue_comment",
      delivery: "disabled-help-ep-1",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7301,
        body: "/help",
        authorAssociation: "NONE",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "/ask when FEATURE_ASK=off enqueues disabled feature reply",
      event: "issue_comment",
      delivery: "disabled-ask-1",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7302,
        body: "/ask why did this change?",
        authorAssociation: "NONE",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "/describe when FEATURE_DESCRIBE=off enqueues disabled feature reply",
      event: "issue_comment",
      delivery: "disabled-describe-1",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7303,
        body: "/describe",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "/triage when FEATURE_TRIAGE=off enqueues disabled feature reply",
      event: "issue_comment",
      delivery: "disabled-triage-1",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7304,
        body: "/triage",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "/verify when FEATURE_VERIFICATION=off enqueues disabled feature reply",
      event: "issue_comment",
      delivery: "disabled-verify-1",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7305,
        body: "/verify",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "close PR #1 (unmerged)",
      event: "pull_request",
      delivery: "disabled-close-pr1",
      payload: pullRequestPayload({
        action: "closed",
        prNumber: 1,
        state: "closed",
        merged: false,
        headSha: SHA_HEAD_1,
        updatedAt: "2026-01-15T12:03:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "/review on closed PR #1 records ignored_slash_review_pr_closed and replies",
      event: "issue_comment",
      delivery: "disabled-review-closed-pr1",
      payload: issueCommentPayload({
        prNumber: 1,
        commentId: 7306,
        body: "/review",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "close PR #2 (merged=true)",
      event: "pull_request",
      delivery: "disabled-merge-pr2",
      payload: pullRequestPayload({
        action: "closed",
        prNumber: 2,
        state: "closed",
        merged: true,
        headSha: SHA_HEAD_1,
        updatedAt: "2026-01-15T12:04:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "/review on merged PR #2 records ignored_slash_review_pr_merged and replies",
      event: "issue_comment",
      delivery: "disabled-review-merged-pr2",
      payload: issueCommentPayload({
        prNumber: 2,
        commentId: 7307,
        body: "/review",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "dbSnapshot",
      label: "after-disabled-features-and-closed-pr",
      tables: "all",
    },
  ],

  reach: {
    webhookResponses: [
      {
        label: "/help from NONE author admitted by SLASH_ALLOWED_ASSOCIATIONS=* with every_push help text",
        status: 200,
      },
      { label: "/ask when FEATURE_ASK=off enqueues disabled feature reply", status: 200 },
      { label: "/describe when FEATURE_DESCRIBE=off enqueues disabled feature reply", status: 200 },
      { label: "/triage when FEATURE_TRIAGE=off enqueues disabled feature reply", status: 200 },
      { label: "/verify when FEATURE_VERIFICATION=off enqueues disabled feature reply", status: 200 },
      { label: "/review on closed PR #1 records ignored_slash_review_pr_closed and replies", status: 200 },
      { label: "/review on merged PR #2 records ignored_slash_review_pr_merged and replies", status: 200 },
    ],
    httpCalls: [
      { service: "github", method: "GET", pathPattern: "^/app$", minCount: 1 },
    ],
    gitCalls: [],
    logs: [
      { event: "ignored_disabled_slash_command", minCount: 4 },
      { event: "review_intake_refused", minCount: 2 },
    ],
    dbRows: [
      {
        table: "webhook_events",
        where: { processing_decision: "slash_help" },
        minCount: 1,
      },
      {
        table: "webhook_events",
        where: { processing_decision: "ignored_slash_review_pr_closed" },
        minCount: 1,
      },
      {
        table: "webhook_events",
        where: { processing_decision: "ignored_slash_review_pr_merged" },
        minCount: 1,
      },
    ],
  },
};
