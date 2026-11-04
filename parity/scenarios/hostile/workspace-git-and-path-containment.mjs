import {
  baseEnv,
  baseGithubFake,
  pullRequestPayload,
  SHA1,
  SHA2,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/workspace-git-and-path-containment",
  title: "Unsafe repo name/SHA rejection, symlink stripping, and path traversal containment in workspace tools",
  area: "hostile",
  description:
    "Exercises H-PTR-04, H-PTR-05, H-PTR-08, H-PTR-09: unsafe repo part (../evil), invalid non-hex head SHA, symlink removal during workspace prep, and model attempts to read ../secret.txt or /etc/passwd via readWorkspaceFile.",
  tags: ["hostile", "workspace", "path-traversal", "symlink", "security"],
  roles: ["web", "worker"],
  env: baseEnv({
    QUEUE_RETRY_LIMIT: "0",
  }),
  fakes: {
    github: baseGithubFake(),
    model: {
      rules: [
        {
          id: "recon-probes-path-traversal",
          match: { phase: "recon" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_recon_traverse",
                  name: "execute",
                  arguments: {
                    code: `
                      const results = [];
                      for (const badPath of ["../secret.txt", "/etc/passwd", "src/../../etc/hosts", ""]) {
                        try {
                          await tools.readWorkspaceFile({ path: badPath, startLine: 1, endLine: 5 });
                          results.push({ badPath, ok: true });
                        } catch (err) {
                          results.push({ badPath, ok: false, message: String(err && err.message || err) });
                        }
                      }
                      const valid = await tools.readWorkspaceFile({ path: "src/index.ts", startLine: 1, endLine: 10 });
                      return { results, valid };
                    `,
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_recon_brief",
                  name: "submit_brief",
                  arguments: {
                    intent: "Verify path traversal containment",
                    architectureNotes: "Contained workspace reader",
                    riskAreas: ["None"],
                    fileMap: [{ path: "src/index.ts", role: "math" }],
                    specialistFocus: {
                      correctness: "Check math",
                      security: "Check traversal",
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
          id: "specialist-no-findings",
          match: { phase: "specialist" },
          respond: {
            toolCalls: [
              {
                id: "call_spec",
                name: "submit_specialist_report",
                arguments: { status: "no_findings", findings: [] },
              },
            ],
          },
        },
        {
          id: "synthesis-clean",
          match: { phase: "synthesis" },
          respond: {
            toolCalls: [
              {
                id: "call_synth",
                name: "publish_summary",
                arguments: {
                  size: "XS",
                  mergeability: "Clean containment verified",
                  blastRadius: "Low",
                  followUps: [],
                  findings: [],
                },
              },
            ],
          },
        },
      ],
    },
    posthog: { mode: "ok" },
  },
  steps: [
    {
      type: "webhook",
      label: "PR with unsafe repository name 'bad/name' passes intake and fails assertGitRepoPart in worker",
      event: "pull_request",
      delivery: "deliv-ws-unsafe-repo",
      payload: pullRequestPayload({
        repo: "bad/name",
        prNumber: 2,
        headSha: SHA2,
        baseSha: SHA1,
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "PR with non-hex 40-char head SHA fails assertGitSha in worker",
      event: "pull_request",
      delivery: "deliv-ws-invalid-sha",
      payload: pullRequestPayload({
        prNumber: 3,
        headSha: "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz",
        baseSha: SHA1,
      }),
      expectStatus: 200,
    },
    {
      type: "webhook",
      label: "valid PR where model probes path traversal in readWorkspaceFile",
      event: "pull_request",
      delivery: "deliv-ws-valid-pr",
      payload: pullRequestPayload({
        prNumber: 1,
        headSha: SHA2,
        baseSha: SHA1,
      }),
      expectStatus: 200,
    },
    {
      type: "waitForQuiescence",
      label: "wait for all three review items to settle",
    },
  ],
  reach: {
    webhookResponses: [
      { label: "PR with unsafe repository name 'bad/name' passes intake and fails assertGitRepoPart in worker", status: 200 },
      { label: "PR with non-hex 40-char head SHA fails assertGitSha in worker", status: 200 },
      { label: "valid PR where model probes path traversal in readWorkspaceFile", status: 200 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { pr_number: 2, status: "failed" }, minCount: 1 },
      { table: "agent_work_items", where: { pr_number: 3, status: "failed" }, minCount: 1 },
      { table: "agent_work_items", where: { pr_number: 1, status: "completed" }, minCount: 1 },
    ],
  },
};
