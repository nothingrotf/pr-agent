export const SHA_BASE = "1111111111111111111111111111111111111111";
export const SHA_HEAD_1 = "2222222222222222222222222222222222222222";
export const SHA_HEAD_2 = "3333333333333333333333333333333333333333";
export const SHA_HEAD_3 = "4444444444444444444444444444444444444444";
export const SHA_HEAD_4 = "5555555555555555555555555555555555555555";
export const SHA_HEAD_5 = "6666666666666666666666666666666666666666";

export function baseEnv(overrides = {}) {
  return {
    FEATURE_REVIEW: "auto",
    FEATURE_REVIEW_CADENCE: "once",
    FEATURE_DESCRIBE: "off",
    FEATURE_VERIFICATION: "off",
    FEATURE_ASK: "auto",
    FEATURE_TRIAGE: "auto",
    FEATURE_COMMIT_STATUS: "true",
    LOG_LEVEL: "debug",
    ...overrides,
  };
}

export function baseGithubFake(overrides = {}) {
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
        repositorySelection: "all",
        repositories: ["demo"],
        permissions: {
          pull_requests: "write",
          issues: "write",
          contents: "write",
          checks: "write",
          statuses: "write",
          metadata: "read",
          actions: "read",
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
        commits: [
          {
            sha: SHA_BASE,
            branch: "main",
            message: "chore: initial commit",
            author: { name: "Alice", email: "alice@example.com", date: "2026-01-10T00:00:00Z" },
            files: {
              "README.md": "# Demo\n",
              "src/index.ts": "export function add(a: number, b: number) {\n  return a + b;\n}\n",
            },
          },
          {
            sha: SHA_HEAD_1,
            parentSha: SHA_BASE,
            branch: "feature/div",
            message: "feat: add div helper",
            author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T11:55:00Z" },
            files: {
              "README.md": "# Demo\n",
              "src/index.ts":
                "export function add(a: number, b: number) {\n  return a + b;\n}\nexport function div(a: number, b: number) {\n  return a / b;\n}\n",
            },
          },
          {
            sha: SHA_HEAD_2,
            parentSha: SHA_HEAD_1,
            branch: "feature/div",
            message: "fix: guard zero divisor",
            author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T11:58:00Z" },
            files: {
              "README.md": "# Demo\n",
              "src/index.ts":
                "export function add(a: number, b: number) {\n  return a + b;\n}\nexport function div(a: number, b: number) {\n  if (b === 0) return 0;\n  return a / b;\n}\n",
            },
          },
          {
            sha: SHA_HEAD_3,
            parentSha: SHA_HEAD_2,
            branch: "feature/div",
            message: "chore: export mul helper",
            author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T11:59:00Z" },
            files: {
              "README.md": "# Demo\n",
              "src/index.ts":
                "export function add(a: number, b: number) {\n  return a + b;\n}\nexport function div(a: number, b: number) {\n  if (b === 0) return 0;\n  return a / b;\n}\nexport function mul(a: number, b: number) {\n  return a * b;\n}\n",
            },
          },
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
            base: { ref: "main", sha: SHA_BASE, repoId: 1001 },
            head: { ref: "feature/div", sha: SHA_HEAD_1, repoId: 1001 },
            labels: [],
            issueComments: [],
            reviews: [],
            reviewThreads: [],
            checkRuns: [],
            commitStatuses: [],
          },
          {
            number: 2,
            title: "feat: secondary PR",
            body: "Second PR for lifecycle isolation.",
            state: "open",
            draft: false,
            merged: false,
            user: { id: 201, login: "carol", type: "User" },
            authorAssociation: "MEMBER",
            base: { ref: "main", sha: SHA_BASE, repoId: 1001 },
            head: { ref: "feature/div", sha: SHA_HEAD_1, repoId: 1001 },
            labels: [],
            issueComments: [],
            reviews: [],
            reviewThreads: [],
            checkRuns: [],
            commitStatuses: [],
          },
        ],
      },
    ],
    rules: [],
    gitRules: [],
    ...overrides,
  };
}

