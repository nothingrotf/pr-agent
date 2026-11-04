import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const GIT_BIN = "/usr/bin/git";
const GIT_HTTP_BACKEND = "/usr/lib/git-core/git-http-backend";

const DEFAULT_PERMISSIONS = {
  pull_requests: "write",
  contents: "read",
  issues: "write",
  checks: "write",
  statuses: "write",
  actions: "read",
  metadata: "read",
};

export function matchPathPattern(pattern, actualPath) {
  if (!pattern) return true;
  if (pattern instanceof RegExp) return pattern.test(actualPath);
  if (pattern === actualPath) return true;
  if (pattern.startsWith("regex:")) {
    return new RegExp(pattern.slice("regex:".length)).test(actualPath);
  }
  if (
    pattern.startsWith("^") ||
    pattern.endsWith("$") ||
    pattern.includes("(") ||
    pattern.includes("[") ||
    pattern.includes("\\") ||
    pattern.includes("|")
  ) {
    try {
      if (new RegExp(pattern).test(actualPath)) return true;
    } catch {
      // Fall through to segment matching
    }
  }
  const regexStr =
    "^" +
    pattern
      .split("/")
      .map((seg) => {
        if (seg === "**") return ".*";
        if (seg === "*") return "[^/]+";
        if (seg.startsWith(":")) return "[^/]+";
        return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      })
      .join("/") +
    "$";
  try {
    if (new RegExp(regexStr).test(actualPath)) return true;
    return new RegExp(pattern).test(actualPath);
  } catch {
    return actualPath.includes(pattern);
  }
}

export class FakeGitHubServer {
  constructor({
    config = {},
    workDir,
    shaMapFile,
    advanceClock,
    waitBarrier,
  }) {
    this.workDir = workDir;
    this.reposRoot = path.join(workDir, "git-repos");
    fs.mkdirSync(this.reposRoot, { recursive: true });
    this.shaMapFile = shaMapFile;
    this.advanceClock = advanceClock || (async () => {});
    this.waitBarrier = waitBarrier || (async () => {});

    this.aliasToReal = {};
    this.realToAlias = {};
    this.exchanges = [];
    this.seq = 0;

    this.nextCommentId = 5001;
    this.nextReviewId = 7001;
    this.nextReactionId = 8001;
    this.nextCheckRunId = 9001;
    this.nextThreadSeq = 1;
    this.tokenSeq = 1;

    this.resetState(config);
  }

  resetState(config = {}) {
    this.app = {
      id: config.app?.id ?? 12345,
      slug: config.app?.slug ?? "pr-agent",
      name: config.app?.name ?? "PR Agent",
      botUserId: config.app?.botUserId ?? 99999,
      botLogin: config.app?.botLogin ?? `${config.app?.slug ?? "pr-agent"}[bot]`,
    };

    this.installations = new Map();
    const rawInstalls = config.installations || {};
    if (Array.isArray(rawInstalls)) {
      for (const inst of rawInstalls) {
        const id = Number(inst.id ?? 42);
        this.installations.set(id, this.normalizeInstallation(id, inst));
      }
    } else {
      for (const [idStr, inst] of Object.entries(rawInstalls)) {
        const id = Number(inst.id ?? idStr);
        this.installations.set(id, this.normalizeInstallation(id, inst));
      }
    }
    if (this.installations.size === 0) {
      this.installations.set(42, this.normalizeInstallation(42, {}));
    }

    const state = config.state || {};
    this.pullRequests = new Map();
    this.issueComments = new Map();
    this.reviewComments = new Map();
    this.reviews = new Map();
    this.reviewThreads = new Map();
    this.reactions = new Map();
    this.checkRuns = new Map();
    this.commitStatuses = new Map();
    this.workflowRuns = new Map();
    this.workflowJobs = new Map();
    this.jobLogs = new Map();
    this.users = new Map();
    this.repositoriesSpec = {};

    // Support config.repositories as either an array of repo objects or a map keyed by "owner/repo"
    if (Array.isArray(config.repositories)) {
      for (const repoObj of config.repositories) {
        const owner = repoObj.owner || "acme";
        const name = repoObj.name || "demo";
        const fullName = `${owner}/${name}`;
        this.repositoriesSpec[fullName] = repoObj;
        for (const pr of repoObj.pullRequests || []) {
          const prKey = `${fullName}#${pr.number || 1}`;
          this.setPullRequestState(prKey, pr);
          if (Array.isArray(pr.issueComments) && pr.issueComments.length > 0) {
            this.issueComments.set(
              prKey,
              pr.issueComments.map((c) => this.normalizeIssueComment(prKey, c)),
            );
          }
          if (Array.isArray(pr.reviewComments) && pr.reviewComments.length > 0) {
            this.reviewComments.set(
              prKey,
              pr.reviewComments.map((c) => this.normalizeReviewComment(prKey, c)),
            );
          }
          if (Array.isArray(pr.reviews) && pr.reviews.length > 0) {
            this.reviews.set(prKey, [...pr.reviews]);
          }
          if (Array.isArray(pr.reviewThreads) && pr.reviewThreads.length > 0) {
            this.reviewThreads.set(
              prKey,
              pr.reviewThreads.map((t) => this.normalizeReviewThread(prKey, t)),
            );
            // Also populate reviewComments from reviewThreads so REST pulls.listReviewComments returns them
            const existingRc = this.reviewComments.get(prKey) || [];
            for (const thread of pr.reviewThreads) {
              const nodes = thread.comments?.nodes || thread.comments || [];
              let rootId = null;
              for (const node of nodes) {
                const dbId = node.databaseId ?? node.fullDatabaseId ?? node.id ?? this.nextCommentId++;
                if (rootId === null) rootId = dbId;
                if (!existingRc.some((c) => c.id === dbId)) {
                  existingRc.push(
                    this.normalizeReviewComment(prKey, {
                      id: dbId,
                      in_reply_to_id: dbId === rootId ? null : rootId,
                      body: node.body ?? "",
                      path: thread.path ?? node.path ?? "src/app.ts",
                      line: thread.line ?? node.line ?? 1,
                      user: node.author
                        ? {
                            id: node.author.databaseId ?? (node.author.login === this.app.botLogin ? this.app.botUserId : 1001),
                            login: node.author.login,
                            type: node.author.login?.endsWith("[bot]") ? "Bot" : "User",
                          }
                        : undefined,
                      author_association: node.authorAssociation ?? "NONE",
                      created_at: node.createdAt,
                      updated_at: node.updatedAt,
                      html_url: node.url,
                    }),
                  );
                }
              }
            }
            this.reviewComments.set(prKey, existingRc);
          }
          if (Array.isArray(pr.checkRuns) && pr.checkRuns.length > 0) {
            const headSha = pr.head?.sha || pr.headSha;
            this.checkRuns.set(`${fullName}@${headSha}`, [...pr.checkRuns]);
          }
          if (Array.isArray(pr.commitStatuses) && pr.commitStatuses.length > 0) {
            const headSha = pr.head?.sha || pr.headSha;
            this.commitStatuses.set(`${fullName}@${headSha}`, [...pr.commitStatuses]);
          }
        }
      }
    } else if (config.repositories && typeof config.repositories === "object") {
      this.repositoriesSpec = { ...config.repositories };
    }

    for (const [key, pr] of Object.entries(state.pullRequests || {})) {
      this.setPullRequestState(key, pr);
    }
    for (const [key, comments] of Object.entries(state.issueComments || {})) {
      this.issueComments.set(key, comments.map((c) => this.normalizeIssueComment(key, c)));
    }
    for (const [key, comments] of Object.entries(state.reviewComments || {})) {
      this.reviewComments.set(key, comments.map((c) => this.normalizeReviewComment(key, c)));
    }
    for (const [key, revs] of Object.entries(state.reviews || {})) {
      this.reviews.set(key, [...revs]);
    }
    for (const [key, threads] of Object.entries(state.reviewThreads || {})) {
      this.reviewThreads.set(
        key,
        threads.map((t) => this.normalizeReviewThread(key, t)),
      );
    }
    for (const [key, checks] of Object.entries(state.checkRuns || {})) {
      this.checkRuns.set(key, [...checks]);
    }
    for (const [key, statuses] of Object.entries(state.commitStatuses || {})) {
      this.commitStatuses.set(key, [...statuses]);
    }
    for (const [key, runs] of Object.entries(state.workflowRuns || {})) {
      this.workflowRuns.set(key, [...runs]);
    }
    for (const [key, jobs] of Object.entries(state.workflowJobs || {})) {
      this.workflowJobs.set(String(key), [...jobs]);
    }
    for (const [key, logText] of Object.entries(state.jobLogs || {})) {
      this.jobLogs.set(String(key), logText);
    }
    for (const [key, user] of Object.entries(state.users || {})) {
      this.users.set(String(key), user);
    }

    this.rules = (config.rules || []).map((r, idx) => this.normalizeRule(r, idx + 1));
    this.gitRules = (config.gitRules || []).map((r, idx) => this.normalizeGitRule(r, idx + 1));

    this.materializeRepositories();
  }

