# Hostile Scenario Coverage Matrix (`parity/scenarios/hostile/COVERAGE.md`)

This document tracks the complete adversarial and boundary coverage across `parity/scenarios/hostile/*.mjs` against shared criteria **C4** (all 8 hostile classes), **C7** (explicit `reach` assertions in every scenario), and **C12** (boundary values, cancellation at every waiting point, concurrent races, formulas, state keep/replace/drop rules, time limits, and exact diagnostics).

---

## 1. Scenario Index (`S01` – `S33`)

| Code | Scenario ID (`parity/scenarios/hostile/<name>.mjs`) | Hostile Classes | Barrier / Ordering Mode |
|---|---|---|---|
| **S01** | `hostile/http-and-signature-malformed-inputs` | C4.3 Malformed Inputs, C4.7 Boundary Values | Sequential |
| **S02** | `hostile/resource-pointer-validation` | C4.1 Resource Pointers, C4.3 Malformed Inputs | Sequential |
| **S03** | `hostile/webhook-payload-schema-violations` | C4.3 Malformed Inputs, C4.7 Boundary Values | Sequential |
| **S04** | `hostile/webhook-dedupe-and-replay-edges` | C4.2 State Lifecycle, C4.3 Malformed Inputs | Sequential |
| **S05** | `hostile/pr-lifecycle-monotonicity-and-ties` | C4.2 State Lifecycle, C4.7 Boundary Values | Sequential |
| **S06** | `hostile/approval-gate-fork-and-deleted-fork` | C4.2 State Lifecycle, C4.4 Payload Operations | Sequential |
| **S07** | `hostile/ask-quota-and-budget-exhaustion` | C4.2 State Lifecycle, C4.7 Boundary Values | Sequential |
| **S08** | `hostile/startup-config-and-models-json-invalid` | C4.3 Malformed Inputs, C4.5 Aux Dependencies | `startupProbe` |
| **S09** | `hostile/dependency-outages-intake-and-ready` | C4.5 Aux Dependencies, C4.4 Payload Operations | Sequential |
| **S10** | `hostile/workspace-git-and-path-containment` | C4.1 Resource Pointers, C4.5 Aux Dependencies | Sequential |
| **S11** | `hostile/git-smart-http-faults-and-sparse-fallback` | C4.5 Aux Dependencies, C4.4 Payload Operations | Sequential |
| **S12** | `hostile/repo-policy-and-instruction-files-malformed` | C4.3 Malformed Inputs, C4.7 Boundary Values | Sequential |
| **S13** | `hostile/corrupt-db-payload-and-legacy-normalization` | C4.2 State Lifecycle, C4.3 Malformed Inputs | Sequential (`execSql` seed) |
| **S14** | `hostile/github-preflight-and-capability-persistence` | C4.2 State Lifecycle, C4.3 Malformed Inputs, C4.4 Payload Operations | Sequential |
| **S15** | `hostile/github-rate-limit-circuit-and-degradation` | C4.4 Payload Operations, C4.5 Aux Dependencies | Sequential |
| **S16** | `hostile/github-mutation-outcomes-and-ask-fallback` | C4.4 Payload Operations, C4.2 State Lifecycle | Sequential |
| **S17** | `hostile/github-graphql-thread-faults` | C4.3 Malformed Inputs, C4.4 Payload Operations | Sequential |
| **S18** | `hostile/operation-intent-recovery-and-fail-closed` | C4.2 State Lifecycle, C4.4 Payload Operations | Sequential |
| **S19** | `hostile/lease-expiry-fencing-and-hop-collision` | C4.2 State Lifecycle, C4.6 Cancellation | Barrier (`recon_crash_barrier`) + `advanceClock` |
| **S20** | `hostile/retention-expiry-across-all-tables` | C4.2 State Lifecycle, C4.7 Boundary Values | `execSql` + `startupProbe` |
| **S21** | `hostile/model-output-validation-and-repair-loops` | C4.3 Malformed Inputs, C4.4 Payload Operations | Sequential |
| **S22** | `hostile/model-provider-faults-compaction-and-fallback` | C4.4 Payload Operations, C4.5 Aux Dependencies | Sequential |
| **S23** | `hostile/fff-fallback-and-codemode-sandbox-limits` | C4.5 Aux Dependencies, C4.7 Boundary Values | Sequential |
| **S24** | `hostile/triage-writable-checkout-guards` | C4.1 Resource Pointers, C4.3 Malformed Inputs | Sequential |
| **S25** | `hostile/triage-push-and-preview-guards` | C4.4 Payload Operations, C4.2 State Lifecycle | Sequential |
| **S26** | `hostile/posthog-faults-and-trace-degradation` | C4.5 Aux Dependencies, C4.7 Boundary Values | Sequential |
| **S27** | `hostile/cancel-at-each-waiting-point` | C4.6 Cancellation, C4.2 State Lifecycle | Barriers (`cancel_mid_recon`, `supersede_mid_synthesis`, `close_mid_specialist`) |
| **S28** | `hostile/worker-sigterm-drain-and-recovery` | C4.6 Cancellation, C4.2 State Lifecycle | Barrier (`worker_sigterm_barrier`) + `SIGTERM` |
| **S29** | `hostile/boundary-diffs-and-files` | C4.7 Boundary Values, C4.1 Resource Pointers | Sequential |
| **S30** | `hostile/boundary-bodies-and-secret-redaction` | C4.7 Boundary Values, C4.4 Payload Operations | Sequential |
| **S31** | `hostile/verification-boundaries-and-stale-head` | C4.7 Boundary Values, C4.6 Cancellation | Barrier (`verification_in_flight`) |
| **S32** | `hostile/concurrent-webhook-and-slash-races` | C4.8 Concurrent Races, C4.2 State Lifecycle | `outcome_set` (identical delivery race) + `strict` barriers (slash race) |
| **S33** | `hostile/concurrent-ci-projection-and-lease-races` | C4.8 Concurrent Races, C4.2 State Lifecycle | Barrier (`lease_steal_mid_recon`) |