export function fastReviewModelRules(extraRules = []) {
  return [
    ...extraRules,
    {
      id: "recon-submit-brief",
      match: { phase: "recon" },
      respond: {
        toolCalls: [
          {
            id: "call_recon_brief",
            name: "submit_brief",
            arguments: {
              intent: "Add math helpers to src/index.ts",
              architectureNotes: "Single module math utilities",
              riskAreas: ["Arithmetic edge cases"],
              fileMap: [{ path: "src/index.ts", role: "math helpers" }],
              specialistFocus: {
                correctness: "Check arithmetic edge cases",
                security: "None",
                quality: "None",
                tests: "Check unit test coverage",
              },
            },
          },
        ],
      },
    },
    {
      id: "specialists-no-findings",
      match: { phase: "specialist" },
      respond: {
        toolCalls: [
          {
            id: "call_spec_report",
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
      id: "synthesis-summary",
      match: { phase: "synthesis" },
      respond: {
        toolCalls: [
          {
            id: "call_synth_summary",
            name: "publish_summary",
            arguments: {
              size: "XS",
              mergeability: "Clean helper addition.",
              blastRadius: "Isolated to callers of src/index.ts.",
              followUps: [],
            },
          },
        ],
      },
    },
  ];
}

export function baseFakes(overrides = {}) {
  return {
    github: baseGithubFake(overrides.github),
    model: overrides.model ?? { rules: fastReviewModelRules() },
    posthog: overrides.posthog ?? { mode: "ok" },
  };
}

export function repoPayload(overrides = {}) {
  return {
    id: 1001,
    name: "demo",
    full_name: "acme/demo",
    owner: { id: 10, login: "acme" },
    ...overrides,
  };
}

export function pullRequestPayload({
  action = "opened",
  installationId = 42,
  prNumber = 1,
  title = "feat: add divide function",
  body = "Adds `div(a, b)` helper.",
  state = action === "closed" ? "closed" : "open",
  draft = false,
  merged = false,
  updatedAt = "2026-01-15T12:00:00Z",
  authorLogin = "bob",
  authorId = 200,
  authorAssociation = "MEMBER",
  headSha = SHA_HEAD_1,
  headRef = "feature/div",
  headRepoId = 1001,
  baseSha = SHA_BASE,
  baseRef = "main",
  baseRepoId = 1001,
  before,
  after,
  repositoryOverrides,
} = {}) {
  const payload = {
    action,
    installation: { id: installationId },
    repository: repoPayload(repositoryOverrides),
    pull_request: {
      number: prNumber,
      title,
      body,
      state,
      draft,
      merged,
      updated_at: updatedAt,
      user: { id: authorId, login: authorLogin },
      author_association: authorAssociation,
      head: {
        sha: headSha,
        ref: headRef,
        repo: headRepoId === null ? null : { id: headRepoId },
      },
      base: {
        sha: baseSha,
        ref: baseRef,
        repo: baseRepoId === null ? null : { id: baseRepoId },
      },
    },
  };
  if (before !== undefined) payload.before = before;
  if (after !== undefined) payload.after = after;
  return payload;
}

export function pullRequestReviewPayload({
  action = "submitted",
  installationId = 42,
  prNumber = 1,
  headSha = SHA_HEAD_1,
  baseSha = SHA_BASE,
  reviewId = 5001,
  state = "approved",
  reviewerId = 300,
  reviewerLogin = "alice",
  reviewerType = "User",
  authorAssociation = "MEMBER",
} = {}) {
  return {
    action,
    installation: { id: installationId },
    repository: repoPayload(),
    pull_request: {
      number: prNumber,
      title: "feat: add divide function",
      body: "Adds `div(a, b)` helper.",
      head: { sha: headSha, ref: "feature/div", repo: { id: 1001 } },
      base: { sha: baseSha, ref: "main", repo: { id: 1001 } },
    },
    review: {
      id: reviewId,
      state,
      author_association: authorAssociation,
      user: {
        id: reviewerId,
        login: reviewerLogin,
        type: reviewerType,
      },
    },
  };
}

export function issueCommentPayload({
  action = "created",
  installationId = 42,
  prNumber = 1,
  isPullRequest = true,
  commentId = 7001,
  body = "/review",
  userId = 200,
  userLogin = "bob",
  authorAssociation = "MEMBER",
} = {}) {
  return {
    action,
    installation: { id: installationId },
    repository: repoPayload(),
    issue: {
      number: prNumber,
      title: "feat: add divide function",
      body: "Adds `div(a, b)` helper.",
      pull_request: isPullRequest ? { url: `https://api.github.com/repos/acme/demo/pulls/${prNumber}` } : null,
    },
    comment: {
      id: commentId,
      body,
      author_association: authorAssociation,
      user: {
        id: userId,
        login: userLogin,
      },
    },
  };
}

export function pullRequestReviewCommentPayload({
  action = "created",
  installationId = 42,
  prNumber = 1,
  headSha = SHA_HEAD_1,
  baseSha = SHA_BASE,
  commentId = 8001,
  body = "/triage",
  userId = 200,
  userLogin = "bob",
  authorAssociation = "MEMBER",
  path = "src/index.ts",
  diffHunk = "@@ -1,3 +1,6 @@\n export function add(a: number, b: number) {",
  line = 4,
  startLine = null,
  side = "RIGHT",
  startSide = null,
  inReplyToId,
} = {}) {
  const comment = {
    id: commentId,
    body,
    path,
    diff_hunk: diffHunk,
    line,
    start_line: startLine,
    side,
    start_side: startSide,
    author_association: authorAssociation,
    user: {
      id: userId,
      login: userLogin,
    },
  };
  if (inReplyToId !== undefined) {
    comment.in_reply_to_id = inReplyToId;
  }
  return {
    action,
    installation: { id: installationId },
    repository: repoPayload(),
    pull_request: {
      number: prNumber,
      title: "feat: add divide function",
      body: "Adds `div(a, b)` helper.",
      head: { sha: headSha, ref: "feature/div", repo: { id: 1001 } },
      base: { sha: baseSha, ref: "main", repo: { id: 1001 } },
    },
    comment,
  };
}

export function checkSuitePayload({
  action = "completed",
  installationId = 42,
  suiteId = 9101,
  headSha = SHA_HEAD_1,
  status = "completed",
  conclusion = "failure",
  appId = 777,
  appSlug = "github-actions",
  prNumbers = [1],
} = {}) {
  return {
    action,
    installation: { id: installationId },
    repository: repoPayload(),
    check_suite: {
      id: suiteId,
      head_sha: headSha,
      status,
      conclusion,
      app: appId === null ? null : { id: appId, slug: appSlug },
      pull_requests: prNumbers.map((number) => ({ number })),
    },
  };
}

export function workflowRunPayload({
  action = "completed",
  installationId = 42,
  runId = 9201,
  name = "CI",
  event = "pull_request",
  headSha = SHA_HEAD_1,
  status = action === "completed" ? "completed" : "in_progress",
  conclusion = action === "completed" ? "success" : null,
  prNumbers = [1],
} = {}) {
  return {
    action,
    installation: { id: installationId },
    repository: repoPayload(),
    workflow_run: {
      id: runId,
      name,
      event,
      head_sha: headSha,
      status,
      conclusion,
      pull_requests: prNumbers.map((number) => ({ number })),
    },
  };
}

export function checkRunPayload({
  action = "completed",
  installationId = 42,
  checkRunId = 9301,
  name = "build",
  headSha = SHA_HEAD_1,
  status = action === "completed" ? "completed" : "in_progress",
  conclusion = action === "completed" ? "success" : null,
  startedAt = "2026-01-15T12:01:00Z",
  completedAt = action === "completed" ? "2026-01-15T12:02:00Z" : null,
  detailsUrl = "https://github.com/acme/demo/runs/9301",
  htmlUrl = "https://github.com/acme/demo/runs/9301",
  appId = 777,
  appSlug = "github-actions",
  outputTitle = "Build Output",
  outputSummary = "All steps completed",
  outputText = null,
  prNumbers = [1],
} = {}) {
  return {
    action,
    installation: { id: installationId },
    repository: repoPayload(),
    check_run: {
      id: checkRunId,
      name,
      head_sha: headSha,
      status,
      conclusion,
      started_at: startedAt,
      completed_at: completedAt,
      details_url: detailsUrl,
      html_url: htmlUrl,
      app: appId === null ? null : { id: appId, slug: appSlug },
      output: {
        title: outputTitle,
        summary: outputSummary,
        text: outputText,
      },
      pull_requests: prNumbers.map((number) => ({ number })),
    },
  };
}

export function statusPayload({
  installationId = 42,
  sha = SHA_HEAD_1,
  state = "success",
  context = "ci/lint",
  description = "Lint passed",
  targetUrl = "https://ci.example.com/builds/1",
  createdAt = "2026-01-15T12:01:00Z",
  updatedAt = "2026-01-15T12:02:00Z",
} = {}) {
  return {
    installation: { id: installationId },
    repository: repoPayload(),
    sha,
    state,
    context,
    description,
    target_url: targetUrl,
    created_at: createdAt,
    updated_at: updatedAt,
  };
}
