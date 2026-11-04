# Parity Implementation Contract (`parity/IMPLEMENTATION_CONTRACT.md`)

Status: Draft v1

This document specifies the black-box contract that **any** implementation of `pr-agent` (the TypeScript baseline `parity/impl/baseline.json`, a mutated baseline worktree, or a future Go rewrite `parity/impl/go.json`) must satisfy to be driven and verified by `parity/run`.

---

## 1. Implementation Adapter (`parity/impl/<name>.json`)

Each implementation is described by a JSON manifest under `parity/impl/<name>.json`:

```json
{
  "name": "baseline",
  "baselineCommit": "70dcb4810633d1408a1903c80b2bf74c664b91f9",
  "prepareCmd": ["node", "parity/env/prepare-baseline-worktree.mjs"],
  "webCmd": ["node", "--import", "{HARNESS_ROOT}/parity/shim/preload.mjs", "dist/index.js"],
  "workerCmd": ["node", "--import", "{HARNESS_ROOT}/parity/shim/preload.mjs", "dist/index.js"],
  "cwd": "{WORKTREE_DIR}"
}
```

A future Go implementation supplies `parity/impl/go.json` pointing `webCmd` and `workerCmd` at the compiled Go binary without modifying any scenario, fake, recorder, normalizer, or diff logic.

---

## 2. Process Roles & HTTP Entry Points

An implementation is launched as an OS process configured solely via environment variables and optional `models.json`.

### 2.1 Roles (`ROLE` env var)
- `ROLE=web` (default when `ROLE` is empty/unset):
  - Runs database migrations on startup under advisory lock `4785219`.
  - Starts pg-boss producer.
  - Prewarms GitHub App bot identity (`GET /app`, `GET /users/{slug}[bot]`).
  - Listens on `0.0.0.0:$PORT` (default `3000`):
    - `GET /health` → `200 OK`, `content-type: text/plain; charset=utf-8`, body `"ok"`.
    - `GET /ready` → pings scheduler/Postgres; returns `200 OK` (`"ready"`) or `503 Service Unavailable` (`"not ready"`).
    - `POST /webhooks` → verifies `X-Hub-Signature-256` against `WEBHOOK_SECRET`, parses `X-GitHub-Event` and `X-GitHub-Delivery`, commits durable intake in Postgres, and returns status/body (`200`, `202`, `400`, `401`, `413`, `500`, `503`).
    - Any other method/path → `404 Not Found`, empty body `""`.
- `ROLE=worker`:
  - Runs database migrations on startup under advisory lock `4785219`.
  - Starts pg-boss consumer and registers queues:
    - `agent-work-ack`
    - `agent-work-ci-projection`
    - `agent-work-review`
    - `agent-work-ask`
    - `agent-work-description`
    - `agent-work-triage`
    - `agent-work-verification`
    - `agent-work-retention`
  - Runs initial queue diagnostics (`collectQueueDiagnostics`, `reconcileLostRunningWork`, `cleanupStaleLocalPrWorkspaces`, `scanProjectionRepairPending`) and periodic diagnostics every `60000` ms.
  - Listens on `0.0.0.0:$PORT`:
    - `GET /health` → `200 OK`, `content-type: text/plain; charset=utf-8`, body `"ok"`.
    - `GET /ready` → probes Postgres and pg-boss queues; returns `200 OK` (`"ready"`) or `503 Service Unavailable` (`"not ready: <reasons>"`).
    - Any other method/path → `404 Not Found`, empty body `""`.

### 2.2 Startup Validation & Exit Codes
- When any environment variable or `models.json` catalog violates startup validation rules, the process must log the sanitized startup failure and exit with a non-zero exit code (`1`) before opening the HTTP listener.
- On `SIGTERM` or `SIGINT`, the process must perform bounded graceful shutdown and exit `0`.

---

## 3. Determinism Contract (Clock & Randomness Injection)

To achieve byte-for-byte identical recordings across runs and across languages without modifying `src/`, the harness provides a language-neutral determinism contract through environment variables and an HTTP/shared-state control file:

