import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/lease-expiry-fencing-and-hop-collision",
  title: "Crash-leftover running work item sweep after lease TTL expiry and lease_epoch fencing increment",
  area: "hostile",
  description:
    "Exercises H-STATE-07: a worker killed mid-execution leaves agent_work_items in running state with an active pr_actor_leases row; after advancing clock past lease TTL and stale running timeout, restarting worker sweeps lost running work, increments lease_epoch, and completes the review.",
  tags: ["hostile", "lease", "fencing", "crash-recovery", "epoch"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/lease-expiry-fencing-and-hop-collision",
  roles: ["web", "worker"],
  env: baseEnv(),

  fakes: {
    github: baseGithubFake(),
    model: {
      rules: baseReviewModelRules({
        reconHoldBarrier: "recon_crash_barrier",
      }),
    },
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "webhook",
      label: "open PR to start review and acquire lease epoch 1",
      event: "pull_request",
      delivery: "b9000001-0000-4000-8000-000000000001",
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
      label: "wait until worker is inside recon model call with lease held",
      action: "waitReached",
      name: "recon_crash_barrier",
      timeoutMs: 10000,
    },
    {
      type: "dbSnapshot",
      label: "while-worker-running-epoch-1",
      tables: ["pr_actor_leases", "agent_work_items"],
    },
    {
      type: "instanceLifecycle",
      label: "SIGKILL worker mid-flight leaving running work item and held lease",
      role: "worker",
      action: "kill",
      signal: "SIGKILL",
    },
    {
      type: "barrier",
      label: "release recon barrier after worker crash",
      action: "release",
      name: "recon_crash_barrier",
    },
    {
      type: "programFakes",
      label: "replace model rules with non-blocking rules for recovery run",
      model: {
        addRules: baseReviewModelRules(),
      },
    },
    {
      type: "advanceClock",
      label: "advance clock 905s past 900s pr_actor_leases TTL and 240s stale-running threshold",
      byMs: 905_000,
    },
    {
      type: "instanceLifecycle",
      label: "start worker to sweep lost running work and reclaim lease with epoch 2",
      role: "worker",
      action: "start",
    },
    {
      type: "waitForQuiescence",
      label: "wait for reclaimed review work item to complete",
      timeoutMs: 15000,
      tickClockMs: 1000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR to start review and acquire lease epoch 1", status: 202 },
    ],
    logs: [
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 1 },
    ],
  },
};
