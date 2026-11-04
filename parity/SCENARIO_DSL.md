# Parity Scenario DSL (`parity/SCENARIO_DSL.md`)

Status: Draft v1 (frozen for scenario authoring; backward-compatible extensions allowed via Core).

## 1. Overview & File Layout

A scenario is a self-contained, black-box script that drives a running `pr-agent` instance (`ROLE=web` and/or `ROLE=worker`) through external interfaces only, programs the surrounding fakes (GitHub REST + git smart-HTTP, LLM model providers, PostHog), controls the deterministic clock and barriers, snapshots Postgres state, and asserts trace reachability.

- **Location**: `parity/scenarios/<area>/<name>.mjs` (or `.json`), where `<area>` is one of:
  - `intake` (`parity/scenarios/intake/**`)
  - `worker` (`parity/scenarios/worker/**`)
  - `hostile` (`parity/scenarios/hostile/**`)
  - `_smoke` (`parity/scenarios/_smoke/**` — owned by `core`)
- **Shared fixtures**: `parity/scenarios/<area>/fixtures/**` (files under `fixtures/` are not treated as standalone scenarios by the runner).
- **Module format**: An ES module exporting the scenario object as `export default { ... }` (or a `.json` file with the same schema). Using `.mjs` allows scenario authors to compose shared fixture builders and construct byte buffers while keeping the exported scenario a pure, declarative object.
- **No `src/` imports**: Scenario files must never import from `src/`.

---

## 2. Top-Level Scenario Schema

```js
export default {
  // Unique scenario identifier (must match "<area>/<filename-without-ext>")
  id: "intake/webhook-signature-variants",
  title: "Webhook signature verification across valid, unsigned, and mis-signed deliveries",
  area: "intake", // "intake" | "worker" | "hostile" | "_smoke"
  description: "Verifies HMAC-SHA256 intake gate, deduplication, and response codes.",
  tags: ["webhook", "signature", "dedupe"],

  // Deterministic clock & RNG configuration
  clock: {
    initialIso: "2026-01-15T12:00:00.000Z", // Default if omitted
  },
  seed: "intake/webhook-signature-variants", // Defaults to scenario.id

  // Which roles the runner boots automatically before step 1.
  // Default: ["web", "worker"]. Use ["web"] for pure intake tests if desired,
  // or [] when testing startup failure via a `startupProbe` step.
  roles: ["web", "worker"],

  // Environment variable overrides merged onto the harness base env.
  // Set a key to `null` to delete it from the environment (e.g. testing missing required vars).
  env: {
    FEATURE_REVIEW: "auto",
    FEATURE_DESCRIBE: "off",
    FEATURE_VERIFICATION: "off",
    FEATURE_ASK: "auto",
    FEATURE_TRIAGE: "auto",
    LOG_LEVEL: "debug",
  },

  // Initial state and scripted rules for external fakes
  fakes: {
    github: { /* see Section 4.1 */ },
    model: { /* see Section 4.2 */ },
    posthog: { /* see Section 4.3 */ },
  },

  // Ordered sequence of steps executed against the running instance(s)
  steps: [
    /* see Section 3 */
  ],

  // Mandatory reachability & completeness assertions evaluated after all steps finish
  reach: {
    /* see Section 5 */
  },
};
```

---

## 3. Step Types (`steps[]`)

Every scenario executes a sequence of steps against **one continuous instance** (unless a step explicitly restarts or stops a role). Every step is recorded with its step index and label.

### 3.1 `webhook` — Deliver an HTTP request to `/webhooks` (or custom web path)

Supports signed, unsigned, mis-signed, and arbitrary raw-byte payloads.

```js
{
  type: "webhook",
  label: "deliver pull_request opened",
  // Delivery metadata
  event: "pull_request", // Sets X-GitHub-Event; set to null to omit header
  delivery: "11111111-2222-4333-8444-555555555555", // Sets X-GitHub-Delivery; null to omit
  // Payload: provide EITHER `payload` (JSON-serialized with UTF-8) OR `rawBody`
  payload: {
    action: "opened",
    installation: { id: 42 },
    repository: { id: 1001, name: "demo", full_name: "acme/demo", owner: { login: "acme", id: 10 } },
    pull_request: { /* ... */ },
  },
  // For hostile/malformed/oversized/binary inputs:
  // rawBody: "not valid json {{{",
  // rawBodyHex: "fffe0000...",
  // rawBodyBytesRepeat: { byte: 0x61, length: 26_000_000 }, // e.g. >25MB 413 test

  // Signature mode:
  // - "valid" (default): computes sha256=<hmac(WEBHOOK_SECRET, rawBody)>
  // - "unsigned": omits X-Hub-Signature-256
  // - "mis-signed": computes sha256=<hmac("wrong-secret", rawBody)>
  // - { raw: "sha256=deadbeef" }: sends exact header string
  // - { secret: "custom-secret" }: computes HMAC with custom secret
  signature: "valid",

  // Optional overrides for HTTP method, path, or extra/corrupted headers
  method: "POST", // default "POST"
  path: "/webhooks", // default "/webhooks"
  headers: {
    "content-type": "application/json",
  },

  // Optional immediate assertion on HTTP response status
  expectStatus: 202,
}
```