1. **Clock (`PARITY_CLOCK_FILE` / `PARITY_INITIAL_TIME_MS`)**:
   - The harness initializes the virtual clock at the scenario's `clock.initialIso` (default `2026-01-15T12:00:00.000Z`, epoch ms `1768478400000`) and writes the current epoch milliseconds to the atomic state file `$PARITY_CLOCK_FILE`.
   - Whenever the implementation reads wall-clock time (`Date.now()`, `new Date()`, `performance.now()`, or Go's `time.Now()`), it reads the current virtual timestamp from `$PARITY_CLOCK_FILE`.
   - Postgres `now()` / `CURRENT_TIMESTAMP` / `clock_timestamp()` queries routed through the Postgres wire proxy or session setup are synchronized to the same virtual clock.

2. **Deterministic PRNG & UUIDs (`PARITY_RNG_SEED` + `PARITY_ROLE_NAMESPACE`)**:
   - Each process receives `PARITY_RNG_SEED` (scenario seed) and its role identifier (`web` or `worker`).
   - UUIDv4 generation (`crypto.randomUUID()`), random bytes (`crypto.randomBytes()`), random integers (`crypto.randomInt()`), and float RNG (`Math.random()`) are driven by a deterministic SHA-256 counter-mode DRBG seeded with `SHA256(PARITY_RNG_SEED + ":" + role + ":" + streamName)`.
   - Separate deterministic streams are maintained per subsystem (`uuid`, `randomBytes`, `mathRandom`) so that an internal library call to `Math.random()` never shifts application UUID sequences.

3. **Zero Jitter & Deterministic Backoff**:
   - Specialist initial jitter (`Math.random() * INITIAL_JITTER_MAX_MS`) and retry jitter evaluate deterministically under the seeded RNG (or `0` when `Math.random()` returns `0`).

---

## 4. Network, DNS, TLS, and Collaborator Interception

Implementations must not require code changes to talk to the harness fakes:

1. **DNS / Hosts Redirection & TLS Trust**:
   - `api.github.com`, `github.com`, `api.openai.com`, `api.anthropic.com`, and `us.i.posthog.com` resolve to `127.0.0.1` (and via local TLS/HTTPS forwarders to the scenario's fake servers).
   - The harness generates a root CA certificate and passes:
     - `NODE_EXTRA_CA_CERTS=<path-to-harness-ca.pem>` (for Node.js)
     - `SSL_CERT_FILE=<path-to-harness-ca.pem>` (for Go `crypto/tls` and OpenSSL)
     - `GIT_SSL_CAINFO=<path-to-harness-ca.pem>` (for `git` subprocesses)
   - In addition, `MODELS_JSON_PATH` and `POSTHOG_HOST` point directly to the scenario's fake model provider and fake PostHog endpoints.

2. **Postgres Wire-Protocol Proxy (`DATABASE_URL`)**:
   - `DATABASE_URL` points to the harness's Postgres wire-protocol proxy (`postgres://...`), which records every frontend/backend protocol frame (`Query`, `Parse`, `Bind`, `Describe`, `Execute`, `Sync`, `CommandComplete`, `ErrorResponse`) per connection before forwarding to the scenario's isolated Postgres 16 database.

3. **Git & Child-Process Collaborator Capture (`PATH`)**:
   - The harness prepends `parity/recorders/bin` to `PATH`.
   - Wrapper executables (such as `git`) record every invocation (`argv`, `cwd`, sanitized `env` keys, `stdin`, `exitCode`, `stdout`, `stderr`) to `$PARITY_SUBPROCESS_LOG_DIR` and rewrite `https://github.com/<owner>/<repo>.git` via `url.<fake-git-url>.insteadOf` so `git clone` / `git fetch` / `git push` hit the scenario's Git smart-HTTP fake deterministically.

---

## 5. Logging Contract

- The harness runs implementations with `LOG_LEVEL=debug`, `LOG_PRETTY=false`, `LOG_REDACT=true`.
- Every stdout and stderr line from both `web` and `worker` processes is captured in order, parsed when JSON (`evlog` structured events), and included in the normalized scenario recording.
