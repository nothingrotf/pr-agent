export const MASK_DEFINITIONS = [
  {
    id: "M1",
    name: "ephemeral_loopback_ports",
    channel: "logs, calls, collaborators.subprocesses",
    fieldPattern: "logs[*].port (on server_started / agent_worker_started) and 127.0.0.1:<allocated_port>",
    reason:
      "Each scenario run binds web, worker, pg-proxy, and fake servers on OS-assigned ephemeral loopback ports (listen(0)) to avoid port collisions across runs.",
    replacement: "<WEB_PORT>, <WORKER_PORT>, 127.0.0.1:<SERVICE_PORT>",
  },
  {
    id: "M2",
    name: "git_real_sha_to_alias",
    channel: "collaborators.subprocesses, github, logs, postgres.snapshot",
    fieldPattern: "40-hex materialized Git commit SHA in context.shaMap.realToAlias",
    reason:
      "Scenarios declare synthetic 40-hex commit SHAs (e.g. 1111...1111) while Git computes SHA-1 over commit objects when materializing bare repositories.",
    replacement: "<SCENARIO_ALIAS_SHA>",
  },
  {
    id: "M3",
    name: "per_run_temp_dir_prefix",
    channel: "collaborators.subprocesses, logs",
    fieldPattern: "Exact per-run temp directory prefix context.runTmpDir",
    reason:
      "Each scenario run uses an isolated directory under /tmp so workspace clones and askpass scripts never collide across runs.",
    replacement: "<PARITY_RUN_TMP>",
  },
];

export function normalizeRecording(rawRecording, context = {}) {
  const ports = context.ports || {};
  const realToAlias = (context.shaMap && context.shaMap.realToAlias) || {};
  const runTmpDir = context.runTmpDir || "";
  const dbName = context.dbName || "";

  const stats = {
    M1: { count: 0, samples: [] },
    M2: { count: 0, samples: [] },
    M3: { count: 0, samples: [] },
  };

  const portReplacements = [];
  if (ports.web) portReplacements.push([String(ports.web), "<WEB_PORT>"]);
  if (ports.worker) portReplacements.push([String(ports.worker), "<WORKER_PORT>"]);
  if (ports.pgProxy) portReplacements.push([String(ports.pgProxy), "<PG_PROXY_PORT>"]);
  if (ports.github) portReplacements.push([String(ports.github), "<GITHUB_FAKE_PORT>"]);
  if (ports.model) portReplacements.push([String(ports.model), "<MODEL_FAKE_PORT>"]);
  if (ports.posthog) portReplacements.push([String(ports.posthog), "<POSTHOG_FAKE_PORT>"]);
  if (ports.router) portReplacements.push([String(ports.router), "<FAKE_ROUTER_PORT>"]);

  const realShaEntries = Object.entries(realToAlias).filter(
    ([real, alias]) => real && alias && real !== alias,
  );

  function recordMaskHit(maskId, pathStr, before, after) {
    const entry = stats[maskId];
    if (!entry) return;
    entry.count += 1;
    if (entry.samples.length < 5) {
      entry.samples.push({ path: pathStr, before, after });
    }
  }

  function normalizeString(str, pathStr) {
    let out = str;

    if (runTmpDir && out.includes(runTmpDir)) {
      const next = out.split(runTmpDir).join("<PARITY_RUN_TMP>");
      if (next !== out) {
        recordMaskHit("M3", pathStr, out, next);
        out = next;
      }
    }

    for (const [portStr, token] of portReplacements) {
      for (const host of ["127.0.0.1", "localhost"]) {
        const needle = `${host}:${portStr}`;
        if (out.includes(needle)) {
          const next = out.split(needle).join(`${host}:${token}`);
          if (next !== out) {
            recordMaskHit("M1", pathStr, out, next);
            out = next;
          }
        }
      }
    }

    for (const [realSha, aliasSha] of realShaEntries) {
      if (out.includes(realSha)) {
        const next = out.split(realSha).join(aliasSha);
        if (next !== out) {
          recordMaskHit("M2", pathStr, out, next);
          out = next;
        }
      }
    }

    if (dbName && out.includes(dbName)) {
      out = out.split(dbName).join("<PARITY_DB>");
    }

    return out;
  }

  function visit(node, pathStr, parentObj) {
    if (typeof node === "string") {
      return normalizeString(node, pathStr);
    }
    if (typeof node === "number") {
      if (
        parentObj &&
        (parentObj.event === "server_started" || parentObj.event === "agent_worker_started") &&
        pathStr.endsWith(".port")
      ) {
        if (ports.web && node === Number(ports.web)) {
          recordMaskHit("M1", pathStr, node, "<WEB_PORT>");
          return "<WEB_PORT>";
        }
        if (ports.worker && node === Number(ports.worker)) {
          recordMaskHit("M1", pathStr, node, "<WORKER_PORT>");
          return "<WORKER_PORT>";
        }
      }
      return node;
    }
    if (Array.isArray(node)) {
      return node.map((item, idx) => visit(item, `${pathStr}[${idx}]`, node));
    }
    if (node && typeof node === "object") {
      const result = {};
      for (const key of Object.keys(node)) {
        result[key] = visit(node[key], pathStr ? `${pathStr}.${key}` : key, node);
      }
      return result;
    }
    return node;
  }

  const normalized = visit(rawRecording, "", null);
  return {
    recording: normalized,
    appliedMasks: stats,
  };
}

