export const SHA1 = "1111111111111111111111111111111111111111";
export const SHA2 = "2222222222222222222222222222222222222222";
export const SHA3 = "3333333333333333333333333333333333333333";
export const SHA4 = "4444444444444444444444444444444444444444";

export function joinParts(...parts) {
  return parts.join("");
}

export function fakePemBlock(label, body = "") {
  const dashes = "-".repeat(5);
  const head = `${dashes}BEGIN ${label}${dashes}`;
  if (!body) return head;
  const tail = `${dashes}END ${label}${dashes}`;
  return `${head}\n${body}\n${tail}`;
}

export function baseEnv(overrides = {}) {
  return {
    FEATURE_REVIEW: "auto",
    FEATURE_REVIEW_CADENCE: "every_push",
    FEATURE_DESCRIBE: "off",
    FEATURE_VERIFICATION: "off",
    FEATURE_ASK: "auto",
    FEATURE_TRIAGE: "auto",
    FEATURE_COMMIT_STATUS: "true",
    LOG_LEVEL: "debug",
    ...overrides,
  };
}

export function baseGithubFake({
  permissions = {},
  repositorySelection = "all",
  repositories = ["demo"],
  extraCommits = [],
  extraFilesMain = {},
  extraFilesHead = {},
  prOverrides = {},
  rules = [],
  gitRules = [],
  sizeKb = 64,
} = {}) {
  return {
    app: {
      id: 12345,
      slug: "pr-agent-test",
      botUserId: 99999,
      botLogin: "pr-agent-test[bot]",
    },
    installations: [
      {
        id: 42,
        accountLogin: "acme",
        accountId: 10,
        repositorySelection,
        repositories,
        permissions: {
          pull_requests: "write",
          issues: "write",
          contents: "write",
          checks: "write",
          statuses: "write",
          metadata: "read",
          actions: "read",
          ...permissions,
        },
      },
    ],
    repositories: [
      {
        id: 1001,
        owner: "acme",
        name: "demo",
        defaultBranch: "main",
        private: false,
        sizeKb,
        commits: [
          {
            sha: SHA1,
            branch: "main",
            message: "chore: initial commit",
            author: { name: "Alice", email: "alice@example.com", date: "2026-01-10T00:00:00Z" },
            files: {
              "README.md": "# Demo\n",
              "AGENTS.md": "# Repo rules\nAlways validate inputs.\n",
              ".pr-agent/security.mdc": "---\nalwaysApply: true\n---\nFlag division by zero.\n",
              "src/index.ts":
                "export function add(a: number, b: number) {\n  return a + b;\n}\n",
              ...extraFilesMain,
            },
          },
          {
            sha: SHA2,
            parentSha: SHA1,
            branch: "feature/div",
            message: "feat: add divide function",
            author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T11:59:00Z" },
            files: {
              "README.md": "# Demo\n",
              "AGENTS.md": "# Repo rules\nAlways validate inputs.\n",
              ".pr-agent/security.mdc": "---\nalwaysApply: true\n---\nFlag division by zero.\n",
              "src/index.ts":
                "export function add(a: number, b: number) {\n  return a + b;\n}\nexport function div(a: number, b: number) {\n  return a / b;\n}\n",
              ...extraFilesHead,
            },
          },
          ...extraCommits,
        ],
        pullRequests: [
          {
            number: 1,
            title: "feat: add divide function",
            body: "Adds `div(a, b)` helper.",
            state: "open",
            draft: false,
            merged: false,
            user: { id: 200, login: "bob", type: "User" },
            authorAssociation: "MEMBER",
            base: { ref: "main", sha: SHA1, repoId: 1001 },
            head: { ref: "feature/div", sha: SHA2, repoId: 1001 },
            labels: [],
            issueComments: [],
            reviews: [],
            reviewThreads: [],
            checkRuns: [],
            commitStatuses: [],
            ...prOverrides,
          },
        ],
      },
    ],
    rules,
    gitRules,
  };
}

