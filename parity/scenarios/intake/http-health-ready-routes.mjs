import { baseEnv, baseFakes } from "./fixtures/common.mjs";

export default {
  id: "intake/http-health-ready-routes",
  title: "HTTP health, readiness, and 404 fallback routes across web and worker roles",
  area: "intake",
  description:
    "Verifies GET /health, GET /ready, and 404 fallback routing on both ROLE=web and ROLE=worker HTTP servers.",
  tags: ["http", "health", "ready", "routing"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "intake/http-health-ready-routes",
  roles: ["web", "worker"],
  env: baseEnv(),
  fakes: baseFakes(),

  steps: [
    {
      type: "probe",
      label: "web GET /health returns 200 ok",
      target: "web",
      method: "GET",
      path: "/health",
      expectStatus: 200,
    },
    {
      type: "probe",
      label: "web GET /ready returns 200 ready",
      target: "web",
      method: "GET",
      path: "/ready",
      expectStatus: 200,
    },
    {
      type: "probe",
      label: "worker GET /health returns 200 ok",
      target: "worker",
      method: "GET",
      path: "/health",
      expectStatus: 200,
    },
    {
      type: "probe",
      label: "worker GET /ready returns 200 ready",
      target: "worker",
      method: "GET",
      path: "/ready",
      expectStatus: 200,
    },
    {
      type: "probe",
      label: "web POST /health returns 404",
      target: "web",
      method: "POST",
      path: "/health",
      expectStatus: 404,
    },
    {
      type: "probe",
      label: "web GET /webhooks returns 404",
      target: "web",
      method: "GET",
      path: "/webhooks",
      expectStatus: 404,
    },
    {
      type: "probe",
      label: "web PUT /webhooks returns 404",
      target: "web",
      method: "PUT",
      path: "/webhooks",
      expectStatus: 404,
    },
    {
      type: "probe",
      label: "web DELETE /ready returns 404",
      target: "web",
      method: "DELETE",
      path: "/ready",
      expectStatus: 404,
    },
    {
      type: "probe",
      label: "web GET /unknown returns 404",
      target: "web",
      method: "GET",
      path: "/unknown",
      expectStatus: 404,
    },
    {
      type: "probe",
      label: "worker POST /health returns 404",
      target: "worker",
      method: "POST",
      path: "/health",
      expectStatus: 404,
    },
    {
      type: "probe",
      label: "worker GET /unknown returns 404",
      target: "worker",
      method: "GET",
      path: "/unknown",
      expectStatus: 404,
    },
  ],

  reach: {
    webhookResponses: [],
    httpCalls: [
      { service: "github", method: "GET", pathPattern: "^/app$", minCount: 1 },
    ],
    gitCalls: [],
    logs: [
      { event: "server_started", minCount: 1 },
      { event: "agent_worker_started", minCount: 1 },
    ],
    dbRows: [],
  },
};
