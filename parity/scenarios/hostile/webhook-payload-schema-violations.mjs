import {
  baseEnv,
  baseGithubFake,
  issueCommentPayload,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/webhook-payload-schema-violations",
  title: "Webhook payload schema invariant violations across lifecycle timestamps, PR states, and non-PR issue comments",
  area: "hostile",
  description:
    "Exercises H-INP-02: non-Z timezone offsets, impossible calendar dates (Feb 30), pull_request.closed with state='open', pull_request.reopened with merged=true or state='closed', and issue_comment with pull_request=null.",
  tags: ["hostile", "webhook", "schema", "422", "lifecycle"],
  roles: ["web"],
  env: baseEnv(),
  fakes: {
    github: baseGithubFake(),
    model: { rules: [] },
    posthog: { mode: "ok" },
  },
  steps: [
    {
      type: "webhook",
      label: "pull_request.closed with non-Z offset +00:00 rejected with 422",
      event: "pull_request",
      delivery: "deliv-schema-non-z-offset",
      payload: pullRequestPayload({
        action: "closed",
        state: "closed",
        updatedAt: "2026-01-15T12:00:00+00:00",
      }),
      expectStatus: 422,
    },
    {
      type: "webhook",
      label: "pull_request.closed with invalid calendar date Feb 30 rejected with 422",
      event: "pull_request",
      delivery: "deliv-schema-invalid-date",
      payload: pullRequestPayload({
        action: "closed",
        state: "closed",
        updatedAt: "2026-02-30T12:00:00Z",
      }),
      expectStatus: 422,
    },
    {
      type: "webhook",
      label: "pull_request.closed with state='open' rejected with 422",
      event: "pull_request",
      delivery: "deliv-schema-closed-but-open",
      payload: pullRequestPayload({
        action: "closed",
        state: "open",
        updatedAt: "2026-01-15T12:00:00Z",
      }),
      expectStatus: 422,
    },
    {
      type: "webhook",
      label: "pull_request.reopened with merged=true rejected with 422",
      event: "pull_request",
      delivery: "deliv-schema-reopened-merged",
      payload: pullRequestPayload({
        action: "reopened",
        state: "open",
        merged: true,
        updatedAt: "2026-01-15T12:00:00Z",
      }),
      expectStatus: 422,
    },
    {
      type: "webhook",
      label: "pull_request.reopened with state='closed' rejected with 422",
      event: "pull_request",
      delivery: "deliv-schema-reopened-closed",
      payload: pullRequestPayload({
        action: "reopened",
        state: "closed",
        merged: false,
        updatedAt: "2026-01-15T12:00:00Z",
      }),
      expectStatus: 422,
    },
    {
      type: "webhook",
      label: "issue_comment with issue.pull_request=null rejected with 422",
      event: "issue_comment",
      delivery: "deliv-schema-issue-no-pr",
      payload: issueCommentPayload({
        isPr: null,
        body: "/review",
      }),
      expectStatus: 422,
    },
  ],
  reach: {
    webhookResponses: [
      { label: "pull_request.closed with non-Z offset +00:00 rejected with 422", status: 422 },
      { label: "pull_request.closed with invalid calendar date Feb 30 rejected with 422", status: 422 },
      { label: "pull_request.closed with state='open' rejected with 422", status: 422 },
      { label: "pull_request.reopened with merged=true rejected with 422", status: 422 },
      { label: "pull_request.reopened with state='closed' rejected with 422", status: 422 },
      { label: "issue_comment with issue.pull_request=null rejected with 422", status: 422 },
    ],
    logs: [
      { event: "webhook_parse_error", minCount: 6 },
    ],
  },
};
