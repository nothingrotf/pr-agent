import {
  SHA1,
  SHA2,
  baseEnv,
  baseGithubFake,
  baseReviewModelRules,
  pullRequestPayload,
} from "./fixtures/common.mjs";

const LONG_POLICY_BODY = `${"Always check divisor non-zero before division. ".repeat(100)}\n`;
const OVERSIZED_POLICY_BODY = `${"X".repeat(66_000)}\n`;
const OVERSIZED_AGENTS_MD = `# Oversized instructions\n${"Y".repeat(34_000)}\n`;

export default {
  id: "hostile/repo-policy-and-instruction-files-malformed",
  title: "Malformed .mdc repository policy rules, body truncation, and oversized AGENTS.md/CLAUDE.md handling",
  area: "hostile",
  description:
    "Exercises H-INP-06: unclosed frontmatter, invalid YAML, invalid schema keys, empty rule body, >4000 char body truncation (repo_policy_body_cut), >64KiB .mdc skip, empty CLAUDE.md skip, and >32KiB AGENTS.md skip without aborting review.",
  tags: ["hostile", "repo-policy", "mdc", "instruction-files"],

  clock: {
    initialIso: "2026-01-15T12:00:00.000Z",
  },
  seed: "hostile/repo-policy-and-instruction-files-malformed",
  roles: ["web", "worker"],
  env: baseEnv(),

  fakes: {
    github: baseGithubFake({
      extraFilesMain: {
        ".pr-agent/01-unclosed.mdc": "---\nalwaysApply: true\nRule with unclosed frontmatter.\n",
        ".pr-agent/02-badyaml.mdc": "---\nalwaysApply: [unclosed\n---\nRule with broken YAML.\n",
        ".pr-agent/03-badschema.mdc": "---\nalwaysApply: \"yes\"\nextraKey: 123\n---\nRule with invalid schema.\n",
        ".pr-agent/04-emptybody.mdc": "---\nalwaysApply: true\n---\n   \n\t\n",
        ".pr-agent/05-longbody.mdc": `---\ndescription: Long rule body\nalwaysApply: true\n---\n${LONG_POLICY_BODY}`,
        ".pr-agent/06-oversized.mdc": `---\nalwaysApply: true\n---\n${OVERSIZED_POLICY_BODY}`,
        "CLAUDE.md": "   \n\t  \n",
        "src/AGENTS.md": OVERSIZED_AGENTS_MD,
      },
      extraFilesHead: {
        ".pr-agent/01-unclosed.mdc": "---\nalwaysApply: true\nRule with unclosed frontmatter.\n",
        ".pr-agent/02-badyaml.mdc": "---\nalwaysApply: [unclosed\n---\nRule with broken YAML.\n",
        ".pr-agent/03-badschema.mdc": "---\nalwaysApply: \"yes\"\nextraKey: 123\n---\nRule with invalid schema.\n",
        ".pr-agent/04-emptybody.mdc": "---\nalwaysApply: true\n---\n   \n\t\n",
        ".pr-agent/05-longbody.mdc": `---\ndescription: Long rule body\nalwaysApply: true\n---\n${LONG_POLICY_BODY}`,
        ".pr-agent/06-oversized.mdc": `---\nalwaysApply: true\n---\n${OVERSIZED_POLICY_BODY}`,
        "CLAUDE.md": "   \n\t  \n",
        "src/AGENTS.md": OVERSIZED_AGENTS_MD,
      },
    }),
    model: {
      rules: baseReviewModelRules(),
    },
    posthog: { mode: "ok" },
  },

  steps: [
    {
      type: "webhook",
      label: "open PR in repository with malformed and oversized policy/instruction files",
      event: "pull_request",
      delivery: "b2000001-0000-4000-8000-000000000001",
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
      label: "wait for review to complete despite malformed policy files",
      timeoutMs: 15000,
    },
  ],

  reach: {
    webhookResponses: [
      { label: "open PR in repository with malformed and oversized policy/instruction files", status: 202 },
    ],
    logs: [
      { event: "repo_policy_rule_skipped", minCount: 4 },
      { event: "repo_policy_body_cut", minCount: 1 },
      { event: "repo_policy_file_skipped", minCount: 1 },
      { event: "agent_instruction_file_skipped", minCount: 2 },
      { event: "agent_work_completed", minCount: 1 },
    ],
    dbRows: [
      { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 1 },
    ],
  },
};
