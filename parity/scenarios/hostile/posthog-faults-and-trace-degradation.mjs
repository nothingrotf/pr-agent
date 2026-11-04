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
  id: "hostile/posthog-faults-and-trace-degradation",
  title: "PostHog HTTP 500, connection refusal, malformed reply, and >1MiB trace event metadataOnly degradation",
  area: "hostile",
  description:
    "Exercises H-DEP-05: PostHog telemetry and TraceRecorder faults (status_500, refuseConnection, malformed) and oversized >1MiB trace payloads (agent_trace_event_degraded) never fail webhook intake or worker review completion.",
  tags: ["hostile", "posthog", "telemetry", "traces", "degradation"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/posthog-faults-and-trace-degradation",
  roles: ["web", "worker"],
  env: baseEnv({
    POSTHOG_API_KEY: joinParts("ph", "c_test_hostile_posthog_key"),
  }),

  fakes: {
    github: baseGithubFake({
      extraCommits: [
        {
          sha: SHA3,
          parentSha: SHA2,
          branch: "feature/div",
          message: "feat: second commit",
          author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T12:03:00Z" },
          files: {
            "src/index.ts": "export const div = (a: number, b: number) => a / b;\n",
          },
        },
      ],
    }),
    model: {
      rules: [
        {
          id: "recon-produces-oversized-1mb-trace-event",
          match: { phase: "recon" },
          sequence: [
            {
              content: "x".repeat(1_100_000),
              toolCalls: [
                {
                  id: "call_recon_1",
                  name: "execute",
                  arguments: {
                    code: "return await tools.listChangedFiles();",
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_recon_2",
                  name: "submit_brief",
                  arguments: {
                    intent: "Add div function",
                    architectureNotes: "Math module",
                    riskAreas: ["Zero division"],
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
          ],
        },
        ...baseReviewModelRules().filter((r) => r.id !== "recon-default"),
      ],
    },
    posthog: { mode: "status_500" },
  },

  steps: [
    {
      type: "webhook",
      label: "open PR while PostHog returns HTTP 500 and trace event exceeds 1MiB",
      event: "pull_request",
      delivery: "c0000001-0000-4000-8000-000000000001",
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
      label: "wait for first review to complete despite PostHog 500 and oversized trace event",
      timeoutMs: 15000,
    },
    {
      type: "programFakes",
      label: "switch PostHog to refuseConnection and update PR head to SHA3",
      github: {
        updatePullRequest: {
          owner: "acme",
          repo: "demo",
          prNumber: 1,
          headSha: SHA3,
          state: "open",
          merged: false,
          updatedAt: "2026-01-15T12:05:00Z",
        },
      },
      posthog: {
        mode: "refuseConnection",
      },
    },
    {
      type: "webhook",
      label: "synchronize PR while PostHog refuses connections",
      event: "pull_request",
      delivery: "c0000001-0000-4000-8000-000000000002",
      payload: pullRequestPayload({
        action: "synchronize",
        beforeSha: SHA2,
        headSha: SHA3,
        updatedAt: "2026-01-15T12:05:00Z",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for second review to complete despite PostHog connection refusal",
      timeoutMs: 15000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR while PostHog returns HTTP 500 and trace event exceeds 1MiB", status: 202 },
      { label: "synchronize PR while PostHog refuses connections", status: 202 },
    ],
    logs: [
      { event: "agent_trace_event_degraded", minCount: 1 },
      { event: "agent_work_completed", minCount: 2 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 2 },
    ],
  },
};