---

## 2. Crossed Coverage Matrices (Every Cell Filled)

Legend for the 8 Hostile Classes (**C4**):
- **HC1**: Bad/Hostile Resource Pointers (`H-PTR-*`)
- **HC2**: Stale/Replayed/Corrupted/Expired State (`H-STATE-*`)
- **HC3**: Malformed/Schema-Violating Inputs (`H-INP-*`)
- **HC4**: Failing/Rejected Outbound Payload Operations (`H-OUT-*`)
- **HC5**: Absent/Failing Auxiliary Dependencies (`H-DEP-*`)
- **HC6**: Cancellation at Waiting Points (`H-CAN-*`)
- **HC7**: Boundary Values & Limits (`H-BND-*`)
- **HC8**: Concurrent Races (`H-CONC-*`)

### 2.1 Resource Pointers × Hostile Classes

| Resource Pointer | HC1 Pointer Attack | HC2 Stale/Expired State | HC3 Malformed Syntax | HC4 Outbound Reject | HC5 Dep Fault | HC6 Cancel Mid-Use | HC7 Boundary Limit | HC8 Concurrent Race |
|---|---|---|---|---|---|---|---|---|
| **P1** `repository.owner.login` (`SAFE_GITHUB_IDENTIFIER`) | **S02** (`../evil`, `-flag`) | **S04** (`acme/demo` replay) | **S02**, **S03** | **S14** (preflight) | **S11** (git URL) | **S27** | **S02** (length/chars) | **S32** |
| **P2** `repository.name` (`SAFE_GITHUB_IDENTIFIER`) | **S02** (`repo;rm`, `repo..2`, `.git`) | **S04**, **S05** | **S02**, **S03** | **S14** | **S11** | **S27** | **S02** (`.git` suffix) | **S32** |
| **P3** `head.sha` / `base.sha` / `commitSha` (`COMMIT_SHA_PATTERN`) | **S02** (`--upload-pack=sh`), **S10** (`readCommitDiff`) | **S05** (stale SHA), **S31** (moved head) | **S02**, **S03** (non-hex/short) | **S29** (`head_sha_mismatch`) | **S11** (upload-pack) | **S27** (supersede SHA3), **S31** | **S02** (40-char exact) | **S32**, **S33** |
| **P4** Git clone URL (`buildGithubCloneUrl`) | **S02**, **S10** | **S14** (token expiry/perms) | **S02** | **S11** (500/reset) | **S11** (sparse fallback) | **S27**, **S28** | **S06** (`maxCloneRepoSizeKb`) | **S32** |
| **P5** Workspace relative path (`resolveWorkspaceRelativePath`) | **S10** (`/etc/passwd`, `../secret`, `a\0b`) | **S19** (reclaimed workspace) | **S10** (empty/NUL/drive) | **S21** (out-of-diff anchor) | **S23** (FFF/grep) | **S27** | **S29** (`>512KiB`, binary NUL, dir) | **S33** |
| **P6** Git branch ref (`head.ref` in triage) | **S24**, **S25** (`--receive-pack`, `a..b`, `.lock`) | **S25** (stale head push) | **S03**, **S24** | **S25** (fork/push guard) | **S11** | **S27** | **S24** | **S32** |
| **P7** Git commit identity (`name`/`email`) | **S24** (`<>\r\n\0` injection) | **S25** | **S24** | **S25** | **S11** | **S28** | **S24** | **S32** |
| **P8** Git subprocess env (`GIT_TERMINAL_PROMPT=0`, `core.hooksPath`) | **S10** (malicious `.git/hooks`) | **S19** | **S12** (repo files) | **S11** (stderr token scrub) | **S11** (upload-pack 500) | **S27**, **S28** | **S11** (`GIT_CLONE_TIMEOUT_MS`) | **S32** |
| **P9** Workspace symlinks (`readFileNoFollow`, `lstat`) | **S10** (`src/escape-link -> /etc/hosts`) | **S12** | **S10**, **S12** | **S21** | **S23** | **S27** | **S29** (`special` file kind) | **S32** |
| **P10** Triage writable checkout paths (`writeWorkspaceFile`) | **S24** (`.github/workflows/ci.yml`, `package.json`, `.env`, `README.md`, `src/evil.ts`) | **S25** (stale preview) | **S24** | **S25** | **S23** | **S27** | **S24** (`MAX_WRITABLE_FILE_BYTES`) | **S32** |
| **P11** Triage commit diff & message (`commitAndPushTriageFix`) | **S24** (valid single-line conventional commit) | **S25** (closed PR / stale head) | **S21**, **S24** | **S25** | **S11** | **S28** | **S24** | **S32** |