### 3.2 `probe` — Health, readiness, or arbitrary HTTP probe against `web` or `worker`

```js
{
  type: "probe",
  label: "check web and worker readiness",
  target: "web", // "web" | "worker"
  method: "GET", // default "GET"
  path: "/ready", // "/health" | "/ready" | any path (e.g. "/unknown" -> 404)
  headers: {},
  expectStatus: 200, // optional assertion
}
```

### 3.3 `startupProbe` — Spawn implementation with custom env and capture exit code & diagnostics

Used to test invalid configuration, missing required env vars, invalid enums, out-of-range numbers, failed `models.json` resolution, or migration lock failures. Does not affect the main running instance if run standalone.

```js
{
  type: "startupProbe",
  label: "reject legacy boolean REVIEW_TESTS_EVIDENCE=1",
  role: "web", // "web" | "worker"
  env: {
    REVIEW_TESTS_EVIDENCE: "1",
  },
  timeoutMs: 10000,
  expectExitCode: 1, // optional assertion (non-zero on invalid startup config)
}
```
The recorder captures `{ exitCode, signal, stdout, stderr, structuredLogs }` into the scenario recording.

### 3.4 `instanceLifecycle` — Start, stop, restart, or signal `web` or `worker`

Used to test graceful shutdown (`SIGTERM`/`SIGINT`), crash recovery (`SIGKILL`), lost-running work sweep, and lease steal after TTL expiry.

```js
{
  type: "instanceLifecycle",
  label: "graceful stop worker during drain",
  role: "worker", // "web" | "worker"
  action: "stop", // "start" | "stop" | "restart" | "kill" | "signal"
  signal: "SIGTERM", // used when action is "stop" or "signal" ("SIGTERM" | "SIGINT" | "SIGKILL")
  envOverrides: {}, // optional env overrides when action is "start" or "restart"
}
```

### 3.5 `programFakes` — Mutate fake state or inject fault rules mid-scenario

Allows multi-step scenarios on one instance to simulate new commits pushed to GitHub, PR closed/merged mid-run, rate limits (403/429 with `Retry-After`), 5xx errors, network timeouts, malformed JSON replies, connection resets, or absent dependencies (connection refused).

```js
{
  type: "programFakes",
  label: "push new commit to PR and make model return rate limit once",
  github: {
    // Mutate repository / PR state in place
    updatePullRequest: {
      owner: "acme",
      repo: "demo",
      prNumber: 1,
      headSha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      state: "open", // "open" | "closed"
      merged: false,
      updatedAt: "2026-01-15T12:05:00Z",
    },
    // Add or update commits/files in the git smart-HTTP repository
    commits: [
      {
        owner: "acme",
        repo: "demo",
        sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        parentSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        branch: "feature/test",
        message: "fix: second commit",
        files: {
          "src/app.ts": "export const x = 2;\n",
        },
      },
    ],
    // Prepend or replace HTTP fault/response rules on api.github.com
    addRules: [
      {
        id: "rate-limit-create-comment-once",
        match: {
          method: "POST",
          pathPattern: "^/repos/acme/demo/issues/1/comments$",
        },
        times: 1, // Apply once, then fall through to stateful fake
        respond: {
          status: 403,
          headers: {
            "x-ratelimit-remaining": "0",
            "retry-after": "1",
          },
          body: { message: "You have exceeded a secondary rate limit." },
        },
      },
    ],
    // Or simulate git smart-HTTP failures:
    addGitRules: [
      {
        id: "git-fetch-timeout-once",
        match: { owner: "acme", repo: "demo", phase: "upload-pack" },
        times: 1,
        respond: { action: "resetConnection" }, // "timeout" | "resetConnection" | "refuseConnection" | "status"
      },
    ],
  },
  model: {
    // Prepend or append scripted model rules (see Section 4.2)
    addRules: [
      /* ... */
    ],
  },
  posthog: {
    // Fault injection for PostHog sink
    mode: "ok", // "ok" | "status_500" | "timeout" | "refuseConnection" | "malformed"
  },
}
```

