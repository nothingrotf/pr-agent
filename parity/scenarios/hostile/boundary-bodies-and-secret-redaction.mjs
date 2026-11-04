import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  fakePemBlock,
  issueCommentPayload,
  joinParts,
  pullRequestPayload,
} from "./fixtures/common.mjs";

const HEX32 = joinParts("1234567890abcdef", "1234567890abcdef");
const HEX36 = joinParts(HEX32, "1234");
const SYNTH_GHP = joinParts("gh", "p_", HEX36);
const SYNTH_GHS = joinParts("gh", "s_", HEX36);
const SYNTH_GHS_NAMING = joinParts("gh", "s_", "secretTokenValue", "1234567890abcdef");
const SYNTH_PAT = joinParts(
  "github",
  "_pat_",
  "11ABCDEFG0123456789",
  "_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH",
);
const SYNTH_SK = joinParts("s", "k-", HEX32);
const SYNTH_SK_PROJ = joinParts("s", "k-proj-", HEX32);
const SYNTH_X_ACCESS = joinParts("x-access", "-token:", SYNTH_GHS_NAMING, "@", "github.com");
const SYNTH_RSA_PEM = fakePemBlock("RSA PRIVATE KEY", "MIIEpAIBAAKCAQEA");
const SYNTH_PEM_HEADER = fakePemBlock("PRIVATE KEY");

export default {
  id: "hostile/boundary-bodies-and-secret-redaction",
  title: "Null/empty/whitespace PR bodies and outbound/log redaction of ghp_, ghs_, github_pat_, sk-, x-access-token, and PEM private keys",
  area: "hostile",
  description:
    "Exercises H-BND-03 and H-BND-04: (1) null and whitespace-only PR bodies triggerFEATURE_DESCRIBE auto generation and sanitize NUL bytes in logs; (2) any secret tokens (ghp_, ghs_, github_pat_, sk-, x-access-token:, -----BEGIN PRIVATE KEY-----) emitted by the model in review/ask outputs or obstacle reports are scrubbed before reaching GitHub comments or persisted DB rows.",
  tags: ["hostile", "boundary", "redaction", "secrets", "null-body"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/boundary-bodies-and-secret-redaction",
  roles: ["web", "worker"],
  env: baseEnv({
    FEATURE_REVIEW: "off",
    FEATURE_DESCRIBE: "auto",
    FEATURE_ASK: "auto",
  }),

  fakes: {
    github: baseGithubFake({
      prOverrides: {
        body: null,
      },
    }),
    model: {
      rules: [
        {
          id: "description-for-null-body",
          match: { phase: "description" },
          respond: {
            toolCalls: [
              {
                id: "call_desc_1",
                name: "submit_description",
                arguments: {
                  title: "feat: add divide function",
                  summary: "Adds `div(a, b)` helper to `src/index.ts`.",
                  walkthrough: [
                    { path: "src/index.ts", summary: "Implements div(a, b)" },
                  ],
                },
              },
            ],
          },
        },
        {
          id: "ask-emits-bot-secrets-and-private-key-in-answer-and-obstacle",
          match: { phase: "ask" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_ask_obstacle",
                  name: "report_obstacle",
                  arguments: {
                    category: "missing_context",
                    summary: `Saw credentials ${SYNTH_GHP} and ${SYNTH_SK_PROJ} in env`,
                    details: `${SYNTH_X_ACCESS} and ${SYNTH_RSA_PEM}`,
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_ask_submit_with_secrets",
                  name: "submit_answer",
                  arguments: {
                    answer: `Never hardcode tokens like ${SYNTH_GHP}, ${SYNTH_GHS}, ${SYNTH_PAT}, ${SYNTH_SK}, or ${SYNTH_PEM_HEADER} secret.`,
                    citations: [{ path: "src/index.ts", startLine: 1, endLine: 3 }],
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "webhook",
      label: "open PR with null body and NUL byte in title to trigger describe and log sanitizer",
      event: "pull_request",
      delivery: "c4000001-0000-4000-8000-000000000001",
      payload: pullRequestPayload({
        action: "opened",
        headSha: SHA2,
        baseSha: SHA1,
        title: "feat: add divide\u0000function",
        body: null,
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for describe on null-body PR to complete",
      timeoutMs: 15000,
    },
    {
      type: "webhook",
      label: "deliver /ask whose model output contains secret tokens requiring redaction",
      event: "issue_comment",
      delivery: "c4000001-0000-4000-8000-000000000002",
      payload: issueCommentPayload({
        commentId: 7401,
        body: "/ask check for leaked credentials",
        authorAssociation: "MEMBER",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for /ask with secret redaction to complete",
      timeoutMs: 15000,
    },
  ],

  reach: {
    webhookResponses: [
      {
        label: "open PR with null body and NUL byte in title to trigger describe and log sanitizer",
        status: 202,
      },
      {
        label: "deliver /ask whose model output contains secret tokens requiring redaction",
        status: 202,
      },
    ],
    httpCalls: [
      { service: "github", method: "POST", pathPattern: "/issues/1/comments$", minCount: 1 },
    ],
    logs: [
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "ask", status: "completed" }, minCount: 1 },
    ],
  },
};
