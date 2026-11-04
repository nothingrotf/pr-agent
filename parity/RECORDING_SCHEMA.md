# Parity Recording Schema (`parity/RECORDING_SCHEMA.md`)

Status: Frozen v1 (`schemaVersion: 1`).
Owner: `core` (Criterion C3).

Every scenario execution produces a canonical JSON recording with **all 7 observable channels** (`postgres` is subdivided into `postgres.wire` and `postgres.snapshot`). The differential comparator (`parity/diff/differ.mjs`) compares every channel structurally and by canonical SHA-256 hash.

---

## 1. Top-Level Recording Envelope

```json
{
  "schemaVersion": 1,
  "scenarioId": "_smoke/review-end-to-end",
  "implName": "baseline",
  "baselineCommit": "70dcb4810633d1408a1903c80b2bf74c664b91f9",
  "seed": "_smoke/review-end-to-end",
  "clockInitialIso": "2026-01-15T12:00:00.000Z",
  "calls": [ /* Channel 1: Inbound HTTP & lifecycle calls driven by scenario steps */ ],
  "github": [ /* Channel 2: Outbound GitHub REST, GraphQL, and Git smart-HTTP calls */ ],
  "model": [ /* Channel 3: Outbound LLM provider requests & SSE/JSON replies */ ],
  "postgres": {
    "wire": [ /* Channel 4a: Verbatim Postgres v3 wire-protocol frames */ ],
    "snapshot": { /* Channel 4b: Deterministic table snapshots (public + pgboss + named snapshots) */ }
  },
  "posthog": [ /* Channel 5: Outbound PostHog telemetry batches & events */ ],
  "collaborators": { /* Channel 6: Subprocesses (git, fff) & seeded RNG draws */ },
  "logs": [ /* Channel 7: Structured stdout/stderr log lines at LOG_LEVEL=debug */ ]
}
```

---

## 2. Channel Specifications

### Channel 1: `calls` (Inbound Scenario Step Outcomes)

Captures every external action driven by the runner against the implementation (`webhook`, `probe`, `httpRequest`, `startupProbe`, `instanceLifecycle`, `advanceClock`, `concurrent`, `dbSnapshot`, `execSql`).

- **`webhook` / `probe` / `httpRequest` record**:
  ```json
  {
    "stepIndex": 0,
    "label": "deliver pull_request opened",
    "type": "webhook",
    "target": "web",
    "method": "POST",
    "path": "/webhooks",
    "requestHeaders": {
      "content-type": "application/json",
      "x-github-delivery": "11111111-2222-4333-8444-555555555555",
      "x-github-event": "pull_request",
      "x-hub-signature-256": "sha256=..."
    },
    "status": 200,
    "responseHeaders": {
      "content-type": "application/json; charset=utf-8"
    },
    "body": { "accepted": true, "deduped": false }
  }
  ```
- **`startupProbe` record**:
  ```json
  {
    "stepIndex": 0,
    "label": "reject invalid startup config",
    "type": "startupProbe",
    "role": "web",
    "exitCode": 1,
    "signal": null,
    "stdout": [...],
    "stderr": [...]
  }
  ```

### Channel 2: `github` (Outbound GitHub API + Git Smart-HTTP)

Captures every request sent by the implementation to `api.github.com` or `github.com/<owner>/<repo>.git` in arrival order:

- **REST / GraphQL**:
  ```json
  {
    "seq": 1,
    "kind": "rest",
    "method": "POST",
    "path": "/repos/acme/demo/issues/1/comments",
    "headers": {
      "accept": "application/vnd.github+json",
      "authorization": "Bearer ghs_parity_token_42_1",
      "content-type": "application/json; charset=utf-8",
      "user-agent": "..."
    },
    "body": { "body": "..." },
    "status": 201,
    "responseBody": { "id": 5001, "body": "..." }
  }
  ```
