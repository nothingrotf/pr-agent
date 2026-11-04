#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "../..");
export const BASELINE_COMMIT = "70dcb4810633d1408a1903c80b2bf74c664b91f9";
export const BASELINE_WORKTREE_DIR =
  process.env.PARITY_BASELINE_WORKTREE_DIR ||
  "/tmp/pr-agent-parity-worktrees/ts-baseline-70dcb481";

export function ensureBaselineWorktree({ worktreeDir = BASELINE_WORKTREE_DIR } = {}) {
  fs.mkdirSync(path.dirname(worktreeDir), { recursive: true });

  if (!fs.existsSync(path.join(worktreeDir, ".git"))) {
    execFileSync("git", ["-C", REPO_ROOT, "worktree", "prune"], { stdio: "pipe" });
    execFileSync(
      "git",
      ["-C", REPO_ROOT, "worktree", "add", "--detach", worktreeDir, BASELINE_COMMIT],
      { stdio: "pipe" },
    );
  }

  const headSha = execFileSync("git", ["-C", worktreeDir, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();

  if (headSha !== BASELINE_COMMIT) {
    execFileSync("git", ["-C", worktreeDir, "checkout", "--detach", BASELINE_COMMIT], {
      stdio: "pipe",
    });
  }

  const verifiedSha = execFileSync("git", ["-C", worktreeDir, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  if (verifiedSha !== BASELINE_COMMIT) {
    throw new Error(
      `Baseline worktree SHA mismatch: expected ${BASELINE_COMMIT}, got ${verifiedSha}`,
    );
  }

  const wtNodeModules = path.join(worktreeDir, "node_modules");
  const repoNodeModules = path.join(REPO_ROOT, "node_modules");
  if (!fs.existsSync(wtNodeModules)) {
    if (fs.existsSync(repoNodeModules)) {
      execFileSync("cp", ["-al", repoNodeModules, wtNodeModules], { stdio: "pipe" });
    } else {
      execFileSync("npm", ["ci"], { cwd: worktreeDir, stdio: "pipe" });
    }
  }

  const distIndex = path.join(worktreeDir, "dist", "index.js");
  if (!fs.existsSync(distIndex)) {
    execFileSync("npm", ["run", "build"], { cwd: worktreeDir, stdio: "pipe" });
  }

  const status = execFileSync("git", ["-C", worktreeDir, "status", "--porcelain"], {
    encoding: "utf8",
  }).trim();
  if (status !== "") {
    throw new Error(`Baseline worktree at ${worktreeDir} is dirty:\n${status}`);
  }

  return {
    worktreeDir,
    commit: verifiedSha,
    clean: true,
    distEntry: distIndex,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = ensureBaselineWorktree();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