  normalizeInstallation(id, inst = {}) {
    const rawRepos = inst.repositories || ["demo"];
    const accountLogin = inst.accountLogin || inst.account?.login || "acme";
    const repositories = rawRepos.map((r, idx) =>
      typeof r === "string"
        ? { id: 1001 + idx, name: r, full_name: r.includes("/") ? r : `${accountLogin}/${r}` }
        : r,
    );
    return {
      id: Number(id),
      app_id: inst.app_id ?? inst.appId ?? this.app.id,
      account: inst.account ?? {
        id: inst.accountId ?? 10,
        login: accountLogin,
        type: "Organization",
      },
      suspended_at: inst.suspended_at ?? inst.suspendedAt ?? null,
      repository_selection: inst.repository_selection ?? inst.repositorySelection ?? "all",
      permissions: { ...DEFAULT_PERMISSIONS, ...(inst.permissions || {}) },
      repositories,
    };
  }

  normalizeRule(rule, idNum) {
    const match = rule.match || {};
    const respond = rule.respond || {};
    return {
      ...rule,
      id: rule.id || `gh-rule-${idNum}`,
      method: match.method ?? rule.method ?? null,
      path: match.pathPattern ?? match.path ?? rule.pathPattern ?? rule.path ?? null,
      bodyContains: match.bodyContains ?? rule.bodyContains ?? null,
      graphqlOperation: match.graphqlOperation ?? rule.graphqlOperation ?? null,
      barrier: respond.holdBarrier ?? respond.barrier ?? rule.holdBarrier ?? rule.barrier ?? null,
      delayMs: respond.delayMs ?? rule.delayMs ?? 0,
      closeConnection:
        respond.action === "resetConnection" ||
        respond.action === "closeConnection" ||
        respond.action === "hang" ||
        Boolean(rule.closeConnection),
      status: respond.status ?? rule.status ?? null,
      headers: respond.headers ?? rule.headers ?? {},
      body:
        respond.rawBody !== undefined
          ? respond.rawBody
          : respond.body !== undefined
            ? respond.body
            : rule.rawBody !== undefined
              ? rule.rawBody
              : rule.body,
      _id: idNum,
      _matchedCount: 0,
      _seenCount: 0,
    };
  }

  normalizeGitRule(rule, idNum) {
    const match = rule.match || {};
    const respond = rule.respond || {};
    return {
      ...rule,
      id: rule.id || `git-rule-${idNum}`,
      owner: match.owner ?? rule.owner ?? null,
      repo: match.repo ?? rule.repo ?? null,
      phase: match.phase ?? rule.phase ?? null,
      barrier: respond.holdBarrier ?? respond.barrier ?? rule.holdBarrier ?? rule.barrier ?? null,
      delayMs: respond.delayMs ?? rule.delayMs ?? 0,
      closeConnection:
        respond.action === "resetConnection" ||
        respond.action === "closeConnection" ||
        Boolean(rule.closeConnection),
      status: respond.status ?? rule.status ?? null,
      body:
        respond.rawBody !== undefined
          ? respond.rawBody
          : respond.body !== undefined
            ? respond.body
            : rule.rawBody !== undefined
              ? rule.rawBody
              : rule.body,
      _id: idNum,
      _matchedCount: 0,
    };
  }

  normalizeReviewThread(prKey, t) {
    const rawNodes = Array.isArray(t.comments?.nodes)
      ? t.comments.nodes
      : Array.isArray(t.comments)
        ? t.comments
        : [];
    const nodes = rawNodes.map((n) => {
      const dbId = n.fullDatabaseId ?? n.databaseId ?? n.id ?? this.nextCommentId++;
      if (typeof dbId === "number" && dbId >= this.nextCommentId) {
        this.nextCommentId = dbId + 1;
      }
      return {
        id: n.nodeId ?? `PRRC_kwDO_${dbId}`,
        databaseId: dbId,
        fullDatabaseId: dbId,
        author: n.author ?? { login: this.app.botLogin },
        authorAssociation: n.authorAssociation ?? "NONE",
        body: n.body ?? "",
        createdAt: n.createdAt ?? "2026-01-15T12:00:00Z",
        updatedAt: n.updatedAt ?? "2026-01-15T12:00:00Z",
        url:
          n.url ??
          `https://github.com/${prKey.split("#")[0]}/pull/${prKey.split("#")[1]}#discussion_r${dbId}`,
      };
    });
    return {
      id: t.id ?? `PRRT_kwDO_${this.nextThreadSeq++}`,
      isResolved: Boolean(t.isResolved),
      isOutdated: Boolean(t.isOutdated),
      path: t.path ?? "src/app.ts",
      line: t.line ?? 1,
      startLine: t.startLine ?? null,
      originalLine: t.originalLine ?? t.line ?? 1,
      originalStartLine: t.originalStartLine ?? null,
      diffSide: t.diffSide ?? "RIGHT",
      comments: {
        totalCount: nodes.length,
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes,
      },
    };
  }

  setPullRequestState(key, pr) {
    const [ownerRepo, prNumStr] = key.split("#");
    const [owner, repo] = (ownerRepo || "acme/demo").split("/");
    const number = Number(prNumStr || pr.number || 1);
    const baseSha = pr.base?.sha || pr.baseSha || "1111111111111111111111111111111111111111";
    const headSha = pr.head?.sha || pr.headSha || "2222222222222222222222222222222222222222";
    const files = pr.files || [];
    const additions =
      pr.additions ??
      files.reduce((acc, f) => acc + (f.additions ?? 1), 0);
    const deletions =
      pr.deletions ??
      files.reduce((acc, f) => acc + (f.deletions ?? 0), 0);
    const changedFiles = pr.changed_files ?? files.length;

    const headOwner = pr.head?.repo?.owner?.login || owner;
    const headRepoName = pr.head?.repo?.name || repo;
    const baseOwner = pr.base?.repo?.owner?.login || owner;
    const baseRepoName = pr.base?.repo?.name || repo;

    this.pullRequests.set(`${owner}/${repo}#${number}`, {
      id: pr.id ?? 5000 + number,
      number,
      title: pr.title ?? `PR #${number}`,
      body: pr.body ?? "PR description",
      state: pr.state ?? "open",
      draft: Boolean(pr.draft),
      merged: Boolean(pr.merged),
      merged_at: pr.merged_at ?? null,
      updated_at: pr.updated_at ?? pr.updatedAt ?? "2026-01-15T12:00:00Z",
      created_at: pr.created_at ?? pr.createdAt ?? "2026-01-15T11:55:00Z",
      additions,
      deletions,
      changed_files: changedFiles,
      author_association: pr.author_association ?? pr.authorAssociation ?? "MEMBER",
      user: pr.user ?? { id: 101, login: pr.authorLogin ?? "alice", type: "User" },
      head: {
        sha: headSha,
        ref: pr.head?.ref ?? pr.headRef ?? "feature/div",
        repo: pr.head?.repo ?? {
          id: 1001,
          name: headRepoName,
          full_name: `${headOwner}/${headRepoName}`,
          private: false,
          fork: Boolean(pr.head?.repo?.fork),
          owner: { id: 10, login: headOwner, type: "Organization" },
        },
      },
      base: {
        sha: baseSha,
        ref: pr.base?.ref ?? pr.baseRef ?? "main",
        repo: pr.base?.repo ?? {
          id: 1001,
          name: baseRepoName,
          full_name: `${baseOwner}/${baseRepoName}`,
          private: false,
          fork: false,
          default_branch: "main",
          owner: { id: 10, login: baseOwner, type: "Organization" },
        },
      },
      labels: (pr.labels || []).map((l) => (typeof l === "string" ? { name: l } : l)),
      files,
      commits: pr.commits || [
        {
          sha: headSha,
          commit: { message: pr.title ?? `feat: PR #${number}` },
        },
      ],
      installationId: pr.installationId ?? 42,
    });
  }

