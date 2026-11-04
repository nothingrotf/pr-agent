import crypto from "node:crypto";

export const CHANNELS = [
  "calls",
  "github",
  "model",
  "postgres.wire",
  "postgres.snapshot",
  "posthog",
  "collaborators",
  "logs",
];

const ALLOWED_OUTCOME_SET_SCENARIO = "hostile/concurrent-webhook-and-slash-races";
const ALLOWED_OUTCOME_SET_STEP_INDEX = 0;

export function canonicalizeValue(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) {
        out[key] = canonicalizeValue(value[key]);
      }
    }
    return out;
  }
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalizeValue(value));
}

export function computeRecordingHash(recording) {
  const copy = { ...recording };
  delete copy.stepWindows;
  return crypto.createHash("sha256").update(canonicalJson(copy)).digest("hex");
}

function stripWireOrderingMetadata(frame) {
  if (!frame || typeof frame !== "object") return frame;
  const copy = { ...frame };
  delete copy.seq;
  delete copy.connId;
  return copy;
}

function stripCallBranchOrderingMetadata(branch) {
  if (!branch || typeof branch !== "object") return branch;
  const copy = { ...branch };
  delete copy.branchId;
  delete copy.startedAtOrder;
  delete copy.completedAtOrder;
  if (copy.outcome && typeof copy.outcome === "object") {
    const outCopy = { ...copy.outcome };
    delete outCopy.label;
    delete outCopy.delivery;
    copy.outcome = outCopy;
  }
  return copy;
}

export function applyOutcomeSetWindows(recording, scenario) {
  const cloned = JSON.parse(JSON.stringify(recording));
  const steps = Array.isArray(scenario?.steps) ? scenario.steps : [];
  const stepWindows = Array.isArray(cloned.stepWindows) ? cloned.stepWindows : [];

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (step?.type === "concurrent" && step?.orderMode === "outcome_set") {
      if (
        scenario?.id !== ALLOWED_OUTCOME_SET_SCENARIO ||
        i !== ALLOWED_OUTCOME_SET_STEP_INDEX
      ) {
        throw new Error(
          `orderMode: "outcome_set" is forbidden on ${scenario?.id}#step[${i}]; only ${ALLOWED_OUTCOME_SET_SCENARIO} step 1 (index 0) is permitted`,
        );
      }

      const win = stepWindows.find((w) => w.stepIndex === i);
      if (win) {
        // 1. Canonicalize call outcomes inside this step window (multiset sort, never drop or collapse)
        const [callStart, callEnd] = win.ranges?.calls || [0, 0];
        if (callEnd > callStart && Array.isArray(cloned.calls)) {
          for (let c = callStart; c < callEnd; c += 1) {
            const callRec = cloned.calls[c];
            if (callRec && Array.isArray(callRec.branches)) {
              const strippedBranches = callRec.branches.map(
                stripCallBranchOrderingMetadata,
              );
              strippedBranches.sort((a, b) =>
                canonicalJson(a).localeCompare(canonicalJson(b)),
              );
              callRec.branches = strippedBranches;
            }
          }
          const slice = cloned.calls.slice(callStart, callEnd);
          slice.sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)));
          cloned.calls.splice(callStart, callEnd - callStart, ...slice);
        }

        // 2. Canonicalize Postgres wire frames inside this step window (multiset sort, never drop or collapse)
        const [wireStart, wireEnd] = win.ranges?.postgresWire || [0, 0];
        if (
          wireEnd > wireStart &&
          cloned.postgres &&
          Array.isArray(cloned.postgres.wire)
        ) {
          const slice = cloned.postgres.wire
            .slice(wireStart, wireEnd)
            .map(stripWireOrderingMetadata);
          slice.sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)));
          cloned.postgres.wire.splice(wireStart, wireEnd - wireStart, ...slice);
        }

        // 3. Canonicalize log lines inside this step window (multiset sort, never drop or collapse)
        const [logStart, logEnd] = win.ranges?.logs || [0, 0];
        if (logEnd > logStart && Array.isArray(cloned.logs)) {
          const slice = cloned.logs.slice(logStart, logEnd);
          slice.sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)));
          cloned.logs.splice(logStart, logEnd - logStart, ...slice);
        }
      }
    }
  }

  delete cloned.stepWindows;
  return cloned;
}