export function runMaskProofs(diffFn) {
  const baseContextA = {
    ports: {
      web: 41001,
      worker: 41002,
      pgProxy: 41003,
      github: 41004,
      model: 41005,
      posthog: 41006,
      router: 41007,
    },
    shaMap: {
      realToAlias: {
        "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3":
          "2222222222222222222222222222222222222222",
      },
    },
    runTmpDir: "/tmp/parity-run-aaa111",
    dbName: "pr_agent_parity_1",
  };

  const baseContextB = {
    ports: {
      web: 52001,
      worker: 52002,
      pgProxy: 52003,
      github: 52004,
      model: 52005,
      posthog: 52006,
      router: 52007,
    },
    shaMap: {
      realToAlias: {
        "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3":
          "2222222222222222222222222222222222222222",
      },
    },
    runTmpDir: "/tmp/parity-run-bbb222",
    dbName: "pr_agent_parity_2",
  };

  function makeRawSample(ctx) {
    return {
      schemaVersion: 1,
      scenarioId: "_smoke/mask-proof",
      calls: [
        {
          stepIndex: 0,
          label: "web health check",
          type: "probe",
          target: `http://127.0.0.1:${ctx.ports.web}/health`,
          method: "GET",
          path: "/health",
          status: 200,
          body: "ok",
        },
      ],
      github: [],
      model: [],
      postgres: {
        wire: [],
        snapshot: { public: {}, pgboss: {} },
      },
      posthog: [],
      collaborators: {
        subprocesses: [
          {
            seq: 1,
            role: "worker",
            tool: "git",
            cwd: `${ctx.runTmpDir}/workspace-acme-demo-1`,
            args: ["rev-parse", "HEAD"],
            exitCode: 0,
            stdout: "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3\n",
            stderr: "",
          },
        ],
        rngDraws: [],
      },
      logs: [
        {
          role: "web",
          stream: "stdout",
          level: "info",
          event: "server_started",
          port: ctx.ports.web,
          timestamp: "2026-01-15T12:00:00.000Z",
        },
      ],
    };
  }

  const rawA = makeRawSample(baseContextA);
  const rawB = makeRawSample(baseContextB);
  const normA = normalizeRecording(rawA, baseContextA).recording;
  const normB = normalizeRecording(rawB, baseContextB).recording;
  const controlDiff = diffFn(normA, normB);

  // Proof for M1: ephemeral port changes are masked, but a planted wrong value in the SAME record (logs[0].event or calls[0].status) fails the diff
  const rawBM1Planted = makeRawSample(baseContextB);
  rawBM1Planted.logs[0].event = "server_started_PLANTED_MUTATION";
  const normBM1Planted = normalizeRecording(rawBM1Planted, baseContextB).recording;
  const m1ProofDiff = diffFn(normA, normBM1Planted);

  // Proof for M2: materialized Git SHA is masked to scenario alias, but a planted wrong SHA or exitCode in the SAME subprocess record fails the diff
  const rawBM2Planted = makeRawSample(baseContextB);
  rawBM2Planted.collaborators.subprocesses[0].stdout =
    "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef\n";
  const normBM2Planted = normalizeRecording(rawBM2Planted, baseContextB).recording;
  const m2ProofDiff = diffFn(normA, normBM2Planted);

  // Proof for M3: per-run temp directory prefix is masked, but a planted wrong workspace directory name inside that prefix in the SAME record fails the diff
  const rawBM3Planted = makeRawSample(baseContextB);
  rawBM3Planted.collaborators.subprocesses[0].cwd = `${baseContextB.runTmpDir}/workspace-WRONG-REPO-999`;
  const normBM3Planted = normalizeRecording(rawBM3Planted, baseContextB).recording;
  const m3ProofDiff = diffFn(normA, normBM3Planted);

  return {
    controlEqual: controlDiff.equal,
    proofs: [
      {
        maskId: "M1",
        name: "ephemeral_loopback_ports",
        recordPath: "logs[0]",
        maskedField: "logs[0].port (41001 vs 52001 -> <WEB_PORT>)",
        plantedField: 'logs[0].event ("server_started" -> "server_started_PLANTED_MUTATION")',
        failedAsExpected: !m1ProofDiff.equal,
        firstDiff: m1ProofDiff.diffs[0] || null,
      },
      {
        maskId: "M2",
        name: "git_real_sha_to_alias",
        recordPath: "collaborators.subprocesses[0]",
        maskedField:
          "collaborators.subprocesses[0].stdout (a94a8fe5... -> 22222222...)",
        plantedField:
          'collaborators.subprocesses[0].stdout ("a94a8fe5..." -> "deadbeef...")',
        failedAsExpected: !m2ProofDiff.equal,
        firstDiff: m2ProofDiff.diffs[0] || null,
      },
      {
        maskId: "M3",
        name: "per_run_temp_dir_prefix",
        recordPath: "collaborators.subprocesses[0]",
        maskedField:
          "collaborators.subprocesses[0].cwd (/tmp/parity-run-aaa111/... vs /tmp/parity-run-bbb222/... -> <PARITY_RUN_TMP>/...)",
        plantedField:
          'collaborators.subprocesses[0].cwd ("<PARITY_RUN_TMP>/workspace-acme-demo-1" -> "<PARITY_RUN_TMP>/workspace-WRONG-REPO-999")',
        failedAsExpected: !m3ProofDiff.equal,
        firstDiff: m3ProofDiff.diffs[0] || null,
      },
    ],
  };
}
