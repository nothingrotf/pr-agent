import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/model-output-validation-and-repair-loops",
  title: "Model missing submit nudge, validateReviewPayload repair loop, evidence stripping, and malformed boundPolicyJudge",
  area: "hostile",
  description:
    "Exercises H-INP-08: (1) recon text-only reply nudged into calling submit_brief; (2) specialist finding without evidence stripped by assertFindingsHaveEvidence; (3) synthesis publish_summary with multi-line/backtick prose, internal-failure phrasing, and out-of-diff inline anchor repaired via validation_repair loop; (4) bound_policy_judge malformed JSON output degrades gracefully.",
  tags: ["hostile", "model-validation", "repair-loop", "evidence", "bound-policy-judge"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/model-output-validation-and-repair-loops",
  roles: ["web", "worker"],
  env: baseEnv(),

  fakes: {
    github: baseGithubFake(),
    model: {
      rules: [
        {
          id: "recon-missing-submit-then-nudge-recovery",
          match: { phase: "recon" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_recon_read",
                  name: "execute",
                  arguments: {
                    code: "return await tools.readWorkspaceFile({ path: 'src/index.ts', startLine: 1, endLine: 10 });",
                  },
                },
              ],
            },
            {
              content: "I have inspected the files and finished my investigation.",
            },
            {
              toolCalls: [
                {
                  id: "call_recon_brief",
                  name: "submit_brief",
                  arguments: {
                    intent: "Add division helper",
                    architectureNotes: "Math module",
                    riskAreas: ["Zero division"],
                    fileMap: [{ path: "src/index.ts", role: "math" }],
                    specialistFocus: {
                      correctness: "Check div(a, b) for zero divisor",
                      security: "Check input validation",
                      quality: "None",
                      tests: "None",
                    },
                  },
                },
              ],
            },
          ],
        },
        {
          id: "specialist-correctness-with-evidence",
          match: { phase: "specialist", specialist: "correctness" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_corr_read",
                  name: "execute",
                  arguments: {
                    code: "return await tools.readWorkspaceFile({ path: 'src/index.ts', startLine: 1, endLine: 6 });",
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_corr_submit",
                  name: "submit_specialist_report",
                  arguments: {
                    status: "findings",
                    findings: [
                      {
                        title: "Division by zero returns Infinity",
                        severity: "high",
                        confidence: "high",
                        filePath: "src/index.ts",
                        startLine: 4,
                        endLine: 6,
                        explanation: "div(a, 0) divides by zero without checking b === 0.",
                        suggestion: "if (b === 0) throw new RangeError('divisor cannot be zero');",
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
        {
          id: "specialist-security-unevidenced-finding-stripped",
          match: { phase: "specialist", specialist: "security" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_sec_submit_no_read",
                  name: "submit_specialist_report",
                  arguments: {
                    status: "findings",
                    findings: [
                      {
                        title: "Hallucinated finding in unread file",
                        severity: "medium",
                        confidence: "high",
                        filePath: "README.md",
                        startLine: 1,
                        endLine: 1,
                        explanation: "Claimed issue without reading README.md.",
                      },
                    ],
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_sec_submit_repaired",
                  name: "submit_specialist_report",
                  arguments: {
                    status: "no_findings",
                    findings: [],
                  },
                },
              ],
            },
          ],
        },
        {
          id: "specialist-default-others",
          match: { phase: "specialist" },
          respond: {
            toolCalls: [
              {
                id: "call_spec_other",
                name: "submit_specialist_report",
                arguments: {
                  status: "no_findings",
                  findings: [],
                },
              },
            ],
          },
        },
        {
          id: "bound-policy-judge-malformed-json",
          match: { phase: "bound_policy_judge" },
          respond: {
            content: "```json\n{ malformed json without closing brace\n```",
          },
        },
        {
          id: "synthesis-invalid-prose-and-anchor-then-repaired",
          match: { phase: "synthesis" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_synth_bad",
                  name: "publish_summary",
                  arguments: {
                    size: "XS",
                    mergeability: "Multi-line\nprose with `backticks` and | pipe",
                    blastRadius: "Internal runtime error while analyzing blast radius",
                    followUps: ["Timed out waiting for specialist"],
                    findings: [
                      {
                        title: "Out of diff anchor",
                        severity: "high",
                        confidence: "high",
                        filePath: "src/index.ts",
                        startLine: 99,
                        endLine: 105,
                        explanation: "Anchor outside diff lines.",
                      },
                    ],
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_synth_good",
                  name: "publish_summary",
                  arguments: {
                    size: "XS",
                    mergeability: "Needs guard for zero divisor before merge",
                    blastRadius: "Isolated to callers of div in src/index.ts",
                    followUps: ["Add unit test for zero divisor"],
                    findings: [
                      {
                        title: "Division by zero returns Infinity",
                        severity: "high",
                        confidence: "high",
                        filePath: "src/index.ts",
                        startLine: 4,
                        endLine: 6,
                        explanation: "div(a, 0) divides by zero without checking b === 0.",
                        suggestion: "if (b === 0) throw new RangeError('divisor cannot be zero');",
                      },
                    ],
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
      label: "open PR to exercise nudge, evidence check, synthesis repair loop, and policy judge fallback",
      event: "pull_request",
      delivery: "bb000001-0000-4000-8000-000000000001",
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
      label: "wait for review with repair loops to complete",
      timeoutMs: 20000,
    },
  ],

  reach: {
    webhookResponses: [
      {
        label: "open PR to exercise nudge, evidence check, synthesis repair loop, and policy judge fallback",
        status: 202,
      },
    ],
    httpCalls: [
      { service: "model", method: "POST", pathPattern: "/v1/chat/completions$", minCount: 5 },
      { service: "github", method: "POST", pathPattern: "/pulls/1/reviews$", minCount: 1 },
    ],
    logs: [
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 1 },
    ],
  },
};
