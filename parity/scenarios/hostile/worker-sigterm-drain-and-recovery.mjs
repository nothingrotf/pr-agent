import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/worker-sigterm-drain-and-recovery",
  title: "Barrier-synchronized worker SIGTERM during active review execution and clean recovery after restart",
  area: "hostile",
  description:
    "Exercises H-CAN-05: sends SIGTERM to worker while a review job is deterministically held at a barrier, verifies graceful shutdown drain behavior without corrupting durable state, and verifies work recovery after worker restart.",
  tags: ["hostile", "sigterm", "shutdown", "drain", "recovery"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/worker-sigterm-drain-and-recovery",
  roles: ["web", "worker"],
  env: baseEnv(),

  fakes: {
    github: baseGithubFake(),
    model: {
      rules: [
        {
          id: "recon-held-for-sigterm",
          match: { phase: "recon" },
          times: 1,
          holdBarrier: "worker_sigterm_barrier",
          respond: {
            toolCalls: [
              {
                id: "call_recon_sigterm",
                name: "submit_brief",
                arguments: {
                  intent: "Add div helper",
                  architectureNotes: "Math helpers",
                  riskAreas: ["Zero divisor"],
                  fileMap: [{ path: "src/index.ts", role: "math" }],
                  specialistFocus: {
                    correctness: "Check zero divisor",
                    security: "None",
                    quality: "None",
                    tests: "None",
                  },
                },
              },
            ],
          },
        },
        ...baseReviewModelRules(),
      ],
    },
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "webhook",
      label: "open PR to start review held at worker_sigterm_barrier",
      event: "pull_request",
      delivery: "c2000001-0000-4000-8000-000000000001",
      payload: pullRequestPayload({
        action: "opened",
        headSha: SHA2,
        baseSha: SHA1,
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "barrier",
      label: "wait until worker is inside recon call",
      action: "waitReached",
      name: "worker_sigterm_barrier",
      timeoutMs: 10000,
    },
    {
      type: "barrier",
      label: "release recon barrier immediately before graceful SIGTERM stop",
      action: "release",
      name: "worker_sigterm_barrier",
    },
    {
      type: "instanceLifecycle",
      label: "stop worker with SIGTERM during active execution",
      role: "worker",
      action: "stop",
      signal: "SIGTERM",
    },
    {
      type: "advanceClock",
      label: "advance clock past stale running work and lease TTL thresholds",
      byMs: 905_000,
    },
    {
      type: "instanceLifecycle",
      label: "start worker to finish or recover any drained/interrupted work",
      role: "worker",
      action: "start",
    },
    {
      type: "waitForQuiescence",
      label: "wait for review work to settle after worker restart",
      timeoutMs: 15000,
      tickClockMs: 1000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR to start review held at worker_sigterm_barrier", status: 202 },
    ],
    logs: [
      { event: "webhook_received", minCount: 1 },
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 1 },
    ],
  },
};
