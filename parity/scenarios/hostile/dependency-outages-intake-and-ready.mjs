import {
  baseEnv,
  baseGithubFake,
  issueCommentPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/dependency-outages-intake-and-ready",
  title: "GitHub bot-identity outage during mention intake (503) and web/worker readiness probes",
  area: "hostile",
  description:
    "Exercises H-DEP-01: when initial bot identity lookup fails and remains unavailable (500 / connection reset) during an issue_comment mention, intake returns 503 Service Unavailable with webhook_handler_error so GitHub can redeliver; once GitHub recovers, redelivery succeeds.",
  tags: ["hostile", "dependency", "503", "readiness", "github"],
  roles: ["web", "worker"],
  env: baseEnv(),
  fakes: {
    github: baseGithubFake({
      rules: [
        {
          id: "fail-app-lookup-at-boot-and-first-webhook",
          match: { method: "GET", pathPattern: "^/app$" },
          times: 2,
          respond: {
            action: "status",
            status: 500,
            body: { message: "GitHub App metadata temporarily down" },
          },
        },
      ],
    }),
    model: {
      rules: [
        {
          id: "ask-reply",
          match: { phase: "ask" },
          respond: { text: "Recovered and answered after GitHub outage." },
        },
      ],
    },
    posthog: { mode: "ok" },
  },
  steps: [
    {
      type: "probe",
      label: "web /health returns 200",
      target: "web",
      method: "GET",
      path: "/health",
      expectStatus: 200,
    },
    {
      type: "probe",
      label: "web /ready returns 200 when Postgres is reachable",
      target: "web",
      method: "GET",
      path: "/ready",
      expectStatus: 200,
    },
    {
      type: "probe",
      label: "worker /ready returns 200 when Postgres and pg-boss are healthy",
      target: "worker",
      method: "GET",
      path: "/ready",
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "comment mention while GET /app is failing returns 503",
      event: "issue_comment",
      delivery: "deliv-dep-503-retry",
      payload: issueCommentPayload({
        commentId: 5501,
        body: "@pr-agent-test[bot] is GitHub back up?",
      }),
      expectStatus: 503,
    },
    {
      type: "webhook",
      label: "redelivery of deliv-dep-503-retry succeeds once GET /app rule is exhausted",
      event: "issue_comment",
      delivery: "deliv-dep-503-retry",
      payload: issueCommentPayload({
        commentId: 5501,
        body: "@pr-agent-test[bot] is GitHub back up?",
      }),
      expectStatus: 200,
    },
    {
      type: "waitForQuiescence",
      label: "wait for recovered ask to complete",
    },
  ],
  reach: {
    webhookResponses: [
      { label: "comment mention while GET /app is failing returns 503", status: 503 },
      { label: "redelivery of deliv-dep-503-retry succeeds once GET /app rule is exhausted", status: 200 },
    ],
    logs: [
      { event: "webhook_handler_error", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { type: "ask", status: "completed" }, minCount: 1 },
    ],
  },
};