function getChannelValue(recording, channel) {
  switch (channel) {
    case "calls":
      return recording?.calls ?? [];
    case "github":
      return recording?.github ?? [];
    case "model":
      return recording?.model ?? [];
    case "postgres.wire":
      return recording?.postgres?.wire ?? [];
    case "postgres.snapshot":
      return recording?.postgres?.snapshot ?? {};
    case "posthog":
      return recording?.posthog ?? [];
    case "collaborators":
      return recording?.collaborators ?? { subprocesses: [], rngDraws: [] };
    case "logs":
      return recording?.logs ?? [];
    default:
      return undefined;
  }
}

function diffValues(expected, actual, pathStr, channel, diffs, maxDiffs = 100) {
  if (diffs.length >= maxDiffs) return;

  if (Object.is(expected, actual)) {
    return;
  }

  if (
    expected === null ||
    actual === null ||
    typeof expected !== typeof actual ||
    Array.isArray(expected) !== Array.isArray(actual)
  ) {
    diffs.push({
      channel,
      path: pathStr,
      expected,
      actual,
      message: `Value mismatch at ${pathStr}`,
    });
    return;
  }

  if (Array.isArray(expected)) {
    if (expected.length !== actual.length) {
      diffs.push({
        channel,
        path: `${pathStr}.length`,
        expected: expected.length,
        actual: actual.length,
        message: `Array length mismatch at ${pathStr}: expected ${expected.length}, got ${actual.length}`,
      });
    }
    const minLen = Math.min(expected.length, actual.length);
    for (let i = 0; i < minLen; i += 1) {
      diffValues(expected[i], actual[i], `${pathStr}[${i}]`, channel, diffs, maxDiffs);
      if (diffs.length >= maxDiffs) return;
    }
    return;
  }

  if (typeof expected === "object") {
    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
    const sortedKeys = [...keys].sort();
    for (const key of sortedKeys) {
      const nextPath = pathStr ? `${pathStr}.${key}` : key;
      if (!(key in expected)) {
        diffs.push({
          channel,
          path: nextPath,
          expected: undefined,
          actual: actual[key],
          message: `Unexpected key at ${nextPath}`,
        });
      } else if (!(key in actual)) {
        diffs.push({
          channel,
          path: nextPath,
          expected: expected[key],
          actual: undefined,
          message: `Missing key at ${nextPath}`,
        });
      } else {
        diffValues(expected[key], actual[key], nextPath, channel, diffs, maxDiffs);
      }
      if (diffs.length >= maxDiffs) return;
    }
    return;
  }

  diffs.push({
    channel,
    path: pathStr,
    expected,
    actual,
    message: `Primitive mismatch at ${pathStr}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  });
}

export function diffRecordings(expectedRaw, actualRaw, options = {}) {
  const scenario = options.scenario || null;
  const maxDiffs = options.maxDiffs || 100;

  const expected = scenario
    ? applyOutcomeSetWindows(expectedRaw, scenario)
    : (() => {
        const c = JSON.parse(JSON.stringify(expectedRaw));
        delete c.stepWindows;
        return c;
      })();
  const actual = scenario
    ? applyOutcomeSetWindows(actualRaw, scenario)
    : (() => {
        const c = JSON.parse(JSON.stringify(actualRaw));
        delete c.stepWindows;
        return c;
      })();

  const diffs = [];
  const channelSummary = {};

  for (const channel of CHANNELS) {
    const expVal = getChannelValue(expected, channel);
    const actVal = getChannelValue(actual, channel);
    const channelDiffs = [];
    diffValues(expVal, actVal, channel, channel, channelDiffs, maxDiffs);
    channelSummary[channel] = {
      equal: channelDiffs.length === 0,
      diffCount: channelDiffs.length,
      expectedHash: crypto
        .createHash("sha256")
        .update(canonicalJson(expVal))
        .digest("hex"),
      actualHash: crypto
        .createHash("sha256")
        .update(canonicalJson(actVal))
        .digest("hex"),
    };
    diffs.push(...channelDiffs);
  }

  const expectedHash = computeRecordingHash(expected);
  const actualHash = computeRecordingHash(actual);

  return {
    equal: diffs.length === 0 && expectedHash === actualHash,
    expectedHash,
    actualHash,
    channelSummary,
    diffs,
  };
}

function matchesPattern(value, pattern) {
  if (pattern === undefined || pattern === null) return true;
  const str = String(value ?? "");
  if (pattern instanceof RegExp) return pattern.test(str);
  const patStr = String(pattern);
  try {
    if (
      patStr.startsWith("^") ||
      patStr.endsWith("$") ||
      patStr.includes(".*") ||
      patStr.includes("\\d") ||
      patStr.includes("[") ||
      patStr.includes("(")
    ) {
      return new RegExp(patStr).test(str);
    }
  } catch {
    // fallback to substring
  }
  return str.includes(patStr) || new RegExp(patStr).test(str);
}

function rowMatchesWhere(row, where) {
  if (!where || typeof where !== "object") return true;
  for (const [rawKey, expectedVal] of Object.entries(where)) {
    let actualVal = row[rawKey];
    if (actualVal === undefined) {
      if (rawKey === "work_type") actualVal = row.type;
      else if (rawKey === "type") actualVal = row.work_type;
      else if (rawKey === "scope_key") actualVal = row.resource_key;
      else if (rawKey === "resource_key") actualVal = row.scope_key;
      else if (rawKey === "error_code") actualVal = row.last_error;
    }
    if (expectedVal && typeof expectedVal === "object" && !Array.isArray(expectedVal)) {
      if ("contains" in expectedVal) {
        if (!String(actualVal ?? "").includes(String(expectedVal.contains))) {
          return false;
        }
        continue;
      }
      if ("notNull" in expectedVal) {
        if ((actualVal !== null && actualVal !== undefined) !== Boolean(expectedVal.notNull)) {
          return false;
        }
        continue;
      }
    }
    if (String(actualVal) !== String(expectedVal) && actualVal !== expectedVal) {
      return false;
    }
  }
  return true;
}

export function verifyReach(recording, scenario) {
  const reach = scenario?.reach;
  const failures = [];
  let totalAssertions = 0;

  if (!reach || typeof reach !== "object") {
    return {
      passed: false,
      totalAssertions: 0,
      failures: [
        {
          kind: "missing_reach_block",
          message: `Scenario ${scenario?.id || "unknown"} does not declare a reach block`,
        },
      ],
    };
  }

  // 1. webhookResponses
  if (Array.isArray(reach.webhookResponses)) {
    for (const item of reach.webhookResponses) {
      totalAssertions += 1;
      const allWebhookCalls = [];
      for (const c of recording.calls || []) {
        if (c.type === "webhook") allWebhookCalls.push(c);
        if (c.type === "concurrent" && Array.isArray(c.branches)) {
          for (const b of c.branches) {
            if (b.outcome) allWebhookCalls.push(b.outcome);
          }
        }
      }
      const matched = allWebhookCalls.filter((c) => {
        if (item.label && c.label !== item.label) return false;
        if (item.stepIndex !== undefined && c.stepIndex !== item.stepIndex) return false;
        if (item.status !== undefined && c.status !== item.status) return false;
        return true;
      });
      if (matched.length === 0) {
        failures.push({
          kind: "webhookResponses",
          assertion: item,
          message: `Expected webhookResponse matching ${JSON.stringify(item)}, found none`,
        });
      }
    }
  }

  // 2. httpCalls
  if (Array.isArray(reach.httpCalls)) {
    for (const item of reach.httpCalls) {
      totalAssertions += 1;
      const service = item.service || item.target || "github";
      const pool =
        service === "github"
          ? recording.github || []
          : service === "model"
            ? recording.model || []
            : service === "posthog"
              ? recording.posthog || []
              : [
                  ...(recording.github || []),
                  ...(recording.model || []),
                  ...(recording.posthog || []),
                ];
      const matched = pool.filter((req) => {
        if (item.method && String(req.method).toUpperCase() !== String(item.method).toUpperCase()) {
          return false;
        }
        const pat = item.pathPattern || item.path;
        if (pat && !matchesPattern(req.path, pat)) {
          return false;
        }
        if (item.status !== undefined && req.status !== item.status) {
          return false;
        }
        return true;
      });
      const minCount = item.minCount ?? (item.exactCount !== undefined ? item.exactCount : 1);
      if (matched.length < minCount) {
        failures.push({
          kind: "httpCalls",
          assertion: item,
          actualCount: matched.length,
          message: `Expected at least ${minCount} httpCalls matching ${JSON.stringify(item)}, got ${matched.length}`,
        });
      }
      if (item.exactCount !== undefined && matched.length !== item.exactCount) {
        failures.push({
          kind: "httpCalls",
          assertion: item,
          actualCount: matched.length,
          message: `Expected exactly ${item.exactCount} httpCalls matching ${JSON.stringify(item)}, got ${matched.length}`,
        });
      }
      if (item.maxCount !== undefined && matched.length > item.maxCount) {
        failures.push({
          kind: "httpCalls",
          assertion: item,
          actualCount: matched.length,
          message: `Expected at most ${item.maxCount} httpCalls matching ${JSON.stringify(item)}, got ${matched.length}`,
        });
      }
    }
  }

  // 3. sqlQueries
  if (Array.isArray(reach.sqlQueries)) {
    const wireFrames = recording.postgres?.wire || [];
    for (const item of reach.sqlQueries) {
      totalAssertions += 1;
      const pat = typeof item === "string" ? item : item.pattern || item.sql || item.command;
      const minCount = typeof item === "object" && item.minCount !== undefined ? item.minCount : 1;
      const matched = wireFrames.filter(
        (f) => f.sql && matchesPattern(f.sql, pat),
      );
      if (matched.length < minCount) {
        failures.push({
          kind: "sqlQueries",
          assertion: item,
          actualCount: matched.length,
          message: `Expected at least ${minCount} sqlQueries matching ${JSON.stringify(pat)}, got ${matched.length}`,
        });
      }
    }
  }

  // 4. gitCalls / gitOps
  const gitAssertions = [
    ...(Array.isArray(reach.gitCalls) ? reach.gitCalls : []),
    ...(Array.isArray(reach.gitOps) ? reach.gitOps : []),
  ];
  for (const item of gitAssertions) {
    totalAssertions += 1;
    const subprocs = (recording.collaborators?.subprocesses || []).filter(
      (s) => s.tool === "git",
    );
    const gitHttp = (recording.github || []).filter((g) => g.kind === "git_smart_http");
    const minCount = typeof item === "object" && item.minCount !== undefined ? item.minCount : 1;
    const matchedSub = subprocs.filter((s) => {
      if (typeof item === "string") {
        return (s.args || []).some((a) => matchesPattern(a, item));
      }
      if (Array.isArray(item.argsContain)) {
        return item.argsContain.every((needle) =>
          (s.args || []).some((a) => matchesPattern(a, needle)),
        );
      }
      if (item.command || item.op) {
        return (s.args || []).some((a) => matchesPattern(a, item.command || item.op));
      }
      return true;
    });
    const matchedHttp = gitHttp.filter((g) => {
      const needle =
        typeof item === "string"
          ? item
          : item.command || item.op || (item.argsContain && item.argsContain[0]);
      if (!needle) return true;
      return matchesPattern(g.path, needle) || matchesPattern(g.service, needle);
    });
    const totalMatched = matchedSub.length + matchedHttp.length;
    if (totalMatched < minCount) {
      failures.push({
        kind: "gitCalls",
        assertion: item,
        actualCount: totalMatched,
        message: `Expected at least ${minCount} gitCalls matching ${JSON.stringify(item)}, got ${totalMatched}`,
      });
    }
  }

  // 5. logs / logEvents
  const logAssertions = [
    ...(Array.isArray(reach.logs) ? reach.logs : []),
    ...(Array.isArray(reach.logEvents) ? reach.logEvents : []),
  ];
  for (const item of logAssertions) {
    totalAssertions += 1;
    const eventName = typeof item === "string" ? item : item.event;
    const minCount = typeof item === "object" && item.minCount !== undefined ? item.minCount : 1;
    const matched = (recording.logs || []).filter((l) => {
      if (eventName && l.event !== eventName && !matchesPattern(l.raw || "", eventName)) {
        return false;
      }
      if (typeof item === "object" && item.level && l.level !== item.level) {
        return false;
      }
      if (typeof item === "object" && item.role && l.role !== item.role) {
        return false;
      }
      if (typeof item === "object" && item.where && !rowMatchesWhere(l, item.where)) {
        return false;
      }
      return true;
    });
    if (matched.length < minCount) {
      failures.push({
        kind: "logs",
        assertion: item,
        actualCount: matched.length,
        message: `Expected at least ${minCount} logs matching ${JSON.stringify(item)}, got ${matched.length}`,
      });
    }
    if (typeof item === "object" && item.exactCount !== undefined && matched.length !== item.exactCount) {
      failures.push({
        kind: "logs",
        assertion: item,
        actualCount: matched.length,
        message: `Expected exactly ${item.exactCount} logs matching ${JSON.stringify(item)}, got ${matched.length}`,
      });
    }
  }

  // 6. jobQueues
  if (Array.isArray(reach.jobQueues)) {
    const jobs = recording.postgres?.snapshot?.pgboss?.job || [];
    for (const item of reach.jobQueues) {
      totalAssertions += 1;
      const queueName = typeof item === "string" ? item : item.name || item.queue;
      const minCount = typeof item === "object" && item.minCount !== undefined ? item.minCount : 1;
      const matched = jobs.filter((j) => matchesPattern(j.name, queueName));
      if (matched.length < minCount) {
        failures.push({
          kind: "jobQueues",
          assertion: item,
          actualCount: matched.length,
          message: `Expected at least ${minCount} pgboss jobs in queue ${queueName}, got ${matched.length}`,
        });
      }
    }
  }

  // 7. terminalWorkStatuses
  if (Array.isArray(reach.terminalWorkStatuses)) {
    const items = recording.postgres?.snapshot?.public?.agent_work_items || [];
    for (const item of reach.terminalWorkStatuses) {
      totalAssertions += 1;
      const status = typeof item === "string" ? item : item.status;
      const minCount = typeof item === "object" && item.minCount !== undefined ? item.minCount : 1;
      const matched = items.filter((row) => {
        if (status && row.status !== status) return false;
        const wt = typeof item === "object" ? item.workType || item.type : undefined;
        if (wt && row.type !== wt && row.work_type !== wt) return false;
        return true;
      });
      if (matched.length < minCount) {
        failures.push({
          kind: "terminalWorkStatuses",
          assertion: item,
          actualCount: matched.length,
          message: `Expected at least ${minCount} agent_work_items with terminal status ${JSON.stringify(item)}, got ${matched.length}`,
        });
      }
    }
  }

  // 8. dbRows
  if (Array.isArray(reach.dbRows)) {
    const pubTables = recording.postgres?.snapshot?.public || {};
    const bossTables = recording.postgres?.snapshot?.pgboss || {};
    for (const item of reach.dbRows) {
      totalAssertions += 1;
      const tableName = String(item.table || "").replace(/^(public|pgboss)\./, "");
      const rows =
        pubTables[tableName] ||
        bossTables[tableName] ||
        [];
      const matched = rows.filter((r) => rowMatchesWhere(r, item.where));
      const minCount = item.minCount ?? (item.exactCount !== undefined ? item.exactCount : 1);
      if (matched.length < minCount) {
        failures.push({
          kind: "dbRows",
          assertion: item,
          actualCount: matched.length,
          message: `Expected at least ${minCount} rows in ${item.table} matching ${JSON.stringify(item.where || {})}, got ${matched.length}`,
        });
      }
      if (item.exactCount !== undefined && matched.length !== item.exactCount) {
        failures.push({
          kind: "dbRows",
          assertion: item,
          actualCount: matched.length,
          message: `Expected exactly ${item.exactCount} rows in ${item.table} matching ${JSON.stringify(item.where || {})}, got ${matched.length}`,
        });
      }
      if (item.maxCount !== undefined && matched.length > item.maxCount) {
        failures.push({
          kind: "dbRows",
          assertion: item,
          actualCount: matched.length,
          message: `Expected at most ${item.maxCount} rows in ${item.table} matching ${JSON.stringify(item.where || {})}, got ${matched.length}`,
        });
      }
    }
  }

  if (totalAssertions === 0) {
    failures.push({
      kind: "empty_reach_block",
      message: `Scenario ${scenario?.id || "unknown"} reach block contains 0 assertions`,
    });
  }

  return {
    passed: failures.length === 0,
    totalAssertions,
    failures,
  };
}

export function runPlantedSkipStepReachProof(recording, scenario) {
  const truncated = JSON.parse(JSON.stringify(recording));
  // Simulate skipping the final step / execution by dropping recorded webhook calls, outbound HTTP calls, and work items
  truncated.calls = [];
  truncated.github = [];
  truncated.model = [];
  if (truncated.postgres?.snapshot?.public) {
    truncated.postgres.snapshot.public = {};
  }
  return verifyReach(truncated, scenario);
}

export function runOutcomeSetProofs() {
  const mockScenario = {
    id: ALLOWED_OUTCOME_SET_SCENARIO,
    steps: [
      {
        type: "concurrent",
        label: "race 1: two simultaneous identical X-GitHub-Delivery webhooks",
        orderMode: "outcome_set",
        branches: [{ id: "dup-a" }, { id: "dup-b" }],
      },
    ],
  };

  function makeRaceRecording(branchOrderReversed = false) {
    const branchWinner = {
      branchId: branchOrderReversed ? "dup-b" : "dup-a",
      outcome: {
        type: "webhook",
        status: 202,
        body: { accepted: true, deduped: false },
      },
    };
    const branchLoser = {
      branchId: branchOrderReversed ? "dup-a" : "dup-b",
      outcome: {
        type: "webhook",
        status: 200,
        body: { accepted: true, deduped: true },
      },
    };
    const query1 = {
      seq: 1,
      connId: 1,
      direction: "F",
      msgType: "Parse",
      sql: "INSERT INTO webhook_events (id, dedupe_key) VALUES ($1, $2)",
    };
    const query2 = {
      seq: 2,
      connId: 2,
      direction: "F",
      msgType: "Parse",
      sql: "INSERT INTO webhook_delivery_duplicates (id, dedupe_key) VALUES ($1, $2)",
    };
    const log1 = {
      role: "web",
      level: "info",
      event: "agent_work_enqueued",
      deliveryId: "91000000-0000-4000-8000-000000000001",
    };
    const log2 = {
      role: "web",
      level: "info",
      event: "deduped_delivery",
      deliveryId: "91000000-0000-4000-8000-000000000001",
    };

    return {
      schemaVersion: 1,
      scenarioId: ALLOWED_OUTCOME_SET_SCENARIO,
      stepWindows: [
        {
          stepIndex: 0,
          orderMode: "outcome_set",
          ranges: {
            calls: [0, 1],
            postgresWire: [0, 2],
            logs: [0, 2],
          },
        },
      ],
      calls: [
        {
          stepIndex: 0,
          type: "concurrent",
          orderMode: "outcome_set",
          branches: branchOrderReversed
            ? [branchLoser, branchWinner]
            : [branchWinner, branchLoser],
        },
      ],
      github: [],
      model: [],
      postgres: {
        wire: branchOrderReversed ? [query2, query1] : [query1, query2],
        snapshot: { public: {}, pgboss: {} },
      },
      posthog: [],
      collaborators: { subprocesses: [], rngDraws: [] },
      logs: branchOrderReversed ? [log2, log1] : [log1, log2],
    };
  }

  const run1 = makeRaceRecording(false);
  const run2 = makeRaceRecording(true);
  const reorderedDiff = diffRecordings(run1, run2, { scenario: mockScenario });

  // Proof 1: Planted wrong outcome in the multiset fails the diff
  const plantedWrongOutcome = makeRaceRecording(true);
  plantedWrongOutcome.calls[0].branches[0].outcome.status = 500;
  const wrongOutcomeDiff = diffRecordings(run1, plantedWrongOutcome, {
    scenario: mockScenario,
  });

  // Proof 2: Planted extra or missing query inside the window fails the diff
  const plantedExtraQuery = makeRaceRecording(true);
  plantedExtraQuery.postgres.wire.push({
    seq: 3,
    connId: 2,
    direction: "F",
    msgType: "Query",
    sql: "SELECT 1 -- planted extra query inside outcome_set window",
  });
  plantedExtraQuery.stepWindows[0].ranges.postgresWire = [0, 3];
  const extraQueryDiff = diffRecordings(run1, plantedExtraQuery, {
    scenario: mockScenario,
  });

  const plantedMissingQuery = makeRaceRecording(true);
  plantedMissingQuery.postgres.wire.pop();
  plantedMissingQuery.stepWindows[0].ranges.postgresWire = [0, 1];
  const missingQueryDiff = diffRecordings(run1, plantedMissingQuery, {
    scenario: mockScenario,
  });

  return {
    reorderedWindowEqual: reorderedDiff.equal,
    proofWrongOutcomeFails: {
      failedAsExpected: !wrongOutcomeDiff.equal,
      firstDiff: wrongOutcomeDiff.diffs[0] || null,
    },
    proofExtraQueryFails: {
      failedAsExpected: !extraQueryDiff.equal,
      firstDiff: extraQueryDiff.diffs[0] || null,
    },
    proofMissingQueryFails: {
      failedAsExpected: !missingQueryDiff.equal,
      firstDiff: missingQueryDiff.diffs[0] || null,
    },
  };
}