  normalizeIssueComment(prKey, c) {
    const id = c.id ?? this.nextCommentId++;
    if (id >= this.nextCommentId) this.nextCommentId = id + 1;
    return {
      id,
      body: c.body ?? "",
      user: c.user ?? {
        id: c.userId ?? 101,
        login: c.authorLogin ?? "alice",
        type: c.authorType ?? "User",
      },
      author_association: c.author_association ?? c.authorAssociation ?? "MEMBER",
      created_at: c.created_at ?? c.createdAt ?? "2026-01-15T12:00:00Z",
      updated_at: c.updated_at ?? c.updatedAt ?? "2026-01-15T12:00:00Z",
      html_url:
        c.html_url ??
        `https://github.com/${prKey.split("#")[0]}/issues/${prKey.split("#")[1]}#issuecomment-${id}`,
    };
  }

  normalizeReviewComment(prKey, c) {
    const id = c.id ?? this.nextCommentId++;
    if (id >= this.nextCommentId) this.nextCommentId = id + 1;
    return {
      id,
      in_reply_to_id: c.in_reply_to_id ?? c.inReplyToId ?? null,
      pull_request_review_id: c.pull_request_review_id ?? c.pullRequestReviewId ?? 7000,
      user: c.user ?? {
        id: c.userId ?? this.app.botUserId,
        login: c.authorLogin ?? this.app.botLogin,
        type: c.authorType ?? "Bot",
      },
      author_association: c.author_association ?? c.authorAssociation ?? "NONE",
      created_at: c.created_at ?? c.createdAt ?? "2026-01-15T12:00:00Z",
      updated_at: c.updated_at ?? c.updatedAt ?? "2026-01-15T12:00:00Z",
      body: c.body ?? "",
      path: c.path ?? "src/app.ts",
      line: c.line ?? 1,
      original_line: c.original_line ?? c.originalLine ?? c.line ?? 1,
      html_url:
        c.html_url ??
        `https://github.com/${prKey.split("#")[0]}/pull/${prKey.split("#")[1]}#discussion_r${id}`,
    };
  }

  program(patch = {}) {
    return this.updateState(patch);
  }

  updateState(patch = {}) {
    let needsRematerialize = false;

    if (patch.updatePullRequest) {
      const u = patch.updatePullRequest;
      const owner = u.owner || "acme";
      const repo = u.repo || "demo";
      const prNum = u.prNumber || u.number || 1;
      const prKey = `${owner}/${repo}#${prNum}`;
      const existing = this.pullRequests.get(prKey);
      if (existing) {
        if (u.headSha) existing.head.sha = u.headSha;
        if (u.baseSha) existing.base.sha = u.baseSha;
        if (u.state) existing.state = u.state;
        if (u.merged !== undefined) existing.merged = Boolean(u.merged);
        if (u.draft !== undefined) existing.draft = Boolean(u.draft);
        if (u.title !== undefined) existing.title = u.title;
        if (u.body !== undefined) existing.body = u.body;
        if (u.updatedAt !== undefined) existing.updated_at = u.updatedAt;

        // Update refs/pull/<num>/head in the bare git repo and recompute files
        const bareDir = path.join(this.reposRoot, owner, `${repo}.git`);
        const headRealSha = this.aliasToReal[existing.head.sha];
        const baseRealSha = this.aliasToReal[existing.base.sha];
        if (fs.existsSync(bareDir) && headRealSha) {
          execFileSync(
            GIT_BIN,
            ["--git-dir", bareDir, "update-ref", `refs/pull/${prNum}/head`, headRealSha],
          );
          if (baseRealSha) {
            existing.files = this.computePullRequestFilesFromGit(
              bareDir,
              baseRealSha,
              headRealSha,
              process.env,
            );
            existing.changed_files = existing.files.length;
            existing.additions = existing.files.reduce((a, f) => a + f.additions, 0);
            existing.deletions = existing.files.reduce((a, f) => a + f.deletions, 0);
          }
        }
      } else {
        this.setPullRequestState(prKey, u);
        needsRematerialize = true;
      }
    }

    for (const [key, pr] of Object.entries(patch.pullRequests || {})) {
      const existing = this.pullRequests.get(key) || {};
      this.setPullRequestState(key, { ...existing, ...pr });
      needsRematerialize = true;
    }
    for (const [key, comments] of Object.entries(patch.issueComments || {})) {
      this.issueComments.set(key, comments.map((c) => this.normalizeIssueComment(key, c)));
    }
    for (const [key, comments] of Object.entries(patch.reviewComments || {})) {
      this.reviewComments.set(key, comments.map((c) => this.normalizeReviewComment(key, c)));
    }
    for (const [key, threads] of Object.entries(patch.reviewThreads || {})) {
      this.reviewThreads.set(
        key,
        threads.map((t) => this.normalizeReviewThread(key, t)),
      );
    }
    for (const [key, checks] of Object.entries(patch.checkRuns || {})) {
      this.checkRuns.set(key, [...checks]);
    }
    for (const [key, statuses] of Object.entries(patch.commitStatuses || {})) {
      this.commitStatuses.set(key, [...statuses]);
    }
    if (patch.clearRules) {
      this.rules = [];
    }
    if (Array.isArray(patch.setRules)) {
      this.rules = patch.setRules.map((r, idx) => this.normalizeRule(r, idx + 1));
    }
    const rulesToAdd = patch.addRules || patch.rules;
    if (Array.isArray(rulesToAdd)) {
      for (let i = rulesToAdd.length - 1; i >= 0; i -= 1) {
        this.addRule(rulesToAdd[i]);
      }
    }
    if (Array.isArray(patch.addGitRules)) {
      for (let i = patch.addGitRules.length - 1; i >= 0; i -= 1) {
        this.gitRules.unshift(this.normalizeGitRule(patch.addGitRules[i], this.gitRules.length + 1));
      }
    }
    if (patch.repositories) {
      Object.assign(this.repositoriesSpec, patch.repositories);
      needsRematerialize = true;
    }
    if (needsRematerialize) {
      this.materializeRepositories();
    }
  }

  addRule(rule) {
    this.rules.unshift(this.normalizeRule(rule, this.rules.length + 1));
  }

