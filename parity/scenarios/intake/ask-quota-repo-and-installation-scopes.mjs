import {
  baseEnv,
  baseFakes,
  issueCommentPayload,
} from "./fixtures/common.mjs";

export default {
  id: "intake/ask-quota-repo-and-installation-scopes",
  title: "Ask quota throttling across repository_rate, repository_outstanding, and installation_outstanding scopes",
  area: "intake",
  description:
    "Exercises ADMISSION_CHECK_ORDER (actor -> repository -> installation) by configuring generous actor limits and tight repository/installation caps: triggers repository_rate when repo burst token is exhausted, refills repo token via advanceClock, triggers repository_outstanding when repo maxOutstanding=2 is reached, and triggers installation_outstanding on a second repository when installation maxOutstanding=2 is reached.",
  tags: ["ask", "quota", "throttle", "repository", "installation", "clock"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "intake/ask-quota-repo-and-installation-scopes",
  roles: ["web"],
  env: baseEnv({
    FEATURE_REVIEW: "manual",
    FEATURE_ASK: "auto",
    ASK_ACTOR_BURST: "10",
    ASK_ACTOR_REFILL_SECONDS: "60",
    ASK_ACTOR_MAX_OUTSTANDING: "10",
    ASK_REPO_BURST: "1",
    ASK_REPO_REFILL_SECONDS: "30",
    ASK_REPO_MAX_OUTSTANDING: "2",
    ASK_INSTALLATION_BURST: "2",
    ASK_INSTALLATION_REFILL_SECONDS: "300",
    ASK_INSTALLATION_MAX_OUTSTANDING: "2",
    ASK_PROVIDER_BUDGET_TOKENS: "100000",
    ASK_PROVIDER_RESERVATION_TOKENS: "1000",
  }),
  fakes: baseFakes(),

  steps: [
    {
      type: "webhook",
      label: "admit Ask #1 on acme/demo (repo outstanding=1, repo tokens=0, installation outstanding=1)",
      event: "issue_comment",
      delivery: "scope-1-admit-repo-a-1",
      payload: issueCommentPayload({
        owner: "acme",
        repo: "demo",
        prNumber: 1,
        commentId: 7701,
        body: "/ask First question on acme/demo?",
        userId: 201,
        userLogin: "alice",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "throttle Ask #2 on acme/demo due to repository_rate (repo outstanding=1 < 2, repo tokens=0 < 1)",
      event: "issue_comment",
      delivery: "scope-2-throttle-repo-rate",
      payload: issueCommentPayload({
        owner: "acme",
        repo: "demo",
        prNumber: 1,
        commentId: 7702,
        body: "/ask Second question on acme/demo at t=0?",
        userId: 202,
        userLogin: "bob",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "advanceClock",
      label: "advance virtual clock by 30s to refill 1.0 repository token on acme/demo",
      byMs: 30_000,
    },
    {
      type: "webhook",
      label: "admit Ask #3 on acme/demo after 30s refill (repo outstanding=2, installation outstanding=2)",
      event: "issue_comment",
      delivery: "scope-3-admit-repo-a-2",
      payload: issueCommentPayload({
        owner: "acme",
        repo: "demo",
        prNumber: 1,
        commentId: 7703,
        body: "/ask Second admitted question on acme/demo?",
        userId: 202,
        userLogin: "bob",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "throttle Ask #4 on acme/demo due to repository_outstanding (repo outstanding=2 >= 2)",
      event: "issue_comment",
      delivery: "scope-4-throttle-repo-outstanding",
      payload: issueCommentPayload({
        owner: "acme",
        repo: "demo",
        prNumber: 1,
        commentId: 7704,
        body: "/ask Third question on acme/demo?",
        userId: 203,
        userLogin: "carol",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "throttle Ask #5 on acme/other-repo due to installation_outstanding (installation outstanding=2 >= 2)",
      event: "issue_comment",
      delivery: "scope-5-throttle-installation-outstanding",
      payload: issueCommentPayload({
        owner: "acme",
        repo: "other-repo",
        repoId: 1002,
        prNumber: 1,
        commentId: 7705,
        body: "/ask Question on second repository under same installation?",
        userId: 203,
        userLogin: "carol",
        authorAssociation: "MEMBER",
      }),
      expectStatus: 200,
    },
    {
      type: "dbSnapshot",
      label: "after-repo-and-installation-scope-throttling",
      tables: ["agent_work_items", "ask_quota_reservations", "ask_quota_buckets"],
    },
  ],

  reach: {
    webhookResponses: [
      {
        label: "admit Ask #1 on acme/demo (repo outstanding=1, repo tokens=0, installation outstanding=1)",
        status: 200,
      },
      {
        label: "throttle Ask #2 on acme/demo due to repository_rate (repo outstanding=1 < 2, repo tokens=0 < 1)",
        status: 200,
      },
      {
        label: "admit Ask #3 on acme/demo after 30s refill (repo outstanding=2, installation outstanding=2)",
        status: 200,
      },
      {
        label: "throttle Ask #4 on acme/demo due to repository_outstanding (repo outstanding=2 >= 2)",
        status: 200,
      },
      {
        label: "throttle Ask #5 on acme/other-repo due to installation_outstanding (installation outstanding=2 >= 2)",
        status: 200,
      },
    ],
    httpCalls: [
      { service: "github", method: "GET", pathPattern: "^/app$", minCount: 1 },
    ],
    gitCalls: [],
    logs: [
      { event: "agent_work_enqueued", minCount: 2 },
      { event: "agent_work_throttled", minCount: 3 },
      { event: "webhook_handled", minCount: 5 },
    ],
    dbRows: [
      {
        table: "ask_quota_buckets",
        where: { scope: "repository", scope_key: "repository:42:acme/demo", outstanding_count: 2 },
        minCount: 1,
      },
      {
        table: "ask_quota_buckets",
        where: { scope: "installation", scope_key: "installation:42", outstanding_count: 2 },
        minCount: 1,
      },
    ],
  },
};
