import {
  SHA_HEAD_1,
  baseEnv,
  baseFakes,
  statusPayload,
} from "./fixtures/common.mjs";

function pad3(n) {
  return String(n).padStart(3, "0");
}

function isoAtSecondOffset(seconds) {
  const baseMs = Date.parse("2026-01-15T10:00:00.000Z");
  return new Date(baseMs + seconds * 1000).toISOString();
}

const first200Steps = Array.from({ length: 200 }, (_, idx) => {
  const num = idx + 1;
  const ts = isoAtSecondOffset(num);
  return {
    type: "webhook",
    label: `record status check-${pad3(num)} (${num}/200)`,
    event: "status",
    delivery: `ci-trunc-${pad3(num)}`,
    payload: statusPayload({
      sha: SHA_HEAD_1,
      context: `check-${pad3(num)}`,
      state: "success",
      createdAt: ts,
      updatedAt: ts,
    }),
    expectStatus: 200,
  };
});

export default {
  id: "intake/ci-facts-truncation-eviction",
  title: "pr_head_ci_state 200-check cap, oldest observed_at eviction, and sticky truncated flag",
  area: "intake",
  description:
    "Delivers 200 distinct status checks via POST /webhooks (truncated=false), then a 201st status check to trigger eviction of check-001 (oldest observed_at) and set truncated=true, then updates an existing check to verify truncated remains sticky.",
  tags: ["ci", "truncation", "eviction", "boundaries"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "intake/ci-facts-truncation-eviction",
  roles: ["web"],
  env: baseEnv({
    FEATURE_REVIEW: "manual",
  }),
  fakes: baseFakes(),

  steps: [
    ...first200Steps,
    {
      type: "dbSnapshot",
      label: "at-exact-200-checks-before-truncation",
      tables: ["pr_head_ci_state"],
    },
    {
      type: "webhook",
      label: "record 201st status check-201 to evict oldest check-001 and set truncated=true",
      event: "status",
      delivery: "ci-trunc-201",
      payload: statusPayload({
        sha: SHA_HEAD_1,
        context: "check-201",
        state: "success",
        createdAt: isoAtSecondOffset(201),
        updatedAt: isoAtSecondOffset(201),
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "update existing check-201 in place (200 keys total) and verify truncated stays true",
      event: "status",
      delivery: "ci-trunc-202-sticky",
      payload: statusPayload({
        sha: SHA_HEAD_1,
        context: "check-201",
        state: "failure",
        createdAt: isoAtSecondOffset(201),
        updatedAt: isoAtSecondOffset(202),
      }),
      expectStatus: 200,
    },
    {
      type: "dbSnapshot",
      label: "after-201st-check-eviction-and-sticky-truncated",
      tables: ["pr_head_ci_state"],
    },
  ],

  reach: {
    webhookResponses: [
      { label: "record status check-001 (1/200)", status: 200 },
      { label: "record status check-200 (200/200)", status: 200 },
      {
        label: "record 201st status check-201 to evict oldest check-001 and set truncated=true",
        status: 200,
      },
      {
        label: "update existing check-201 in place (200 keys total) and verify truncated stays true",
        status: 200,
      },
    ],
    httpCalls: [
      { service: "github", method: "GET", pathPattern: "^/app$", minCount: 1 },
    ],
    gitCalls: [],
    logs: [
      { event: "ci_projection_enqueued", minCount: 202 },
    ],
    dbRows: [
      {
        table: "pr_head_ci_state",
        where: {
          owner: "acme",
          repo: "demo",
          head_sha: SHA_HEAD_1,
          rollup: "failing",
          version: 202,
          truncated: true,
        },
        minCount: 1,
      },
    ],
  },
};