### 2.2 Persisted State Items × Hostile Classes

| State Table / Item | HC1 Pointer Validation | HC2 Stale / Replayed / Expired | HC3 Corrupt / Legacy Schema | HC4 Outbound Failure State | HC5 DB / Queue Outage | HC6 Cancelled State | HC7 Retention / Cap Boundary | HC8 Concurrent Race |
|---|---|---|---|---|---|---|---|---|
| **ST1** `webhook_events` | **S02** (`invalid_payload`) | **S04** (replay `delivery_id`) | **S01**, **S03** (`signature_valid=false`) | **S09** | **S09** (503 before commit) | **S27** (`/cancel` event) | **S20** (30d retention) | **S32** (`outcome_set` race) |
| **ST2** `webhook_delivery_duplicates` | **S02** | **S04** (duplicate recorded) | **S04** (divergent payload replay) | **S09** | **S09** | **S27** | **S20** (30d retention) | **S32** (concurrent duplicate) |
| **ST3** `pr_lifecycle_state` | **S02** | **S05** (stale timestamp, equal timestamp tie, closed vs open) | **S03** (invalid `updated_at`) | **S15** | **S09** | **S27** (`closed` mid-run) | **S05** (millisecond tie) | **S32** |
| **ST4** `pr_review_approvals` | **S02** | **S06** (`dismissed` / synchronize new SHA invalidates approval) | **S03** | **S06** (trusted vs untrusted) | **S09** | **S27** | **S20** (30d retention) | **S32** |
| **ST5** `ask_quota_buckets` | **S02** | **S07** (rolling window reset on `advanceClock`) | **S03** | **S16** | **S09** | **S27** | **S07** (cap=2, `request_count`), **S20** | **S32** |
| **ST6** `operation_intents` | **S02** | **S18** (`outcome_unknown` marker recovery vs fail-closed) | **S13**, **S18** | **S16**, **S18** (connection reset mid-mutation) | **S09** | **S27** | **S18** (`retryable: false`) | **S33** |
| **ST7** `github_installation_capabilities` | **S14** | **S14** (sticky `denied` preserved across `unknown`) | **S14** (`"admin"` perm rejected) | **S14** (403 checks/statuses) | **S09** | **S27** | **S20** (30d retention) | **S33** |
| **ST8** `pr_actor_leases` | **S02** | **S19** (TTL 900s expiry + `lease_epoch` increment) | **S13** | **S19** | **S09** | **S19**, **S28** (`SIGKILL`/`SIGTERM`) | **S19** (`905_000` ms advance) | **S33** (`lease_epoch` fencing) |
| **ST9** `agent_work_items` | **S02** | **S04** (dedupe), **S19** (lost-running sweep) | **S13** (`agent_work.invalid_payload` & legacy `staleHeadReplacementWorkItemId`) | **S11**, **S14**, **S18** (`failed`) | **S09** (pg-boss failure -> `failed`) | **S27** (`cancelled` / `supersededByWorkItemId`), **S28** | **S07** (`MAX_REVIEWS_PER_PR`, `MAX_CONSECUTIVE_FAILURES_PER_PR`), **S20** | **S32**, **S33** |
| **ST10** `pr_head_ci_state` | **S02** | **S05**, **S33** | **S03** (`check_run`/`status` schemas) | **S15** (`ci_projection_deferred_rate_limit`) | **S09** | **S27** | **S20** (30d retention) | **S33** (concurrent `check_run` + review) |
| **ST11** `agent_events` & `agent_feedback` | **S02** | **S20** (retention sweep) | **S30** (obstacle secret redaction) | **S26** | **S26** | **S27** | **S20** (`AGENT_EVENTS_RETENTION_SECONDS=0`) | **S32** |

