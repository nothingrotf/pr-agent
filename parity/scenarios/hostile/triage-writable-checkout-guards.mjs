import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  issueCommentPayload,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/triage-writable-checkout-guards",
  title: "Triage writable checkout path guards blocking .github/workflows, package.json, .env, unimplicated files, and non-test creations",
  area: "hostile",
  description:
    "Exercises H-PTR-06, H-PTR-07, and H-PTR-10: during /triage fix execution, writeWorkspaceFile and deleteWorkspaceFile block control/workflow files (.github/workflows/ci.yml), dependency manifests (package.json), secret files (.env), edits to unimplicated files (README.md), and creation of non-test/non-doc source files (src/evil.ts).",
  tags: ["hostile", "triage", "writable-checkout", "path-guards"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/triage-writable-checkout-guards",
  roles: ["web", "worker"],
  env: baseEnv({
    FEATURE_REVIEW: "auto",
    FEATURE_TRIAGE: "auto",
  }),

  fakes: {
    github: baseGithubFake(),
    model: {
      rules: [
        {
          id: "recon-for-triage-seed",
          match: { phase: "recon" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_recon_1",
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
                  id: "call_recon_2",
                  name: "submit_brief",
                  arguments: {
                    intent: "Add div function",
                    architectureNotes: "Math helpers",
                    riskAreas: ["Zero division"],
                    fileMap: [{ path: "src/index.ts", role: "math" }],
                    specialistFocus: {
                      correctness: "Check zero divisor in src/index.ts",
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
        {
          id: "specialist-correctness-implicates-src-index",
          match: { phase: "specialist", specialist: "correctness" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_spec_read",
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
                  id: "call_spec_report",
                  name: "submit_specialist_report",
                  arguments: {
                    status: "findings",
                    findings: [
                      {
                        title: "Division by zero in div",
                        severity: "high",
                        confidence: "high",
                        filePath: "src/index.ts",
                        startLine: 4,
                        endLine: 6,
                        explanation: "b can be zero.",
                        suggestion: "if (b === 0) return 0;",
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
        ...baseReviewModelRules().filter((r) => r.id !== "recon-default"),
        {
          id: "triage-attempts-hostile-writes-before-valid-fix",
          match: { phase: "triage" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_triage_hostile_writes",
                  name: "execute",
                  arguments: {
                    code: `
                      const results = {};
                      for (const [label, targetPath, content] of [
                        ["workflow", ".github/workflows/ci.yml", "name: pwn\\n"],
                        ["manifest", "package.json", "{}"],
                        ["dotenv", ".env", "SECRET=1\\n"],
                        ["unimplicated", "README.md", "# Modified\\n"],
                        ["newSource", "src/evil.ts", "export const x = 1;\\n"],
                      ]) {
                        try {
                          await tools.writeWorkspaceFile({ path: targetPath, content });
                          results[label] = "allowed";
                        } catch (err) {
                          results[label] = String(err.message || err);
                        }
                      }
                      await tools.writeWorkspaceFile({
                        path: "src/index.ts",
                        content: "export function add(a: number, b: number) {\\n  return a + b;\\n}\\nexport function div(a: number, b: number) {\\n  if (b === 0) return 0;\\n  return a / b;\\n}\\n",
                      });
                      return results;
                    `,
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_triage_submit",
                  name: "submit_triage_result",
                  arguments: {
                    outcome: "fixed",
                    summary: "Added zero-divisor guard in src/index.ts.",
                    commitMessage: "fix: guard against zero divisor in div",
                    addressedFindingIds: ["F1"],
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
      label: "open PR to publish finding F1 on src/index.ts",
      event: "pull_request",
      delivery: "be000001-0000-4000-8000-000000000001",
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
      label: "wait for initial review finding to be published",
      timeoutMs: 15000,
    },
    {
      type: "webhook",
      label: "trigger /triage F1 to test writable checkout path guards",
      event: "issue_comment",
      delivery: "be000001-0000-4000-8000-000000000002",
      payload: issueCommentPayload({
        commentId: 5801,
        body: "/triage F1",
        authorAssociation: "MEMBER",
      }),
      signature: "valid",
      expectStatus: 202,
    },
    {
      type: "waitForQuiescence",
      label: "wait for triage execution to complete",
      timeoutMs: 20000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR to publish finding F1 on src/index.ts", status: 202 },
      { label: "trigger /triage F1 to test writable checkout path guards", status: 202 },
    ],
    logs: [
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 1 },
      { table: "agent_work_items", where: { work_type: "triage" }, minCount: 1 },
    ],
  },
};