- **Git Smart-HTTP (`info/refs`, `git-upload-pack`, `git-receive-pack`)**:
  ```json
  {
    "seq": 2,
    "kind": "git_smart_http",
    "owner": "acme",
    "repo": "demo",
    "service": "git-upload-pack",
    "method": "POST",
    "path": "/acme/demo.git/git-upload-pack",
    "status": 200
  }
  ```

### Channel 3: `model` (Outbound LLM Provider Calls)

Captures every request to OpenAI (`/v1/responses`, `/v1/chat/completions`) and Anthropic (`/v1/messages`):

```json
{
  "seq": 1,
  "provider": "openai",
  "endpoint": "/v1/responses",
  "method": "POST",
  "phase": "recon",
  "specialist": null,
  "model": "gpt-5.4-mini",
  "turnIndex": 0,
  "stream": true,
  "matchedRuleId": "recon-submit-brief",
  "request": {
    "model": "gpt-5.4-mini",
    "instructions": "...",
    "input": [...],
    "tools": [...]
  },
  "response": {
    "status": 200,
    "toolCalls": [
      {
        "id": "call_recon_1",
        "name": "submit_specialist_brief",
        "arguments": { ... }
      }
    ],
    "text": null,
    "usage": { "input_tokens": 120, "output_tokens": 45, "total_tokens": 165 }
  }
}
```

### Channel 4a: `postgres.wire` (Verbatim Postgres Wire-Protocol Frames)

Captured by `parity/recorders/pg-proxy.mjs` before any forwarding to PostgreSQL. Records frontend (`direction: "F"`) `StartupMessage`, `Query`, `Parse`, `Bind`, `Execute`, `Sync`, `Terminate` frames and backend (`direction: "B"`) `CommandComplete`, `ErrorResponse`, and `ReadyForQuery` frames:

```json
{
  "seq": 1,
  "connId": 1,
  "direction": "F",
  "msgType": "Parse",
  "statementName": "",
  "sql": "INSERT INTO webhook_events (id, dedupe_key, ...) VALUES ($1, $2, ...)"
}
```

### Channel 4b: `postgres.snapshot` (Deterministic Database State)

Captured by `parity/recorders/db-snapshot.mjs`:
- `public`: All application tables in schema `public`, sorted by primary key.
- `pgboss`: Canonicalized `pgboss.queue`, `pgboss.schedule`, and `pgboss.job` rows sorted deterministically.
- `namedSnapshots`: Any mid-scenario snapshots requested via `dbSnapshot` steps.

### Channel 5: `posthog` (Outbound Analytics Events)

Captured by `parity/fakes/posthog.mjs`, including automatic gunzip decoding of compressed batch payloads:

```json
{
  "seq": 1,
  "method": "POST",
  "path": "/batch/",
  "compressed": true,
  "events": [
    {
      "event": "pr_agent_review_completed",
      "distinct_id": "...",
      "properties": { ... },
      "timestamp": "2026-01-15T12:00:00.000Z"
    }
  ],
  "status": 200
}
```

### Channel 6: `collaborators` (Subprocesses & Seeded RNG Draws)

- `subprocesses`: Every `git` (or auxiliary binary) invocation captured by `parity/recorders/bin/git` with `role`, `tool`, `cwd`, `args`, `exitCode`, `stdout`, `stderr`, and credential-redacted `envSummary`.
- `rngDraws`: Every random draw from `crypto.randomUUID`, `crypto.randomBytes`, `crypto.randomFillSync`, `crypto.randomInt`, `crypto.getRandomValues`, `Math.random`, `fs.mkdtemp`, and Postgres `parity_sys.gen_random_uuid()`, with `{ kind: "rng_draw", role, seq, source, counter, value, caller }`.

### Channel 7: `logs` (Structured Application Logs at `LOG_LEVEL=debug`)

Every line emitted on `stdout` or `stderr` by `ROLE=web` and `ROLE=worker`, parsed as JSON when structured (`evlog`) or preserved with `{ role, stream, raw }`.