  materializeRepositories() {
    const allRepoNames = new Set(Object.keys(this.repositoriesSpec));
    for (const key of this.pullRequests.keys()) {
      const [ownerRepo] = key.split("#");
      if (ownerRepo) allRepoNames.add(ownerRepo);
    }

    for (const repoFullName of allRepoNames) {
      this.buildBareRepo(repoFullName);
    }

    if (this.shaMapFile) {
      fs.writeFileSync(this.shaMapFile, JSON.stringify(this.aliasToReal, null, 2));
    }
  }

  buildBareRepo(repoFullName) {
    const [owner, repo] = repoFullName.split("/");
    const bareDir = path.join(this.reposRoot, owner, `${repo}.git`);
    const workTree = path.join(this.workDir, "git-staging", owner, repo);
    fs.rmSync(bareDir, { recursive: true, force: true });
    fs.rmSync(workTree, { recursive: true, force: true });
    fs.mkdirSync(bareDir, { recursive: true });
    fs.mkdirSync(workTree, { recursive: true });

    const gitEnv = {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Parity Harness",
      GIT_AUTHOR_EMAIL: "parity@example.com",
      GIT_AUTHOR_DATE: "@1768478400 +0000",
      GIT_COMMITTER_NAME: "Parity Harness",
      GIT_COMMITTER_EMAIL: "parity@example.com",
      GIT_COMMITTER_DATE: "@1768478400 +0000",
    };

    execFileSync(GIT_BIN, ["init", "--bare", "--initial-branch=main", bareDir], { env: gitEnv });
    execFileSync(GIT_BIN, ["--git-dir", bareDir, "config", "http.receivepack", "true"], {
      env: gitEnv,
    });
    execFileSync(GIT_BIN, ["--git-dir", bareDir, "config", "uploadpack.allowFilter", "true"], {
      env: gitEnv,
    });
    execFileSync(
      GIT_BIN,
      ["--git-dir", bareDir, "config", "uploadpack.allowAnySHA1InWant", "true"],
      { env: gitEnv },
    );
    execFileSync(
      GIT_BIN,
      ["--git-dir", bareDir, "config", "uploadpack.allowReachableSHA1InWant", "true"],
      { env: gitEnv },
    );

    execFileSync(GIT_BIN, ["init", "--initial-branch=main", workTree], { env: gitEnv });

    const spec = this.repositoriesSpec[repoFullName] || {};
    const prEntries = [...this.pullRequests.entries()]
      .filter(([k]) => k.startsWith(`${repoFullName}#`))
      .map(([, v]) => v);

    let commits = spec.commits ? [...spec.commits] : [];
    if (commits.length === 0) {
      const baseFiles = {
        "README.md": `# ${repoFullName}\n`,
        ...(spec.baseFiles || {}),
      };
      for (const pr of prEntries) {
        for (const f of pr.files || []) {
          if (f.status !== "added" && !baseFiles[f.filename]) {
            baseFiles[f.filename] =
              f.baseContent ?? this.inferBaseContentFromPatch(f.patch, f.filename);
          }
        }
      }
      const baseShaAlias =
        prEntries[0]?.base?.sha || "1111111111111111111111111111111111111111";
      commits.push({
        id: "base",
        sha: baseShaAlias,
        message: "chore: initial base commit",
        files: baseFiles,
        branch: "main",
      });

      for (const pr of prEntries) {
        const headFiles = { ...baseFiles, ...(spec.headFiles || {}) };
        for (const f of pr.files || []) {
          if (f.status === "removed" || f.status === "deleted") {
            delete headFiles[f.filename];
          } else {
            headFiles[f.filename] =
              f.headContent ??
              f.content ??
              this.inferHeadContentFromPatch(
                baseFiles[f.filename] || "",
                f.patch,
                f.filename,
              );
          }
        }
        commits.push({
          id: `pr-${pr.number}`,
          parent: "base",
          sha: pr.head.sha,
          message: pr.title || `feat: PR #${pr.number}`,
          files: headFiles,
          branch: pr.head.ref || `pr-${pr.number}`,
          pullRequestRef: `refs/pull/${pr.number}/head`,
        });
      }
    }

    const commitRealShaById = new Map();
    for (let i = 0; i < commits.length; i += 1) {
      const c = commits[i];
      const parentKey = c.parent || c.parentSha;
      if (parentKey && (commitRealShaById.has(parentKey) || this.aliasToReal[parentKey])) {
        const parentRealSha =
          commitRealShaById.get(parentKey) || this.aliasToReal[parentKey];
        execFileSync(GIT_BIN, ["-C", workTree, "checkout", "--detach", parentRealSha], {
          env: gitEnv,
          stdio: "ignore",
        });
      }
      if (c.cleanTree) {
        for (const entry of fs.readdirSync(workTree)) {
          if (entry === ".git") continue;
          fs.rmSync(path.join(workTree, entry), { recursive: true, force: true });
        }
      }
      for (const [relPath, content] of Object.entries(c.files || {})) {
        const full = path.join(workTree, relPath);
        if (content === null) {
          fs.rmSync(full, { force: true });
        } else {
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, String(content), "utf8");
        }
      }
      execFileSync(GIT_BIN, ["-C", workTree, "add", "-A"], { env: gitEnv });
      const commitDate = c.author?.date || c.timestamp || `@${1768478400 + i * 60} +0000`;
      const authorName = c.author?.name || c.authorName || gitEnv.GIT_AUTHOR_NAME;
      const authorEmail = c.author?.email || c.authorEmail || gitEnv.GIT_AUTHOR_EMAIL;
      const stepEnv = {
        ...gitEnv,
        GIT_AUTHOR_NAME: authorName,
        GIT_AUTHOR_EMAIL: authorEmail,
        GIT_AUTHOR_DATE: commitDate,
        GIT_COMMITTER_NAME: authorName,
        GIT_COMMITTER_EMAIL: authorEmail,
        GIT_COMMITTER_DATE: commitDate,
      };
      execFileSync(
        GIT_BIN,
        ["-C", workTree, "commit", "--allow-empty", "-m", c.message || `commit ${i + 1}`],
        { env: stepEnv, stdio: "ignore" },
      );
      const realSha = execFileSync(GIT_BIN, ["-C", workTree, "rev-parse", "HEAD"], {
        env: stepEnv,
      })
        .toString("utf8")
        .trim();

      if (c.id) commitRealShaById.set(c.id, realSha);
      if (c.sha) {
        commitRealShaById.set(c.sha, realSha);
        if (c.sha !== realSha) {
          this.aliasToReal[c.sha] = realSha;
          this.realToAlias[realSha] = c.sha;
        }
      }

      if (c.branch) {
        execFileSync(
          GIT_BIN,
          ["-C", workTree, "push", "-f", bareDir, `${realSha}:refs/heads/${c.branch}`],
          { env: stepEnv, stdio: "ignore" },
        );
      }
      if (c.pullRequestRef) {
        execFileSync(
          GIT_BIN,
          ["-C", workTree, "push", "-f", bareDir, `${realSha}:${c.pullRequestRef}`],
          { env: stepEnv, stdio: "ignore" },
        );
      }
    }