### 2.3 Validated Inputs × Hostile Classes

| Validated Input Surface | HC1 Pointer Validation | HC2 Replay / Stale State | HC3 Malformed / Schema Violation | HC4 Downstream Reject | HC5 Dep Outage | HC6 Cancel During Parse/Run | HC7 Size / Value Boundary | HC8 Concurrent Delivery |
|---|---|---|---|---|---|---|---|---|
| **IN1** HTTP Method, Path, Raw Body & HMAC (`server.ts`, `verifySignature.ts`) | **S01** (`GET /unknown`) | **S04** (replay) | **S01** (`GET /webhooks`, missing headers, unsigned, mis-signed, invalid hex, broken JSON, JSON array/primitive) | **S09** | **S09** | **S28** | **S01** (`>25MB` -> `413 Payload Too Large`) | **S32** |
| **IN2** Webhook Event Payloads (`webhookSchemas.ts`) | **S02** (bad owner/repo/SHA) | **S04**, **S05** | **S03** (missing installation, negative PR#, bad `updated_at`, non-PR comment, bot author, unknown `/foo`, `/ask` empty, edited comment) | **S14** | **S09** | **S27** | **S30** (null/whitespace PR body, NUL in title) | **S32** |
| **IN3** Startup Environment (`src/settings/**`, `config.ts`) | **S08** (`MODELS_JSON_PATH`) | **S20** (`AGENT_EVENTS_RETENTION_SECONDS=0`) | **S08** (`REVIEW_TESTS_EVIDENCE=1`, `GITHUB_APP_ID=abc`, `PORT=99999`, `LOG_LEVEL=verbose`, invalid PEM key, `OPENAI_COMPAT_API_BASE_URL=http://...`) | **S08** | **S08** | **S28** | **S08** (`PORT` 1..65535) | **S32** |
| **IN4** `models.json` Catalog (`modelsJson.ts`) | **S08** (missing path) | **S08** | **S08** (invalid JSON, unknown provider/model/cost keys, unknown `PI_PROVIDER`, missing `PI_MODEL`) | **S22** (`PI_FALLBACK_MODEL`) | **S08** | **S28** | **S08** | **S32** |
| **IN5** GitHub REST & GraphQL Responses (`surface.ts`, `preflight.ts`, `reviewThreads.ts`) | **S02**, **S29** | **S14** (suspended install), **S29** (`head_sha_mismatch`) | **S14** (`permissions: { pull_requests: "admin" }`), **S17** (`endCursor: null` with `hasNextPage: true`) | **S15** (403/429), **S16** (404/403), **S17** (`FORBIDDEN`) | **S09**, **S11** | **S27**, **S31** | **S29** (`maxPrFilesPatchBytes`) | **S33** |
| **IN6** Repo Policy `.mdc` & `AGENTS.md`/`CLAUDE.md` (`repoPolicy.ts`, `agentInstructionFiles.ts`) | **S10** (symlink skip) | **S12** | **S12** (unclosed `---`, broken YAML, bad schema keys, empty body, whitespace `CLAUDE.md`) | **S21** (`bound_policy_judge`) | **S11** | **S27** | **S12** (`>4000` char body cut, `>64KiB` `.mdc`, `>32KiB` `AGENTS.md`) | **S32** |
| **IN7** Persisted `agent_work_items.payload` (`schemas.ts`) | **S13** | **S13** (legacy `staleHeadReplacementWorkItemId`) | **S13** (`schemaVersion: 999` -> `agent_work.invalid_payload`) | **S13** | **S09** | **S19**, **S27** | **S13** | **S32** |
| **IN8** LLM Tool Calls & Structured Output (`featureAgent.ts`, `reviewFindingValidator.ts`, `evidenceValidator.ts`, `boundPolicyJudge.ts`) | **S10**, **S24** | **S31** (`STALE_VERIFICATION_RESULT`) | **S21** (missing submit tool call, multi-line/backtick/pipe prose, internal-failure phrasing, out-of-diff anchor, unevidenced finding, malformed judge JSON) | **S21** (`validation_repair` loop) | **S22** | **S27** | **S31** (`objection_answers_capped`), **S30** (secret scrub) | **S33** |

### 2.4 Payload & Outbound Operations × Hostile Classes

| Outbound Operation | HC1 Pointer Guard | HC2 Idempotency / Intent State | HC3 Malformed Remote Reply | HC4 4xx / 5xx / Rate-Limit Reject | HC5 Network / Timeout Fault | HC6 Cancel Mid-Call | HC7 Payload Size / Redaction | HC8 Concurrent Mutation |
|---|---|---|---|---|---|---|---|---|
| **OP1** GitHub Read & `searchCode` (`RateLimitCircuit`) | **S02** | **S14** | **S14**, **S29** | **S15** (3× 403 opens circuit -> `CIRCUIT_OPEN_TOOL_RESULT`, `ci_projection_deferred_rate_limit`) | **S11**, **S15** | **S27** | **S29** (`patchOmitted`) | **S33** |
| **OP2** GitHub Comments & Reviews (`createComment`, `updateComment`, `createReview`, `replyToReviewCommentWithFallback`) | **S02** | **S18** (`operation_intents` `outcome_unknown` fail-closed) | **S16** | **S16** (inline `/ask` 404/403 -> issue comment fallback `ask_inline_reply_fallback`) | **S18** (`resetConnection` mid-POST) | **S27** (no publish after cancel/supersede) | **S30** (outbound secret redaction) | **S33** (progress comment + `ci_projection`) |
| **OP3** GitHub Checks & Commit Statuses (`createCheckRun`, `createCommitStatus`) | **S02** | **S14** (`github_installation_capabilities` sticky `denied`) | **S14** | **S14** (`checks: "none"`) | **S15** | **S27** | **S30** | **S33** |
| **OP4** GitHub GraphQL (`listReviewThreadResolution`, `resolveReviewThread`) | **S02** | **S31** (`STALE_VERIFICATION_RESULT`) | **S17** (`hasNextPage: true, endCursor: null` -> `partial`) | **S17** (`FORBIDDEN` -> `permission_denied` / `github.review_thread_resolution_denied`) | **S17** | **S31** | **S31** (`objection_answers_capped`) | **S33** |
| **OP5** Triage Git Push & Preview (`executeTriage`, `commitAndPushTriageFix`) | **S24** (blocked paths) | **S25** (`TRIAGE_BULK_REQUIRES_PREVIEW`) | **S24** | **S25** (`TRIAGE_FORK_PR_NOTICE`, push reject) | **S11** | **S27**, **S28** | **S24** | **S32** |
| **OP6** Model Provider Calls (`sessionTurnLoop.ts`, `sessionStream.ts`) | **S08** | **S22** (`compaction.recoverOverflow`) | **S21** (repair loops) | **S22** (429 with `retry-after`, 500 retry, `refusal` immediate stop, `PI_FALLBACK_MODEL`) | **S22** | **S27**, **S28** | **S26** (`>1MiB` trace event), **S30** | **S32**, **S33** |

### 2.5 Auxiliary Dependencies × Hostile Classes

| Auxiliary Dependency | HC1 Bad Path / Config | HC2 Stale / Leftover State | HC3 Malformed Response | HC4 Error Status (4xx/5xx) | HC5 Outage / Refused / Reset | HC6 Abort Mid-Call | HC7 Resource Cap / Limit | HC8 Contention |
|---|---|---|---|---|---|---|---|---|
| **DEP1** Postgres & pg-boss (`db/`, `queue/`) | **S08** (`DATABASE_URL`) | **S19** (expired lease / lost running), **S20** (retention) | **S13** (corrupt JSONB payload) | **S09** (`/ready` 503 `database_unhealthy` & `queue_unhealthy`) | **S09** (`webhook_processing_error` 503, `webhook_enqueue_failed`) | **S28** (`SIGTERM` drain) | **S20** (9-table retention limits) | **S32**, **S33** |
| **DEP2** Git CLI & Git Smart-HTTP (`workspace.ts`, `clone.ts`) | **S02**, **S10** (`core.hooksPath`, `readCommitDiff` `--foo`) | **S19** | **S11** | **S11** (HTTP 500 with `x-access-token:` redaction) | **S11** (`upload-pack` reset -> `git_workspace_full_clone_fallback` to sparse clone) | **S27**, **S28** | **S06** (`maxCloneRepoSizeKb`), **S11** (`GIT_CLONE_TIMEOUT_MS`) | **S32** |
| **DEP3** FFF Native Search (`@ff-labs/fff-node`, `workspaceSearch.ts`) | **S10** (path containment) | **S23** | **S23** | **S23** | **S23** (fallback to `git grep`) | **S27** | **S23** (match caps) | **S32** |
| **DEP4** QuickJS Code Mode Sandbox (`executor.ts`) | **S10**, **S24** | **S23** | **S23** | **S23** (blocked `eval`, `Function`, `fetch`, `process`) | **S23** | **S27** | **S23** (`guest_cpu`, `allocation`, `workspace_calls` halts -> `code_mode_execution_halted`) | **S32** |
| **DEP5** PostHog Telemetry & `TraceRecorder` (`posthogSink.ts`, `recorder.ts`) | **S08** | **S26** | **S26** (`malformed` mode) | **S26** (`status_500` mode) | **S26** (`refuseConnection` mode) | **S28** (flush on shutdown) | **S26** (`>1MiB` event -> `agent_trace_event_degraded` `metadataOnly`) | **S32** |

### 2.6 Waiting Points × Hostile Classes

| Waiting Point | HC1 Pointer Guard | HC2 Lease / State Epoch | HC3 Input Validation | HC4 Downstream Error | HC5 Dep Outage | HC6 Cancellation / Signal | HC7 Timeout / Cap | HC8 Concurrent Race |
|---|---|---|---|---|---|---|---|---|
| **WP1** Webhook intake body read & DB transaction (`server.ts`) | **S02** | **S04** | **S01**, **S03** | **S09** | **S09** (DB down -> 503) | **S28** | **S01** (`>25MB` -> 413) | **S32** (`outcome_set` identical delivery race) |
| **WP2** Queued in pg-boss before worker claim (`intake.ts`, `executor.ts`) | **S02** | **S04**, **S05** | **S13** (corrupt payload) | **S09** | **S09** | **S27** (`/cancel` or `synchronize` before claim) | **S07** (budget caps) | **S32** (`/review` + `/review force` + `/cancel`) |
| **WP3** Worker active in Recon (`recon_in_flight` barrier) | **S10** | **S19** (`SIGKILL` + lease expiry reclaim) | **S12**, **S21** | **S15**, **S22** | **S11**, **S23** | **S27** (`/cancel` at `cancel_mid_recon`), **S28** (`SIGTERM` at `worker_sigterm_barrier`) | **S23** (sandbox halts) | **S33** (lease stolen at `lease_steal_mid_recon`) |
| **WP4** Worker active in Specialist / Verification (`specialist` / `verification` barrier) | **S10** | **S31** (head SHA moves during verification) | **S21** (evidence check) | **S17** (GraphQL faults) | **S22** | **S27** (`pull_request.closed` at `close_mid_specialist`), **S31** (`verification_in_flight`) | **S31** (`objection_answers_capped`) | **S33** |
| **WP5** Worker active in Synthesis / Publish (`supersede_mid_synthesis` barrier) | **S21** | **S18** (`operation_intents` `outcome_unknown`) | **S21** (`validateReviewPayload` repair loop) | **S16**, **S18** | **S18**, **S26** | **S27** (`pull_request.synchronize` supersede at `supersede_mid_synthesis`) | **S30** (secret redaction) | **S33** (`ci_projection` + progress comment) |
| **WP6** Worker process shutdown / crash recovery (`SIGTERM` / `SIGKILL`) | **S19** | **S19** (`sweepLostRunningWork`, `lease_epoch = 2`) | **S13** | **S18** | **S09** | **S19** (`SIGKILL`), **S28** (`SIGTERM`) | **S19** (`905_000` ms TTL advance) | **S33** |

---

## 3. Notes on Nondeterminism & `outcome_set` Ordering (`parity/reports/aa.md`)

- All multi-actor cancellation and concurrency scenarios (**S19**, **S27**, **S28**, **S31**, **S32**, **S33**) use **explicit named barriers** (`holdBarrier`, `barrier`, `signalBarrierOnStart`, `waitForBarrier`) and **zero timing sleeps (`delayMs`)**, ensuring byte-identical A/A runs.
- Exactly one step in **S32** (`hostile/concurrent-webhook-and-slash-races`, step 1: `"concurrent identical X-GitHub-Delivery race"`) dispatches two identical uninhibited requests with the same `X-GitHub-Delivery` UUID simultaneously to test the Postgres unique constraint race on `webhook_events.delivery_id`. Because either branch A or branch B can win the row insert while the other hits `23505` and records in `webhook_delivery_duplicates`, that step declares `orderMode: "outcome_set"` so the harness compares the canonicalized multiset of HTTP responses (`[200, 202]`) and final DB state rather than branch arrival order.