### 3.6 `advanceClock` — Advance the deterministic clock

Advances the harness-controlled clock across `web`, `worker`, fakes, and Postgres `now()` queries, firing any timers whose deadlines have passed.

```js
{
  type: "advanceClock",
  label: "advance past PR actor lease TTL",
  byMs: 905_000, // or `toIso: "2026-01-15T12:15:05.000Z"`
}
```

### 3.7 `waitForQuiescence` — Wait until queues and active executions drain

Polls Postgres (`pgboss.job`, `agent_work_items`) and the harness execution tracker until all queued/active jobs and in-flight HTTP/model calls settle. If `timeoutMs` expires first, the runner records a `QUIESCENCE_TIMEOUT` hang failure and fails the scenario.

```js
{
  type: "waitForQuiescence",
  label: "wait for review and ack queues to drain",
  timeoutMs: 15000, // default 15000; hang is recorded as a failure
  // Optional fine-grained predicates (defaults to all queues & active dispatches idle):
  queues: ["agent-work-ack", "agent-work-review", "agent-work-ci-projection"],
  // Optional: step the injected clock in small increments while waiting if backoff timers are pending
  tickClockMs: 500,
}
```

### 3.8 `barrier` — Deterministic synchronization for mid-flight cancellation & concurrency

To deterministically test cancellation (`/cancel`, PR close, supersede `synchronize`, lease loss, `SIGTERM`) at an exact waiting point without flaky `sleep` calls:
1. A fake rule (in `fakes.model.rules` or `fakes.github.rules`) specifies `holdBarrier: "recon_in_flight"`. When the worker makes that request, the fake records the arrival, signals `"recon_in_flight:reached"`, and holds the HTTP response until `"recon_in_flight:release"` is triggered.
2. In `steps[]`, the scenario waits for the barrier to be reached, performs the concurrent action (e.g. sends a `/cancel` webhook or closes the PR), and then releases the barrier.

```js
{
  type: "barrier",
  label: "wait until specialist request is in flight",
  action: "waitReached", // "waitReached" | "release"
  name: "specialist_correctness_call",
  timeoutMs: 10000,
}
```

### 3.9 `concurrent` — Run multiple steps in parallel (barrier-ordered or outcome-set)

Executes multiple sub-steps concurrently. Do **not** use timing offsets (`delayMs`) to order branches; use named barriers (`waitForBarrier`, `signalBarrier`, or fake `holdBarrier` rules) to deterministically order concurrent branches.

When a race has a genuinely nondeterministic winner (for example, two identical uninhibited requests racing for the same row lock), set `orderMode: "outcome_set"` so the recorder and differ compare the canonicalized multiset of branch outcomes (for example `{ statuses: [200, 202] }`) rather than the arrival interleaving. Every scenario using `outcome_set` must be documented in `parity/reports/aa.md`.

```js
{
  type: "concurrent",
  label: "concurrent /review and /review force deliveries",
  // "strict" (default, barrier-ordered) | "outcome_set" (compares canonicalized outcome multiset)
  orderMode: "strict",
  branches: [
    {
      id: "branch-a",
      step: { type: "webhook", label: "first /review", /* ... */ },
      signalBarrierOnStart: "branch-a-dispatched",
    },
    {
      id: "branch-b",
      waitForBarrier: "branch-a-dispatched",
      step: { type: "webhook", label: "second /review force", /* ... */ },
    },
  ],
}
```

### 3.10 `dbSnapshot` — Record a named snapshot of Postgres tables

Snapshots all application tables and canonicalized `pgboss.job` states at that point in the step sequence. (An automatic final snapshot `"final"` is always recorded after the last step.)

```js
{
  type: "dbSnapshot",
  label: "after-intake-before-worker",
  tables: "all", // default "all", or array of table names
}
```

### 3.11 `execSql` — Seed or mutate persisted state directly (for hostile/recovery scenarios)

Allows hostile and recovery scenarios to test every edge of persisted state (expired rows, `outcome_unknown` intents, legacy lens strings `review-security`, `projection_repair_pending = true`, corrupted JSON payloads).

