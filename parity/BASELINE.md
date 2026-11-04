# Parity Baseline Pin

- **Baseline Name**: `ts-baseline-70dcb481`
- **Repository**: `prathamdby/pr-agent`
- **Commit SHA**: `70dcb4810633d1408a1903c80b2bf74c664b91f9`
- **Subject**: `Merge pull request #833 from prathamdby/pd/report-obstacle-tool-fd16`

## Worktree Construction

Every parity recording and differential comparison against the TypeScript baseline runs against an isolated Git worktree checked out at the exact commit above, never against the live working tree.

The harness (`parity/run` via `parity/impl/baseline.json`) prepares the baseline worktree at `/tmp/pr-agent-parity-worktrees/ts-baseline-70dcb481` (or `$PARITY_WORKTREE_DIR/ts-baseline-70dcb481`) using:

```bash
git -C /home/factory-user/repos/pr-agent worktree add --detach \
  /tmp/pr-agent-parity-worktrees/ts-baseline-70dcb481 \
  70dcb4810633d1408a1903c80b2bf74c664b91f9
```

Inside the detached worktree, dependencies and build artifacts are prepared once and verified against the pinned commit (`git rev-parse HEAD` must equal `70dcb4810633d1408a1903c80b2bf74c664b91f9` and `git status --porcelain` must be empty):

```bash
cd /tmp/pr-agent-parity-worktrees/ts-baseline-70dcb481
npm ci
npm run build
```

When running against a mutant (`parity/mutants/<id>.patch`), the harness creates a fresh disposable worktree from `70dcb4810633d1408a1903c80b2bf74c664b91f9`, applies the patch (`git apply`), and runs `npm run build` before executing the scenario suite.
