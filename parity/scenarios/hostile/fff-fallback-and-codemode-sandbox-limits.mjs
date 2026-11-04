import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  pullRequestPayload,
} from "./fixtures/common.mjs";

export default {
  id: "hostile/fff-fallback-and-codemode-sandbox-limits",
  title: "FFF unavailable fallback to git grep and QuickJS Code Mode sandbox halts for CPU, memory, workspace calls, and globals",
  area: "hostile",
  description:
    "Exercises H-DEP-03 and H-DEP-04: (1) FFF search unavailable falls back to git grep; (2) QuickJS sandbox blocks eval/Function/fetch/process; (3) halts infinite loops (guest_cpu), memory bombs (allocation), and >24 tool calls per turn (workspace_calls) with code_mode_execution_halted without crashing the worker.",
  tags: ["hostile", "fff", "codemode", "quickjs", "sandbox"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/fff-fallback-and-codemode-sandbox-limits",
  roles: ["web", "worker"],
  env: baseEnv(),

  fakes: {
    github: baseGithubFake(),
    model: {
      rules: [
        {
          id: "recon-exercises-sandbox-limits-and-search",
          match: { phase: "recon" },
          sequence: [
            {
              toolCalls: [
                {
                  id: "call_sandbox_globals_and_search",
                  name: "execute",
                  arguments: {
                    code: `
                      const search = await tools.searchWorkspace({ query: "div" });
                      const globalsCheck = {
                        fetchType: typeof fetch,
                        processType: typeof process,
                      };
                      let evalBlocked = false;
                      try { eval("1 + 1"); } catch { evalBlocked = true; }
                      return { search, globalsCheck, evalBlocked };
                    `,
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_sandbox_workspace_calls_cap",
                  name: "execute",
                  arguments: {
                    code: `
                      for (let i = 0; i < 30; i++) {
                        await tools.listChangedFiles();
                      }
                      return "unreachable";
                    `,
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_sandbox_cpu_loop",
                  name: "execute",
                  arguments: {
                    code: "while (true) {}",
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_sandbox_memory_bomb",
                  name: "execute",
                  arguments: {
                    code: "const a = []; while (true) { a.push('x'.repeat(1024 * 1024)); }",
                  },
                },
              ],
            },
            {
              toolCalls: [
                {
                  id: "call_recon_submit_after_sandbox_tests",
                  name: "submit_brief",
                  arguments: {
                    intent: "Add div function",
                    architectureNotes: "Math helpers",
                    riskAreas: ["Zero divisor"],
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
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "webhook",
      label: "open PR to exercise Code Mode sandbox limits and workspace search",
      event: "pull_request",
      delivery: "bd000001-0000-4000-8000-000000000001",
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
      label: "wait for review to complete after sandbox halts",
      timeoutMs: 20000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR to exercise Code Mode sandbox limits and workspace search", status: 202 },
    ],
    logs: [
      { event: "code_mode_execution_halted", minCount: 3 },
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 1 },
    ],
  },
};