```js
{
  type: "execSql",
  label: "seed outcome_unknown operation intent before recovery run",
  sql: `
    INSERT INTO operation_intents (operation_key, work_item_id, work_type, resource_key, step_name, status, execution_epoch)
    VALUES ($1, $2, 'review', 'acme/demo#1', 'summary_comment', 'outcome_unknown', 1)
  `,
  params: ["review:summary:acme/demo#1:work-1", "00000000-0000-4000-8000-000000000001"],
}
```

---

## 4. Programming the Fakes (`fakes`)

### 4.1 Fake GitHub (`fakes.github`) — Stateful REST + GraphQL + Git Smart-HTTP

The GitHub fake maintains deterministic in-memory state for each repository AND materializes real bare Git repositories on disk so `git clone` / `git fetch` / `git push` over `https://github.com/<owner>/<repo>.git` work out of the box via Git smart-HTTP (`git-http-backend`).

```js
github: {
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
      repositorySelection: "all", // "all" | "selected"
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
      // Materialized into a real git repo served over https://github.com/acme/demo.git
      commits: [
        {
          sha: "1111111111111111111111111111111111111111", // or symbolic ref mapped by fake
          branch: "main",
          message: "chore: initial commit",
          author: { name: "Alice", email: "alice@example.com", date: "2026-01-10T00:00:00Z" },
          files: {
            "README.md": "# Demo\n",
            "AGENTS.md": "# Repo rules\nAlways validate inputs.\n",
            ".pr-agent/security.mdc": "---\nalwaysApply: true\n---\nFlag raw SQL strings.\n",
            "src/index.ts": "export function add(a: number, b: number) {\n  return a + b;\n}\n",
          },
        },
        {
          sha: "2222222222222222222222222222222222222222",
          parentSha: "1111111111111111111111111111111111111111",
          branch: "feature/div",
          message: "feat: add divide function",
          author: { name: "Bob", email: "bob@example.com", date: "2026-01-15T11:59:00Z" },
          files: {
            "README.md": "# Demo\n",
            "AGENTS.md": "# Repo rules\nAlways validate inputs.\n",
            ".pr-agent/security.mdc": "---\nalwaysApply: true\n---\nFlag raw SQL strings.\n",
            "src/index.ts": "export function add(a: number, b: number) {\n  return a + b;\n}\nexport function div(a: number, b: number) {\n  return a / b;\n}\n",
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
          base: { ref: "main", sha: "1111111111111111111111111111111111111111", repoId: 1001 },
          head: { ref: "feature/div", sha: "2222222222222222222222222222222222222222", repoId: 1001 },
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
  // Optional fault / override rules evaluated in order before default stateful handlers
  rules: [
    // {
    //   id: "custom-rule",
    //   match: { method: "GET", pathPattern: "^/repos/acme/demo/pulls/1/files" },
    //   times: 1,
    //   holdBarrier: "optional-barrier-name",
    //   respond: {
    //     action: "status", // "status" | "timeout" | "resetConnection" | "refuseConnection" | "malformed"
    //     status: 500,
    //     headers: {},
    //     body: { message: "Internal Server Error" },
    //     rawBody: "<<<malformed json",
    //     latencyMs: 0,
    //   }
    // }
  ],
  gitRules: [],
}
```

**Note on Git commit SHAs**: Because Git computes SHA-1 from tree/parent/author/committer/message, if you specify a synthetic `sha` in `commits[]`, the fake Git builder creates a real commit and maps both the synthetic SHA (via a ref `refs/parity/<sha>` and commit rewrite/alias in the smart-HTTP handler and REST API) AND provides a deterministic commit builder so `git fetch origin <sha>` succeeds seamlessly!

### 4.2 Fake Model Provider (`fakes.model`) — Request-Keyed Scripted Replies & Faults

Supports OpenAI Chat Completions (`/v1/chat/completions`, both streaming SSE and JSON), OpenAI Responses (`/v1/responses`), and Anthropic Messages (`/v1/messages`).

Rules are matched in order against each incoming model request. A rule can match on:
- `phase`: inferred from system prompt / request metadata (`"recon"`, `"specialist"`, `"judgment"`, `"synthesis"`, `"description"`, `"ask"`, `"triage"`, `"verification"`, `"ci_summary"`, `"bound_policy_judge"`, `"compaction"`)
- `specialist`: `"correctness"` | `"security"` | `"quality"` | `"tests"` (inferred from specialist persona prompt)
- `model`: model ID string (e.g. `"gpt-4o-mini"`)
- `systemContains`: substring or regex in system message
- `userContains`: substring or regex in latest user/tool message
- `hasToolResultFor`: tool name whose result appears in the last turn (e.g. `"execute"`, `"submit_specialist_brief"`)
- `turnIndex`: 0-based turn index within that session/phase
- `times`: how many times this rule may match before being exhausted (default: unlimited, or `1` if `sequence` is not used)

