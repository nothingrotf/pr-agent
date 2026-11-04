import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/concurrent-ci-projection-and-lease-races",
  title: "Barrier-synchronized CI projection progress comment revision race and lease epoch fencing on stolen lease",
  area: "hostile",
  description:
    "Exercises H-CONC-03 and H-CONC-04 using deterministic barriers: (1) while a review holds the PR actor lease at a barrier, an external lease epoch increment (simulating an expired lease stolen by a second worker) fences out the first worker's progress/completion writes (lease_lost); (2) concurrent check_run webhook triggers ci_projection alongside progress comment updates.",
  tags: ["hostile", "concurrency", "ci-projection", "lease-fencing", "barriers"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/concurrent-ci-projection-and-lease-races",
  roles: ["web", "worker"],
  env: baseEnv(),

  fakes: {
    github: baseGithubFake(),
    model: {
      rules: [
        {
          id: "recon-held-for-lease-steal-race",
          match: { phase: "recon" },
          times: 1,
          holdBarrier: "lease_steal_mid_recon",
          respond: {
            toolCalls: [
              {
                id: "call_recon_fenced",
                name: "submit_brief",
                arguments: {
                  intent: "Add div",
                  architectureNotes: "Math",
                  riskAreas: [],
                  fileMap: [{ path: "src/index.ts", role: "math" }],
                  specialistFocus: {
                    correctness: "Check div",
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
      label: "open PR to start review and acquire lease epoch 1",
      event: "pull_request",
      delivery: "c7000001-0000-4000-8000-000000000001",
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
      label: "wait until worker is inside recon with lease epoch 1",
      action: "waitReached",
      name: "lease_steal_mid_recon",
      timeoutMs: 10000,
    },
    {
      type: "execSql",
      label: "simulate second worker stealing expired lease by incrementing pr_actor_leases.lease_epoch to 2",
      sql: `
        UPDATE pr_actor_leases
        SET holder_id = 'stolen-by-worker-2',
            lease_epoch = lease_epoch + 1,
            acquired_at = now(),
            expires_at = now() + interval '15 minutes'
        WHERE scope_key = 'acme/demo#1';
      `,
      params: [],
    },
    {
      type: "webhook",
      label: "deliver check_run completed failure webhook to trigger ci_projection alongside active review",
      event: "check_run",
      delivery: "c7000001-0000-4000-8000-000000000002",
      payload: {
        action: "completed",
        installation: { id: 42 },
        repository: {
          id: 1001,
          name: "demo",
          full_name: "acme/demo",
          owner: { login: "acme", id: 10 },
        },
        check_run: {
          id: 9001,
          name: "test",
          head_sha: SHA2,
          status: "completed",
          conclusion: "failure",
          html_url: "https://github.com/acme/demo/runs/9001",
          output: {
            title: "1 test failed",
            summary: "div(1, 0) expected RangeError",
          },
          pull_requests: [
            {
              id: 1,
              number: 1,
              head: { ref: "feature/div", sha: SHA2 },
              base: { ref: "main", sha: SHA1 },
            },
          ],
        },
      },
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "barrier",
      label: "release recon barrier so worker detects stolen lease epoch",
      action: "release",
      name: "lease_steal_mid_recon",
    },
    {
      type: "waitForQuiescence",
      label: "wait for fenced worker attempt and ci_projection to settle",
      timeoutMs: 20000,
      tickClockMs: 1000,
    },
    {
      type: "dbSnapshot",
      label: "after-lease-fencing-and-ci-projection",
      tables: ["pr_actor_leases", "agent_work_items", "pr_head_ci_state"],
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR to start review and acquire lease epoch 1", status: 202 },
      {
        label: "deliver check_run completed failure webhook to trigger ci_projection alongside active review",
        status: 202,
      },
    ],
    logs: [
      { event: "webhook_received", minCount: 2 },
    ],
    dbRows: [
      { table: "pr_actor_leases", where: { scope_key: "acme/demo#1" }, minCount: 1 },
    ],
  },
};