    for (const pr of prEntries) {
      const prRef = `refs/pull/${pr.number}/head`;
      const headRealSha =
        this.aliasToReal[pr.head.sha] ||
        commitRealShaById.get(pr.head.sha) ||
        commitRealShaById.get(`pr-${pr.number}`) ||
        commitRealShaById.get("head") ||
        [...commitRealShaById.values()].pop();
      const baseRealSha =
        this.aliasToReal[pr.base.sha] ||
        commitRealShaById.get(pr.base.sha) ||
        commitRealShaById.get("base") ||
        [...commitRealShaById.values()][0];

      if (headRealSha) {
        if (pr.head.sha && pr.head.sha !== headRealSha) {
          this.aliasToReal[pr.head.sha] = headRealSha;
          this.realToAlias[headRealSha] = pr.head.sha;
        }
        execFileSync(
          GIT_BIN,
          ["--git-dir", bareDir, "update-ref", prRef, headRealSha],
          { env: gitEnv },
        );
      }
      if (baseRealSha && pr.base.sha && pr.base.sha !== baseRealSha) {
        this.aliasToReal[pr.base.sha] = baseRealSha;
        this.realToAlias[baseRealSha] = pr.base.sha;
      }

      if ((!pr.files || pr.files.length === 0) && baseRealSha && headRealSha) {
        pr.files = this.computePullRequestFilesFromGit(bareDir, baseRealSha, headRealSha, gitEnv);
        pr.changed_files = pr.files.length;
        pr.additions = pr.files.reduce((a, f) => a + f.additions, 0);
        pr.deletions = pr.files.reduce((a, f) => a + f.deletions, 0);
      }
    }
  }

  inferBaseContentFromPatch(patch, filename) {
    if (!patch) return `// ${filename}\nexport const value = 1;\n`;
    const lines = [];
    for (const line of patch.split("\n")) {
      if (line.startsWith("@@") || line.startsWith("---") || line.startsWith("+++")) continue;
      if (line.startsWith("-")) lines.push(line.slice(1));
      else if (line.startsWith(" ")) lines.push(line.slice(1));
    }
    return lines.length > 0 ? `${lines.join("\n")}\n` : "";
  }

  inferHeadContentFromPatch(baseContent, patch, filename) {
    if (!patch) return `${baseContent}// updated ${filename}\nexport const updated = 2;\n`;
    const lines = [];
    for (const line of patch.split("\n")) {
      if (line.startsWith("@@") || line.startsWith("---") || line.startsWith("+++")) continue;
      if (line.startsWith("+")) lines.push(line.slice(1));
      else if (line.startsWith(" ")) lines.push(line.slice(1));
    }
    return lines.length > 0 ? `${lines.join("\n")}\n` : `// ${filename}\n`;
  }

  computePullRequestFilesFromGit(bareDir, baseSha, headSha, gitEnv) {
    try {
      const nameStatus = execFileSync(
        GIT_BIN,
        ["--git-dir", bareDir, "diff", "--name-status", baseSha, headSha],
        { env: gitEnv },
      )
        .toString("utf8")
        .trim();
      if (!nameStatus) return [];
      const files = [];
      for (const row of nameStatus.split("\n")) {
        const parts = row.split("\t");
        const code = parts[0] || "M";
        const filename = parts[parts.length - 1];
        const diffOut = execFileSync(
          GIT_BIN,
          ["--git-dir", bareDir, "diff", "-U3", baseSha, headSha, "--", filename],
          { env: gitEnv },
        ).toString("utf8");
        const hunkIdx = diffOut.indexOf("@@");
        const patch = hunkIdx >= 0 ? diffOut.slice(hunkIdx).trimEnd() : "";
        let additions = 0;
        let deletions = 0;
        for (const l of patch.split("\n")) {
          if (l.startsWith("+") && !l.startsWith("+++")) additions += 1;
          if (l.startsWith("-") && !l.startsWith("---")) deletions += 1;
        }
        files.push({
          filename,
          status:
            code.startsWith("A")
              ? "added"
              : code.startsWith("D")
                ? "removed"
                : code.startsWith("R")
                  ? "renamed"
                  : "modified",
          additions,
          deletions,
          changes: additions + deletions,
          patch,
        });
      }
      return files;
    } catch {
      return [];
    }
  }

  findMatchingRule(method, pathname, fullPathWithQuery, bodyText) {
    for (const rule of this.rules) {
      if (rule.method && rule.method.toUpperCase() !== method.toUpperCase()) continue;
      if (
        rule.path &&
        !matchPathPattern(rule.path, pathname) &&
        !matchPathPattern(rule.path, fullPathWithQuery)
      ) {
        continue;
      }
      if (rule.bodyContains && !bodyText.includes(rule.bodyContains)) continue;
      if (rule.graphqlOperation && !bodyText.includes(rule.graphqlOperation)) continue;

      rule._seenCount += 1;
      if (rule.afterCall && rule._seenCount <= rule.afterCall) continue;
      if (rule.times != null && rule._matchedCount >= rule.times) continue;

      rule._matchedCount += 1;
      return rule;
    }
    return null;
  }

  findMatchingGitRule(owner, repo, gitSubpath, service) {
    const phase =
      gitSubpath === "info/refs"
        ? "info-refs"
        : gitSubpath === "git-upload-pack" || service === "git-upload-pack"
          ? "upload-pack"
          : gitSubpath === "git-receive-pack" || service === "git-receive-pack"
            ? "receive-pack"
            : gitSubpath;

    for (const rule of this.gitRules) {
      if (rule.owner && rule.owner !== owner) continue;
      if (rule.repo && rule.repo !== repo) continue;
      if (rule.phase && rule.phase !== phase && rule.phase !== gitSubpath && rule.phase !== service) {
        continue;
      }
      if (rule.times != null && rule._matchedCount >= rule.times) continue;
      rule._matchedCount += 1;
      return rule;
    }
    return null;
  }

  async handleRequest(req, res, bodyBuf) {
    const urlObj = new URL(req.url, "http://api.github.com");
    const pathname = urlObj.pathname;
    const fullPathWithQuery = `${pathname}${urlObj.search}`;
    const method = req.method || "GET";
    const role = req.headers["x-parity-role"] || "worker";

    const gitMatch = pathname.match(
      /^\/([^/]+)\/([^/]+?)(?:\.git)?\/(info\/refs|git-upload-pack|git-receive-pack)$/,
    );
    if (gitMatch) {
      return this.handleGitSmartHttp(req, res, bodyBuf, gitMatch, urlObj, role);
    }

    const bodyText = bodyBuf.toString("utf8");
    let parsedBody = null;
    if (bodyText.length > 0) {
      try {
        parsedBody = JSON.parse(bodyText);
      } catch {
        parsedBody = bodyText;
      }
    }

    const rule = this.findMatchingRule(method, pathname, fullPathWithQuery, bodyText);
    if (rule) {
      if (rule.barrier) {
        await this.waitBarrier(rule.barrier, { service: "github", method, path: pathname });
      }
      if (rule.delayMs && rule.delayMs > 0) {
        await this.advanceClock(rule.delayMs);
      }
      if (rule.closeConnection) {
        this.recordRestExchange({
          role,
          method,
          path: fullPathWithQuery,
          requestBody: parsedBody,
          status: 0,
          responseBody: { _connectionClosed: true },
        });
        req.socket.destroy();
        return;
      }
      if (rule.status != null || rule.body !== undefined) {
        const status = rule.status ?? 200;
        const respBody = rule.body ?? {};
        const respHeaders = {
          "content-type":
            typeof respBody === "string"
              ? "text/plain; charset=utf-8"
              : "application/json; charset=utf-8",
          ...(rule.headers || {}),
        };
        this.recordRestExchange({
          role,
          method,
          path: fullPathWithQuery,
          requestBody: parsedBody,
          status,
          responseHeaders: rule.headers || {},
          responseBody: respBody,
        });
        res.writeHead(status, respHeaders);
        res.end(typeof respBody === "string" ? respBody : JSON.stringify(respBody));
        return;
      }
    }

    const { status, headers, body } = this.routeDefault(method, pathname, urlObj, parsedBody);
    this.recordRestExchange({
      role,
      method,
      path: fullPathWithQuery,
      requestBody: parsedBody,
      status,
      responseHeaders: headers || {},
      responseBody: body,
    });

    const contentType =
      typeof body === "string"
        ? "text/plain; charset=utf-8"
        : "application/json; charset=utf-8";
    res.writeHead(status, { "content-type": contentType, ...(headers || {}) });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  }

  routeDefault(method, pathname, urlObj, body) {
    if (method === "GET" && pathname === "/app") {
      return {
        status: 200,
        body: {
          id: this.app.id,
          slug: this.app.slug,
          name: this.app.name,
        },
      };
    }

    let m = pathname.match(/^\/users\/([^/]+)$/);
    if (method === "GET" && m) {
      const username = decodeURIComponent(m[1]);
      if (username === `${this.app.slug}[bot]` || username === this.app.botLogin) {
        return {
          status: 200,
          body: {
            id: this.app.botUserId,
            login: this.app.botLogin,
            type: "Bot",
          },
        };
      }
      const user = this.users.get(username) || {
        id: 101,
        login: username,
        name: username,
        email: `${username}@example.com`,
        type: "User",
      };
      return { status: 200, body: user };
    }

    m = pathname.match(/^\/user\/(\d+)$/);
    if (method === "GET" && m) {
      const accountId = Number(m[1]);
      const user = this.users.get(String(accountId)) || {
        id: accountId,
        login: accountId === 101 ? "alice" : `user-${accountId}`,
        name: accountId === 101 ? "Alice" : `User ${accountId}`,
        email: `${accountId === 101 ? "alice" : `user-${accountId}`}@example.com`,
        type: "User",
      };
      return { status: 200, body: user };
    }

    m = pathname.match(/^\/app\/installations\/(\d+)$/);
    if (method === "GET" && m) {
      const instId = Number(m[1]);
      const inst = this.installations.get(instId) || [...this.installations.values()][0];
      return {
        status: 200,
        body: {
          id: inst.id,
          app_id: inst.app_id,
          account: inst.account,
          suspended_at: inst.suspended_at,
          repository_selection: inst.repository_selection,
          permissions: inst.permissions,
        },
      };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/installation$/);
    if (method === "GET" && m) {
      const inst = [...this.installations.values()][0];
      return {
        status: 200,
        body: {
          id: inst.id,
          app_id: inst.app_id,
          account: inst.account,
          suspended_at: inst.suspended_at,
          repository_selection: inst.repository_selection,
          permissions: inst.permissions,
        },
      };
    }

    m = pathname.match(/^\/app\/installations\/(\d+)\/access_tokens$/);
    if (method === "POST" && m) {
      const instId = Number(m[1]);
      const inst = this.installations.get(instId) || [...this.installations.values()][0];
      const requestedRepos = Array.isArray(body?.repositories) ? body.repositories : null;
      const token = `ghs_parity_token_${instId}_${this.tokenSeq++}`;
      return {
        status: 201,
        body: {
          token,
          expires_at: "2026-01-15T13:00:00Z",
          permissions: inst.permissions,
          repository_selection: requestedRepos ? "selected" : inst.repository_selection,
          repositories: requestedRepos
            ? requestedRepos.map((name, idx) => ({ id: 1001 + idx, name }))
            : inst.repositories,
        },
      };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)$/);
    if (method === "GET" && m) {
      const fullName = `${m[1]}/${m[2]}`;
      const spec = this.repositoriesSpec[fullName] || {};
      return {
        status: 200,
        body: {
          id: spec.id ?? 1001,
          name: m[2],
          full_name: fullName,
          private: Boolean(spec.private),
          default_branch: spec.defaultBranch ?? "main",
          size: spec.sizeKb ?? 64,
          owner: { id: 10, login: m[1], type: "Organization" },
        },
      };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)$/);
    if (m) {
      const prKey = `${m[1]}/${m[2]}#${m[3]}`;
      const pr = this.pullRequests.get(prKey);
      if (!pr) {
        return { status: 404, body: { message: "Not Found" } };
      }
      if (method === "GET") {
        return { status: 200, body: pr };
      }
      if (method === "PATCH") {
        if (typeof body?.title === "string") pr.title = body.title;
        if (typeof body?.body === "string") pr.body = body.body;
        return { status: 200, body: pr };
      }
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/files$/);
    if (method === "GET" && m) {
      const prKey = `${m[1]}/${m[2]}#${m[3]}`;
      const pr = this.pullRequests.get(prKey);
      const files = pr?.files || [];
      const page = Number(urlObj.searchParams.get("page") || "1");
      const perPage = Number(urlObj.searchParams.get("per_page") || "100");
      const start = (page - 1) * perPage;
      return { status: 200, body: files.slice(start, start + perPage) };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/commits$/);
    if (method === "GET" && m) {
      const prKey = `${m[1]}/${m[2]}#${m[3]}`;
      const pr = this.pullRequests.get(prKey);
      return { status: 200, body: pr?.commits || [] };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/compare\/(.+)$/);
    if (method === "GET" && m) {
      const [owner, repo] = [m[1], m[2]];
      const repoFull = `${owner}/${repo}`;
      const range = m[3];
      const parts = range.split("...");
      const baseAlias = parts[0];
      const headAlias = parts[1] || parts[0];
      const bareDir = path.join(this.reposRoot, owner, `${repo}.git`);
      const baseReal = this.aliasToReal[baseAlias];
      const headReal = this.aliasToReal[headAlias];
      if (fs.existsSync(bareDir) && baseReal && headReal) {
        const diffFiles = this.computePullRequestFilesFromGit(
          bareDir,
          baseReal,
          headReal,
          process.env,
        );
        return { status: 200, body: { files: diffFiles } };
      }
      const pr = [...this.pullRequests.entries()].find(([k]) => k.startsWith(`${repoFull}#`))?.[1];
      const files = (pr?.files || []).map((f) => ({
        filename: f.filename,
        status: f.status || "modified",
      }));
      return { status: 200, body: { files } };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/commits\/([^/]+)\/pulls$/);
    if (method === "GET" && m) {
      const repoFull = `${m[1]}/${m[2]}`;
      const sha = m[3];
      const matching = [...this.pullRequests.values()]
        .filter((p) => p.head?.sha === sha || p.head?.repo?.full_name === repoFull)
        .map((p) => ({ number: p.number }));
      return { status: 200, body: matching };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)\/reactions$/);
    if (m) {
      const key = `issue:${m[1]}/${m[2]}#${m[3]}`;
      return this.handleReactions(method, key, body);
    }
    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)\/reactions\/(\d+)$/);
    if (method === "DELETE" && m) {
      const key = `issue:${m[1]}/${m[2]}#${m[3]}`;
      return this.deleteReactionById(key, Number(m[4]));
    }
    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/comments\/(\d+)\/reactions$/);
    if (m) {
      const key = `issueComment:${m[1]}/${m[2]}#${m[3]}`;
      return this.handleReactions(method, key, body);
    }
    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/comments\/(\d+)\/reactions\/(\d+)$/);
    if (method === "DELETE" && m) {
      const key = `issueComment:${m[1]}/${m[2]}#${m[3]}`;
      return this.deleteReactionById(key, Number(m[4]));
    }
    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/comments\/(\d+)\/reactions$/);
    if (m) {
      const key = `reviewComment:${m[1]}/${m[2]}#${m[3]}`;
      return this.handleReactions(method, key, body);
    }
    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/comments\/(\d+)\/reactions\/(\d+)$/);
    if (method === "DELETE" && m) {
      const key = `reviewComment:${m[1]}/${m[2]}#${m[3]}`;
      return this.deleteReactionById(key, Number(m[4]));
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)\/comments$/);
    if (m) {
      const prKey = `${m[1]}/${m[2]}#${m[3]}`;
      const list = this.issueComments.get(prKey) || [];
      if (method === "GET") {
        return { status: 200, body: list };
      }
      if (method === "POST") {
        const created = this.normalizeIssueComment(prKey, {
          body: body?.body ?? "",
          user: { id: this.app.botUserId, login: this.app.botLogin, type: "Bot" },
        });
        list.push(created);
        this.issueComments.set(prKey, list);
        return { status: 201, body: created };
      }
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/comments\/(\d+)$/);
    if (m) {
      const commentId = Number(m[3]);
      for (const list of this.issueComments.values()) {
        const found = list.find((c) => c.id === commentId);
        if (found) {
          if (method === "GET") return { status: 200, body: found };
          if (method === "PATCH") {
            found.body = body?.body ?? found.body;
            return { status: 200, body: found };
          }
        }
      }
      return { status: 404, body: { message: "Not Found" } };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)\/labels$/);
    if (m) {
      const prKey = `${m[1]}/${m[2]}#${m[3]}`;
      const pr = this.pullRequests.get(prKey);
      if (method === "GET") {
        return { status: 200, body: pr?.labels || [] };
      }
      if (method === "PUT") {
        const names = Array.isArray(body?.labels) ? body.labels : Array.isArray(body) ? body : [];
        const labels = names.map((l) => (typeof l === "string" ? { name: l } : l));
        if (pr) pr.labels = labels;
        return { status: 200, body: labels };
      }
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/reviews$/);
    if (m) {
      const prKey = `${m[1]}/${m[2]}#${m[3]}`;
      const list = this.reviews.get(prKey) || [];
      if (method === "GET") {
        return { status: 200, body: list };
      }
      if (method === "POST") {
        const id = this.nextReviewId++;
        const review = {
          id,
          user: { id: this.app.botUserId, login: this.app.botLogin, type: "Bot" },
          body: body?.body ?? "",
          state: body?.event ?? "COMMENT",
          commit_id: body?.commit_id ?? null,
          html_url: `https://github.com/${m[1]}/${m[2]}/pull/${m[3]}#pullrequestreview-${id}`,
        };
        list.push(review);
        this.reviews.set(prKey, list);

        if (Array.isArray(body?.comments) && body.comments.length > 0) {
          const rcList = this.reviewComments.get(prKey) || [];
          const rtList = this.reviewThreads.get(prKey) || [];
          for (const inline of body.comments) {
            const rc = this.normalizeReviewComment(prKey, {
              pull_request_review_id: id,
              body: inline.body ?? "",
              path: inline.path ?? "src/app.ts",
              line: inline.line ?? 1,
            });
            rcList.push(rc);
            rtList.push({
              id: `PRRT_kwDO_${this.nextThreadSeq++}`,
              isResolved: false,
              isOutdated: false,
              path: rc.path,
              line: rc.line,
              startLine: null,
              originalLine: rc.original_line,
              originalStartLine: null,
              diffSide: inline.side ?? "RIGHT",
              comments: {
                totalCount: 1,
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  {
                    id: `PRRC_kwDO_${rc.id}`,
                    databaseId: rc.id,
                    fullDatabaseId: rc.id,
                    author: { login: this.app.botLogin },
                    authorAssociation: "NONE",
                    body: rc.body,
                    createdAt: rc.created_at,
                    updatedAt: rc.updated_at,
                    url: rc.html_url,
                  },
                ],
              },
            });
          }
          this.reviewComments.set(prKey, rcList);
          this.reviewThreads.set(prKey, rtList);
        }

        return { status: 200, body: review };
      }
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/comments$/);
    if (m) {
      const prKey = `${m[1]}/${m[2]}#${m[3]}`;
      const list = this.reviewComments.get(prKey) || [];
      if (method === "GET") {
        return { status: 200, body: list };
      }
      if (method === "POST") {
        const created = this.normalizeReviewComment(prKey, {
          in_reply_to_id: body?.in_reply_to ?? null,
          body: body?.body ?? "",
        });
        list.push(created);
        this.reviewComments.set(prKey, list);
        return { status: 201, body: created };
      }
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/comments\/(\d+)\/replies$/);
    if (method === "POST" && m) {
      const prKey = `${m[1]}/${m[2]}#${m[3]}`;
      const parentId = Number(m[4]);
      const list = this.reviewComments.get(prKey) || [];
      const created = this.normalizeReviewComment(prKey, {
        in_reply_to_id: parentId,
        body: body?.body ?? "",
      });
      list.push(created);
      this.reviewComments.set(prKey, list);
      return { status: 201, body: created };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/comments\/(\d+)$/);
    if (method === "PATCH" && m) {
      const commentId = Number(m[3]);
      for (const list of this.reviewComments.values()) {
        const found = list.find((c) => c.id === commentId);
        if (found) {
          found.body = body?.body ?? found.body;
          return { status: 200, body: found };
        }
      }
      return { status: 404, body: { message: "Not Found" } };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/commits\/([^/]+)\/check-runs$/);
    if (method === "GET" && m) {
      const repoFull = `${m[1]}/${m[2]}`;
      const ref = m[3];
      const all = this.checkRuns.get(`${repoFull}@${ref}`) || [];
      const checkName = urlObj.searchParams.get("check_name");
      const filtered = checkName ? all.filter((c) => c.name === checkName) : all;
      return {
        status: 200,
        body: { total_count: filtered.length, check_runs: filtered },
      };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/check-runs$/);
    if (method === "POST" && m) {
      const repoFull = `${m[1]}/${m[2]}`;
      const headSha = body?.head_sha;
      const id = this.nextCheckRunId++;
      const run = {
        id,
        name: body?.name ?? "PR Agent Review",
        head_sha: headSha,
        external_id: body?.external_id ?? null,
        status: body?.status ?? "in_progress",
        conclusion: body?.conclusion ?? null,
        started_at: body?.started_at ?? "2026-01-15T12:00:00Z",
        completed_at: body?.completed_at ?? null,
        html_url: `https://github.com/${repoFull}/runs/${id}`,
        output: body?.output ?? { title: "PR Agent Review", summary: "" },
        app: { id: this.app.id },
      };
      const key = `${repoFull}@${headSha}`;
      const list = this.checkRuns.get(key) || [];
      list.push(run);
      this.checkRuns.set(key, list);
      return { status: 201, body: run };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/check-runs\/(\d+)$/);
    if (method === "PATCH" && m) {
      const checkRunId = Number(m[3]);
      for (const list of this.checkRuns.values()) {
        const found = list.find((c) => c.id === checkRunId);
        if (found) {
          if (body?.status) found.status = body.status;
          if (body?.conclusion) found.conclusion = body.conclusion;
          if (body?.completed_at) found.completed_at = body.completed_at;
          if (body?.output) found.output = { ...found.output, ...body.output };
          if (body?.details_url) found.details_url = body.details_url;
          return { status: 200, body: found };
        }
      }
      return {
        status: 200,
        body: {
          id: checkRunId,
          status: body?.status ?? "completed",
          conclusion: body?.conclusion ?? "success",
        },
      };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/commits\/([^/]+)\/status$/);
    if (method === "GET" && m) {
      const key = `${m[1]}/${m[2]}@${m[3]}`;
      const statuses = this.commitStatuses.get(key) || [];
      return {
        status: 200,
        body: {
          state: statuses[0]?.state ?? "success",
          statuses,
        },
      };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/statuses\/([^/]+)$/);
    if (method === "POST" && m) {
      const key = `${m[1]}/${m[2]}@${m[3]}`;
      const list = this.commitStatuses.get(key) || [];
      const created = {
        id: list.length + 1,
        context: body?.context ?? "pr-agent/review",
        state: body?.state ?? "success",
        description: body?.description ?? "",
        target_url: body?.target_url ?? null,
        created_at: "2026-01-15T12:00:00Z",
        updated_at: "2026-01-15T12:00:00Z",
      };
      list.unshift(created);
      this.commitStatuses.set(key, list);
      return { status: 201, body: created };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/actions\/runs$/);
    if (method === "GET" && m) {
      const headSha = urlObj.searchParams.get("head_sha") || "";
      const key = `${m[1]}/${m[2]}@${headSha}`;
      const runs = this.workflowRuns.get(key) || [];
      return {
        status: 200,
        body: { total_count: runs.length, workflow_runs: runs },
      };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/actions\/runs\/(\d+)\/jobs$/);
    if (method === "GET" && m) {
      const jobs = this.workflowJobs.get(m[3]) || [];
      return {
        status: 200,
        body: { total_count: jobs.length, jobs },
      };
    }

    m = pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/actions\/jobs\/(\d+)\/logs$/);
    if (method === "GET" && m) {
      const logText = this.jobLogs.get(m[3]);
      if (logText == null) return { status: 404, body: { message: "Not Found" } };
      return { status: 200, body: String(logText) };
    }

    if (method === "POST" && pathname === "/graphql") {
      return this.handleGraphQL(body);
    }

    return { status: 404, body: { message: `Unhandled fake GitHub route: ${method} ${pathname}` } };
  }

  handleReactions(method, key, body) {
    const list = this.reactions.get(key) || [];
    if (method === "GET") {
      return { status: 200, body: list };
    }
    if (method === "POST") {
      const created = {
        id: this.nextReactionId++,
        content: body?.content ?? "eyes",
        user: { id: this.app.botUserId, login: this.app.botLogin },
      };
      list.push(created);
      this.reactions.set(key, list);
      return { status: 201, body: created };
    }
    return { status: 405, body: { message: "Method Not Allowed" } };
  }

  deleteReactionById(key, reactionId) {
    const list = this.reactions.get(key) || [];
    this.reactions.set(
      key,
      list.filter((r) => r.id !== reactionId),
    );
    return { status: 204, body: "" };
  }

  handleGraphQL(body) {
    const query = String(body?.query || "");
    const variables = body?.variables || {};

    if (query.includes("resolveReviewThread")) {
      const threadId = variables.threadId;
      for (const threads of this.reviewThreads.values()) {
        const found = threads.find((t) => t.id === threadId);
        if (found) found.isResolved = true;
      }
      return {
        status: 200,
        body: {
          data: {
            resolveReviewThread: {
              thread: { id: threadId, isResolved: true },
            },
          },
        },
      };
    }

    if (query.includes("reviewThreads")) {
      const prKey = `${variables.owner}/${variables.repo}#${variables.pr || variables.number || 1}`;
      const nodes = this.reviewThreads.get(prKey) || [];
      return {
        status: 200,
        body: {
          data: {
            repository: {
              pullRequest: {
                reviewThreads: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes,
                },
              },
            },
          },
        },
      };
    }

    if (query.includes("PullRequestReviewThread")) {
      const threadId = variables.threadId;
      for (const threads of this.reviewThreads.values()) {
        const found = threads.find((t) => t.id === threadId);
        if (found) {
          return { status: 200, body: { data: { node: found } } };
        }
      }
      return { status: 200, body: { data: { node: null } } };
    }

    return { status: 200, body: { data: {} } };
  }

  async handleGitSmartHttp(req, res, bodyBuf, gitMatch, urlObj, role) {
    const [, owner, repo, gitSubpath] = gitMatch;
    const service = urlObj.searchParams.get("service") || gitSubpath;
    const fullPathWithQuery = `${urlObj.pathname}${urlObj.search}`;

    const gitRule =
      this.findMatchingGitRule(owner, repo, gitSubpath, service) ||
      this.findMatchingRule(req.method || "GET", urlObj.pathname, fullPathWithQuery, "");

    if (gitRule) {
      if (gitRule.barrier) {
        await this.waitBarrier(gitRule.barrier, { service: "git", path: urlObj.pathname });
      }
      if (gitRule.delayMs && gitRule.delayMs > 0) {
        await this.advanceClock(gitRule.delayMs);
      }
      if (gitRule.closeConnection) {
        this.exchanges.push({
          seq: ++this.seq,
          kind: "git_smart_http",
          role,
          method: req.method,
          repo: `${owner}/${repo}`,
          subpath: gitSubpath,
          query: urlObj.search,
          status: 0,
          error: "connection_reset",
        });
        req.socket.destroy();
        return;
      }
      if (gitRule.status && gitRule.status >= 400) {
        this.exchanges.push({
          seq: ++this.seq,
          kind: "git_smart_http",
          role,
          method: req.method,
          repo: `${owner}/${repo}`,
          subpath: gitSubpath,
          query: urlObj.search,
          status: gitRule.status,
          error: gitRule.body || "Git HTTP error",
        });
        res.writeHead(gitRule.status, { "content-type": "text/plain" });
        res.end(
          typeof gitRule.body === "string"
            ? gitRule.body
            : JSON.stringify(gitRule.body || "error"),
        );
        return;
      }
    }

    const bareDir = path.join(this.reposRoot, owner, `${repo}.git`);
    if (!fs.existsSync(bareDir)) {
      this.buildBareRepo(`${owner}/${repo}`);
    }

    const reqText = bodyBuf.toString("utf8");
    const wants = [];
    for (const line of reqText.split("\n")) {
      const wantMatch = line.match(/want ([0-9a-f]{40})/);
      if (wantMatch) {
        const sha = wantMatch[1];
        wants.push(this.realToAlias[sha] || sha);
      }
    }

    const cgiEnv = {
      ...process.env,
      GIT_PROJECT_ROOT: this.reposRoot,
      GIT_HTTP_EXPORT_ALL: "1",
      PATH_INFO: `/${owner}/${repo}.git/${gitSubpath}`,
      QUERY_STRING: urlObj.search.replace(/^\?/, ""),
      REQUEST_METHOD: req.method || "GET",
      CONTENT_TYPE: req.headers["content-type"] || "",
      CONTENT_LENGTH: String(bodyBuf.length),
      GIT_PROTOCOL: req.headers["git-protocol"] || "",
      REMOTE_USER: "x-access-token",
      REMOTE_ADDR: "127.0.0.1",
    };

    const child = spawn(GIT_HTTP_BACKEND, [], {
      env: cgiEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const outChunks = [];
    child.stdout.on("data", (c) => outChunks.push(c));
    child.stdin.end(bodyBuf);

    await new Promise((resolve) => {
      child.on("close", () => {
        const rawOut = Buffer.concat(outChunks);
        const headerEnd = rawOut.indexOf("\r\n\r\n");
        const splitIdx = headerEnd >= 0 ? headerEnd : rawOut.indexOf("\n\n");
        const sepLen = headerEnd >= 0 ? 4 : 2;
        const headerText = splitIdx >= 0 ? rawOut.subarray(0, splitIdx).toString("utf8") : "";
        const payload = splitIdx >= 0 ? rawOut.subarray(splitIdx + sepLen) : rawOut;

        let status = 200;
        const respHeaders = {};
        for (const line of headerText.split(/\r?\n/)) {
          const idx = line.indexOf(":");
          if (idx <= 0) continue;
          const k = line.slice(0, idx).trim().toLowerCase();
          const v = line.slice(idx + 1).trim();
          if (k === "status") {
            status = Number.parseInt(v, 10) || 200;
          } else {
            respHeaders[k] = v;
          }
        }

        this.exchanges.push({
          seq: ++this.seq,
          kind: "git_smart_http",
          role,
          method: req.method,
          repo: `${owner}/${repo}`,
          subpath: gitSubpath,
          service,
          wants,
          status,
        });

        res.writeHead(status, respHeaders);
        res.end(payload);
        resolve();
      });
    });
  }

  recordRestExchange({
    role,
    method,
    path: reqPath,
    requestBody,
    status,
    responseHeaders,
    responseBody,
  }) {
    this.exchanges.push({
      seq: ++this.seq,
      kind: "github_rest",
      role,
      method,
      path: reqPath,
      requestBody: requestBody ?? null,
      status,
      responseHeaders: responseHeaders || {},
      responseBody: responseBody ?? null,
    });
  }

  getRecordedExchanges() {
    return this.exchanges;
  }
}