Or a rule can specify `sequence: [ reply1, reply2, ... ]` to step through multi-turn tool calls automatically!

Real tool names by phase:
- Recon: `execute`, `submit_specialist_brief`
- Specialist: `execute`, `submit_findings_report`
- Judgment: `publish_thread`
- Synthesis: `publish_summary`, `report_obstacle`
- Description: `execute`, `submitDescription`
- Triage: `readWorkspaceFile`, `editWorkspaceFile`, `createWorkspaceFile`, `deleteWorkspaceFile`, `runCommand`, `commitFix`, `submitTriage`, `report_obstacle`
- Verification: `execute`, `submitVerification`

```js
model: {
  rules: [
    {
      id: "recon-submit-brief",
      match: { phase: "recon" },
      sequence: [
        // Turn 0: call Code Mode `execute` to read changed file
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
        // Turn 1: submit specialist brief
        {
          toolCalls: [
            {
              id: "call_recon_2",
              name: "submit_specialist_brief",
              arguments: {
                intent: "Add division helper to src/index.ts",
                architectureNotes: "Single module math helpers",
                riskAreas: ["Division by zero in div(a, b)"],
                fileMap: [{ path: "src/index.ts", role: "math helpers" }],
                specialistFocus: {
                  correctness: "Check div(a, b) for zero divisor handling",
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
      id: "specialists-no-findings",
      match: { phase: "specialist" },
      respond: {
        toolCalls: [
          {
            id: "call_spec_1",
            name: "submit_findings_report",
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
            id: "call_synth_1",
            name: "publish_summary",
            arguments: {
              size: "XS",
              mergeability: "Easy revert; single function addition.",
              blastRadius: "Isolated to callers of div().",
              followUps: [],
            },
          },
        ],
      },
    },
  ],
  // Fault injection on any rule's `respond`:
  // respond: {
  //   action: "status" | "timeout" | "resetConnection" | "refuseConnection" | "malformedSse" | "truncatedStream",
  //   status: 429,
  //   headers: { "retry-after": "1" },
  //   errorBody: { error: { message: "Rate limit reached", type: "rate_limit_error" } },
  //   latencyMs: 50,
  // }
}
```

### 4.3 Fake PostHog (`fakes.posthog`)

Captures all POST requests to `/batch/`, `/capture/`, `/e/`, `/i/v0/e/` (including gzip-compressed bodies, which the recorder decompresses and records alongside raw metadata).

```js
posthog: {
  mode: "ok", // "ok" | "status_500" | "timeout" | "refuseConnection" | "malformed"
}
```

---

## 5. Reachability & Completeness Assertions (`reach`)

Every scenario must declare a `reach` block proving that the scenario actually exercised the intended code paths (preventing vacuous passes where intake silently drops a request or a worker skips execution).

```js
reach: {
  // Expected HTTP responses from `webhook` steps (by step label or index)
  webhookResponses: [
    { label: "deliver pull_request opened", status: 202 },
  ],
  // Expected outbound HTTP calls recorded by the fakes
  httpCalls: [
    { service: "github", method: "POST", pathPattern: "/issues/1/reactions$", minCount: 1 },
    { service: "github", method: "POST", pathPattern: "/issues/1/comments$", minCount: 1 },
    { service: "model", method: "POST", pathPattern: "/v1/chat/completions$", minCount: 1 },
  ],
  // Expected git subprocess invocations
  gitCalls: [
    { argsContain: ["fetch"], minCount: 1 },
  ],
  // Expected structured log lines
  logs: [
    { event: "webhook_received", minCount: 1 },
    { event: "agent_work_completed", minCount: 1 },
  ],
  // Expected final Postgres table row counts or predicates
  dbRows: [
    { table: "webhook_events", where: { processing_decision: "automated_review_enqueued" }, minCount: 1 },
    { table: "agent_work_items", where: { work_type: "review", status: "completed" }, minCount: 1 },
  ],
}
```

If any `reach` assertion fails during a baseline recording or comparison run, `parity/run` fails the scenario with an explicit `REACH_ASSERTION_FAILED` diagnostic.

---

## 6. Running Scenarios

Run a single scenario or glob via `parity/run`:

```bash
# Run smoke scenarios against baseline
./parity/run --impl baseline --scenarios "_smoke/**"

# Run A/A determinism verification on your area's scenarios
./parity/run --aa --scenarios "intake/**"
```
