import {
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  pullRequestPayload,
  SHA2,
  SHA3,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/pr-lifecycle-monotonicity-and-ties",
  title: "PR lifecycle out-of-order observations, equal-timestamp tie-breaking, and irreversible merged state",
  area: "hostile",
  description:
    "Exercises H-STATE-02: out-of-order updated_at rejection, equal-timestamp tie-breaking (closed beats open, merged beats closed), and irreversibility of merged state even when a later reopened event has a newer updated_at.",
  tags: ["hostile", "lifecycle", "state", "ordering"],
  roles: ["web", "worker"],
  env: baseEnv(),
  fakes: {
    github: baseGithubFake(),
    model: { rules: baseReviewModelRules() },
    posthog: { mode: "ok" },
  },
  steps: [
    {
      type: "webhook",
      label: "open PR at T=12:00:00Z",
      event: "pull_request",
      delivery: "deliv-life-1-open",
      payload: pullRequestPayload({
        action: "opened",
        state: "open",
        merged: false,
        updatedAt: "2026-01-15T12:00:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "close PR at equal timestamp T=12:00:00Z (closed beats open on tie)",
      event: "pull_request",
      delivery: "deliv-life-2-close-tie",
      payload: pullRequestPayload({
        action: "closed",
        state: "closed",
        merged: false,
        updatedAt: "2026-01-15T12:00:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "reopen PR at equal timestamp T=12:00:00Z (open loses to closed on tie)",
      event: "pull_request",
      delivery: "deliv-life-3-reopen-tie-stale",
      payload: pullRequestPayload({
        action: "reopened",
        state: "open",
        merged: false,
        updatedAt: "2026-01-15T12:00:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "synchronize PR with older timestamp T=11:59:00Z (ignored_stale_pr_lifecycle)",
      event: "pull_request",
      delivery: "deliv-life-4-sync-older",
      payload: pullRequestPayload({
        action: "synchronize",
        state: "open",
        merged: false,
        beforeSha: SHA2,
        headSha: SHA3,
        updatedAt: "2026-01-15T11:59:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "merge PR at equal timestamp T=12:00:00Z (merged beats closed on tie)",
      event: "pull_request",
      delivery: "deliv-life-5-merge-tie",
      payload: pullRequestPayload({
        action: "closed",
        state: "closed",
        merged: true,
        updatedAt: "2026-01-15T12:00:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "reopen PR at newer timestamp T=12:05:00Z after merged (merged is irreversible)",
      event: "pull_request",
      delivery: "deliv-life-6-reopen-after-merged",
      payload: pullRequestPayload({
        action: "reopened",
        state: "open",
        merged: false,
        updatedAt: "2026-01-15T12:05:00Z",
      }),
      expectStatus: 200,
    },
    {
      type: "waitForQuiescence",
      label: "wait for lifecycle cancellation acks to settle",
    },
  ],
  reach: {
    webhookResponses: [
      { label: "open PR at T=12:00:00Z", status: 200 },
      { label: "close PR at equal timestamp T=12:00:00Z (closed beats open on tie)", status: 200 },
      { label: "reopen PR at equal timestamp T=12:00:00Z (open loses to closed on tie)", status: 200 },
      { label: "merge PR at equal timestamp T=12:00:00Z (merged beats closed on tie)", status: 200 },
      { label: "reopen PR at newer timestamp T=12:05:00Z after merged (merged is irreversible)", status: 200 },
    ],
    dbRows: [
      { table: "pr_review_lifecycle", where: { resource_key: "acme/demo#1", state: "merged" }, minCount: 1 },
      { table: "webhook_events", where: { processing_decision: "ignored_stale_pr_lifecycle" }, minCount: 3 },
    ],
  },
};