export function baseReviewModelRules({
  reconHoldBarrier,
  specialistHoldBarrier,
  synthesisHoldBarrier,
} = {}) {
  return [
    {
      id: "recon-default",
      match: { phase: "recon" },
      ...(reconHoldBarrier ? { holdBarrier: reconHoldBarrier } : {}),
      sequence: [
        {
          toolCalls: [
            {
              id: "call_recon_1",
              name: "execute",
              arguments: {
                code: "const files = await tools.listChangedFiles(); const f = await tools.readWorkspaceFile({ path: 'src/index.ts', startLine: 1, endLine: 10 }); return { files, f };",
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
                intent: "Add division helper to src/index.ts",
                architectureNotes: "Single module math helpers",
                riskAreas: ["Division by zero in div(a, b)"],
                fileMap: [{ path: "src/index.ts", role: "math helpers" }],
                specialistFocus: {
                  correctness: "Check div(a, b) for zero divisor",
                  security: "None",
                  quality: "None",
                  tests: "Check unit tests for div",
                },
              },
            },
          ],
        },
      ],
    },
    {
      id: "specialist-default",
      match: { phase: "specialist" },
      ...(specialistHoldBarrier ? { holdBarrier: specialistHoldBarrier } : {}),
      respond: {
        toolCalls: [
          {
            id: "call_spec_1",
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
      id: "synthesis-default",
      match: { phase: "synthesis" },
      ...(synthesisHoldBarrier ? { holdBarrier: synthesisHoldBarrier } : {}),
      respond: {
        toolCalls: [
          {
            id: "call_synth_1",
            name: "publish_summary",
            arguments: {
              size: "XS",
              mergeability: "Easy revert and isolated helper addition",
              blastRadius: "Isolated to callers of div",
              followUps: [],
              findings: [],
            },
          },
        ],
      },
    },
  ];
}

export function pullRequestPayload({
  action = "opened",
  prNumber = 1,
  headSha = SHA2,
  baseSha = SHA1,
  headRef = "feature/div",
  baseRef = "main",
  beforeSha,
  updatedAt = "2026-01-15T12:00:00Z",
  state = "open",
  draft = false,
  merged = false,
  authorAssociation = "MEMBER",
  fork = false,
  headRepoNull = false,
  owner = "acme",
  repo = "demo",
  installationId = 42,
  repoId = 1001,
  title = "feat: add divide function",
  body = "Adds `div(a, b)` helper.",
  sizeKb = 64,
} = {}) {
  return {
    action,
    ...(beforeSha !== undefined ? { before: beforeSha, after: headSha } : {}),
    installation: { id: installationId },
    repository: {
      id: repoId,
      name: repo,
      full_name: `${owner}/${repo}`,
      size: sizeKb,
      owner: { login: owner, id: 10 },
    },
    pull_request: {
      number: prNumber,
      title,
      body,
      state,
      draft,
      merged,
      updated_at: updatedAt,
      user: { id: 200, login: "bob", type: "User" },
      ...(authorAssociation !== undefined ? { author_association: authorAssociation } : {}),
      head: {
        sha: headSha,
        ref: headRef,
        repo: headRepoNull
          ? null
          : {
              id: fork ? 9999 : repoId,
              name: repo,
              full_name: fork ? `forker/${repo}` : `${owner}/${repo}`,
              fork,
              owner: { login: fork ? "forker" : owner, id: fork ? 999 : 10 },
            },
      },
      base: {
        sha: baseSha,
        ref: baseRef,
        repo: {
          id: repoId,
          name: repo,
          full_name: `${owner}/${repo}`,
          fork: false,
          owner: { login: owner, id: 10 },
        },
      },
    },
  };
}

export function issueCommentPayload({
  action = "created",
  prNumber = 1,
  commentId = 5001,
  body = "/review",
  authorAssociation = "MEMBER",
  userId = 200,
  userLogin = "bob",
  userType = "User",
  isPr = true,
  issueState = "open",
  owner = "acme",
  repo = "demo",
  installationId = 42,
  repoId = 1001,
} = {}) {
  return {
    action,
    installation: { id: installationId },
    repository: {
      id: repoId,
      name: repo,
      full_name: `${owner}/${repo}`,
      owner: { login: owner, id: 10 },
    },
    issue: {
      number: prNumber,
      title: "feat: add divide function",
      body: "Adds `div(a, b)` helper.",
      state: issueState,
      ...(isPr === null
        ? { pull_request: null }
        : isPr
          ? { pull_request: { url: `https://api.github.com/repos/${owner}/${repo}/pulls/${prNumber}` } }
          : {}),
    },
    comment: {
      id: commentId,
      body,
      author_association: authorAssociation,
      user: {
        id: userId,
        login: userLogin,
        type: userType,
      },
    },
  };
}

export function reviewCommentPayload({
  action = "created",
  prNumber = 1,
  commentId = 6001,
  inReplyToId,
  body = "/ask is this safe?",
  path = "src/index.ts",
  line = 5,
  startLine,
  headSha = SHA2,
  authorAssociation = "MEMBER",
  userId = 200,
  userLogin = "bob",
  userType = "User",
  owner = "acme",
  repo = "demo",
  installationId = 42,
  repoId = 1001,
} = {}) {
  return {
    action,
    installation: { id: installationId },
    repository: {
      id: repoId,
      name: repo,
      full_name: `${owner}/${repo}`,
      owner: { login: owner, id: 10 },
    },
    pull_request: {
      number: prNumber,
      title: "feat: add divide function",
      body: "Adds `div(a, b)` helper.",
      state: "open",
      head: { sha: headSha, ref: "feature/div" },
      base: { sha: SHA1, ref: "main" },
    },
    comment: {
      id: commentId,
      body,
      path,
      diff_hunk: "@@ -1,3 +1,6 @@\n export function add(a: number, b: number) {\n   return a + b;\n }\n+export function div(a: number, b: number) {\n+  return a / b;\n+}",
      line,
      side: "RIGHT",
      ...(startLine !== undefined ? { start_line: startLine, start_side: "RIGHT" } : {}),
      ...(inReplyToId !== undefined ? { in_reply_to_id: inReplyToId } : {}),
      author_association: authorAssociation,
      user: {
        id: userId,
        login: userLogin,
        type: userType,
      },
    },
  };
}
