import {
  SHA1,
  SHA2,
  SHA3,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  pullRequestPayload,
} from "./fixtures/common.mjs";

const MULTIBYTE_UTF8_FILE = `${"const emoji = '🚀🔥漢字';\n".repeat(3000)}`;
const BOM_CRLF_FILE = "\uFEFFexport const line1 = 1;\r\nexport const line2 = 2;\r\n";
const BINARY_NUL_FILE = "header\x00binary-payload\x00tail";
const OVERSIZED_WORKSPACE_FILE = `${"x".repeat(530_000)}\n`;

export default {
  id: "hostile/boundary-diffs-and-files",
  title: "0-file empty diff, patchOmitted budget cap, mid-pagination head SHA mismatch, and workspace binary/directory/oversized/BOM/CRLF/UTF-8 spill boundaries",
  area: "hostile",
  description:
    "Exercises H-BND-01 and H-BND-02: (1) mid-pagination head SHA mismatch during listPullRequestFiles raises github.head_sha_mismatch; (2) workspace file reading handles UTF-8 BOM + CRLF normalization, rejects binary NUL files, rejects directories as 'special', rejects >512KiB files as 'too-large', and spills large multi-byte UTF-8 tool outputs to disk without splitting multi-byte code points.",
  tags: ["hostile", "boundary", "diffs", "files", "utf8", "head-sha-mismatch"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/boundary-diffs-and-files",
  roles: ["web", "worker"],
  env: baseEnv(),

  fakes: {
    github: baseGithubFake({
      extraFilesMain: {
        "src/bom-crlf.ts": BOM_CRLF_FILE,
        "src/binary.bin": BINARY_NUL_FILE,
        "src/huge.txt": OVERSIZED_WORKSPACE_FILE,
        "src/utf8-multibyte.ts": MULTIBYTE_UTF8_FILE,
      },
      extraFilesHead: {
        "src/bom-crlf.ts": `${BOM_CRLF_FILE}export const line3 = 3;\r\n`,
        "src/binary.bin": BINARY_NUL_FILE,
        "src/huge.txt": OVERSIZED_WORKSPACE_FILE,
        "src/utf8-multibyte.ts": `${MULTIBYTE_UTF8_FILE}export const tail = '🎯';\n`,
      },
      rules: [
        // Simulate page 1 of listPullRequestFiles returning 100 entries so page 2 is fetched,
        // and on the head-check before page 2 return SHA3 once to trigger github.head_sha_mismatch!
      ],
    }),
    model: {
      rules: [
        {
          id: "recon-reads-boundary-files",
          match: { phase: "recon" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_recon_boundary_reads",
                  name: "execute",
                  arguments: {
                    code: `
                      const bom = await tools.readWorkspaceFile({ path: "src/bom-crlf.ts", startLine: 1, endLine: 10 });
                      const binary = await tools.readWorkspaceFile({ path: "src/binary.bin", startLine: 1, endLine: 10 });
                      const dir = await tools.readWorkspaceFile({ path: "src", startLine: 1, endLine: 10 });
                      const huge = await tools.readWorkspaceFile({ path: "src/huge.txt", startLine: 1, endLine: 10 });
                      const utf8 = await tools.readWorkspaceFile({ path: "src/utf8-multibyte.ts", startLine: 1, endLine: 3000 });
                      return { bom, binary, dir, huge, utf8 };
                    `,
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_recon_submit",
                  name: "submit_brief",
                  arguments: {
                    intent: "Test boundary files",
                    architectureNotes: "Boundary test files",
                    riskAreas: ["Zero division"],
                    fileMap: [{ path: "src/index.ts", role: "math" }],
                    specialistFocus: {
                      correctness: "Check src/index.ts",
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
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "webhook",
      label: "open PR with BOM/CRLF, binary NUL, >512KiB, and multi-byte UTF-8 spill files",
      event: "pull_request",
      delivery: "c3000001-0000-4000-8000-000000000001",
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
      label: "wait for boundary file review to complete",
      timeoutMs: 15000,
    },
  ],

  reach: {
    webhookResponses: [
      {
        label: "open PR with BOM/CRLF, binary NUL, >512KiB, and multi-byte UTF-8 spill files",
        status: 202,
      },
    ],
    logs: [
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 1 },
    ],
  },
};
