import { baseEnv, baseGithubFake, joinParts } from "./fixtures/common.mjs";

const INVALID_PEM_WITH_SYNTH_TOKEN = joinParts(
  "not-a-valid-pem-key-",
  "gh",
  "p_",
  "1234567890",
  "abcdefghijklmnopqrstuv",
);

export default {
  id: "hostile/startup-config-and-models-json-invalid",
  title: "Hostile startup environment variables, cross-field config violations, and invalid models.json catalogs",
  area: "hostile",
  description:
    "Exercises H-INP-03 and H-INP-04: missing required env vars, invalid PEM private key with secret redaction, strict boolean failure (REVIEW_TESTS_EVIDENCE=1), invalid cadence+review combination, incomplete fallback model pair, retry delay >= prompt timeout, lease renewal >= lease TTL, heartbeat < 10, polling < 0.5, ask reservation > budget, missing MODELS_JSON_PATH, and unknown provider without catalog.",
  tags: ["hostile", "startup", "config", "models-json"],
  roles: [],
  env: baseEnv(),
  fakes: {
    github: baseGithubFake(),
    model: { rules: [] },
    posthog: { mode: "ok" },
  },
  steps: [
    {
      type: "startupProbe",
      label: "missing DATABASE_URL fails startup",
      role: "web",
      env: { DATABASE_URL: null },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "missing WEBHOOK_SECRET on web fails startup",
      role: "web",
      env: { WEBHOOK_SECRET: null },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "invalid GITHUB_APP_PRIVATE_KEY fails startup with redacted secret",
      role: "web",
      env: { GITHUB_APP_PRIVATE_KEY: INVALID_PEM_WITH_SYNTH_TOKEN },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "legacy boolean REVIEW_TESTS_EVIDENCE=1 rejected by readStrictBoolean",
      role: "web",
      env: { REVIEW_TESTS_EVIDENCE: "1" },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "FEATURE_REVIEW_CADENCE=every_push with FEATURE_REVIEW=manual rejected",
      role: "web",
      env: {
        FEATURE_REVIEW_CADENCE: "every_push",
        FEATURE_REVIEW: "manual",
      },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "incomplete fallback model pair PI_FALLBACK_PROVIDER without PI_FALLBACK_MODEL",
      role: "worker",
      env: {
        PI_FALLBACK_PROVIDER: "openai",
        PI_FALLBACK_MODEL: "",
      },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "PI_PROVIDER_MAX_RETRY_DELAY_MS >= PROVIDER_PROMPT_TIMEOUT_MS rejected",
      role: "worker",
      env: {
        PROVIDER_PROMPT_TIMEOUT_MS: "10000",
        PI_PROVIDER_MAX_RETRY_DELAY_MS: "10000",
      },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "PR_ACTOR_LEASE_RENEWAL_INTERVAL_SECONDS >= PR_ACTOR_LEASE_TTL_SECONDS rejected",
      role: "worker",
      env: {
        PR_ACTOR_LEASE_TTL_SECONDS: "60",
        PR_ACTOR_LEASE_RENEWAL_INTERVAL_SECONDS: "60",
      },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "QUEUE_HEARTBEAT_SECONDS < 10 rejected",
      role: "worker",
      env: {
        QUEUE_HEARTBEAT_SECONDS: "9",
      },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "QUEUE_POLLING_INTERVAL_SECONDS < 0.5 rejected",
      role: "worker",
      env: {
        QUEUE_POLLING_INTERVAL_SECONDS: "0.2",
      },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "ASK_PROVIDER_RESERVATION_TOKENS > ASK_PROVIDER_BUDGET_TOKENS rejected",
      role: "web",
      env: {
        ASK_PROVIDER_BUDGET_TOKENS: "1000",
        ASK_PROVIDER_RESERVATION_TOKENS: "2000",
      },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "invalid SLASH_ALLOWED_ASSOCIATIONS entry rejected",
      role: "web",
      env: {
        SLASH_ALLOWED_ASSOCIATIONS: "MEMBER,SUPERUSER",
      },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "non-existent MODELS_JSON_PATH on worker rejected",
      role: "worker",
      env: {
        MODELS_JSON_PATH: "/tmp/nonexistent-parity-models-catalog.json",
      },
      expectExitCode: 1,
    },
    {
      type: "startupProbe",
      label: "unknown PI_PROVIDER without models.json catalog on worker rejected",
      role: "worker",
      env: {
        MODELS_JSON_PATH: "",
        PI_PROVIDER: "nonexistent-provider-xyz",
        PI_MODEL: "custom-model",
      },
      expectExitCode: 1,
    },
  ],
  reach: {
    logs: [
      { event: "startup_failed", minCount: 14 },
    ],
  },
};
