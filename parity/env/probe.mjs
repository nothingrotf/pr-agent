#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  BASELINE_COMMIT,
  BASELINE_WORKTREE_DIR,
  ensureBaselineWorktree,
} from "./prepare-baseline-worktree.mjs";

export const CERTS_DIR = process.env.PARITY_CERTS_DIR || "/tmp/parity-certs";

export function ensureCertsAndKeys(certsDir = CERTS_DIR) {
  fs.mkdirSync(certsDir, { recursive: true });
  const caKeyPath = path.join(certsDir, "ca-key.pem");
  const caCertPath = path.join(certsDir, "ca-cert.pem");
  const serverKeyPath = path.join(certsDir, "server-key.pem");
  const serverCertPath = path.join(certsDir, "server-cert.pem");
  const githubAppKeyPath = path.join(certsDir, "github-app-private-key.pem");

  if (
    !fs.existsSync(caCertPath) ||
    !fs.existsSync(serverCertPath) ||
    !fs.existsSync(serverKeyPath)
  ) {
    const extConfPath = path.join(certsDir, "openssl-ext.cnf");
    fs.writeFileSync(
      extConfPath,
      [
        "[req]",
        "distinguished_name = req_distinguished_name",
        "x509_extensions = v3_ca",
        "prompt = no",
        "[req_distinguished_name]",
        "CN = Parity Harness Root CA",
        "[v3_ca]",
        "basicConstraints = critical,CA:TRUE",
        "keyUsage = critical,keyCertSign,cRLSign",
        "subjectKeyIdentifier = hash",
        "[v3_leaf]",
        "basicConstraints = CA:FALSE",
        "keyUsage = critical,digitalSignature,keyEncipherment",
        "extendedKeyUsage = serverAuth",
        "subjectAltName = @alt_names",
        "[alt_names]",
        "DNS.1 = api.github.com",
        "DNS.2 = github.com",
        "DNS.3 = api.openai.com",
        "DNS.4 = api.anthropic.com",
        "DNS.5 = us.i.posthog.com",
        "DNS.6 = localhost",
        "IP.1 = 127.0.0.1",
        "IP.2 = 127.0.0.2",
        "",
      ].join("\n"),
    );

    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        caKeyPath,
        "-out",
        caCertPath,
        "-days",
        "3650",
        "-config",
        extConfPath,
        "-extensions",
        "v3_ca",
      ],
      { stdio: "pipe" },
    );

    const csrPath = path.join(certsDir, "server.csr");
    execFileSync(
      "openssl",
      [
        "req",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        serverKeyPath,
        "-out",
        csrPath,
        "-subj",
        "/CN=api.github.com",
      ],
      { stdio: "pipe" },
    );

    execFileSync(
      "openssl",
      [
        "x509",
        "-req",
        "-in",
        csrPath,
        "-CA",
        caCertPath,
        "-CAkey",
        caKeyPath,
        "-CAcreateserial",
        "-out",
        serverCertPath,
        "-days",
        "3650",
        "-extfile",
        extConfPath,
        "-extensions",
        "v3_leaf",
      ],
      { stdio: "pipe" },
    );
  }

  if (!fs.existsSync(githubAppKeyPath)) {
    const { privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    fs.writeFileSync(githubAppKeyPath, privateKey, { mode: 0o600 });
  }

  return {
    caCertPath,
    serverCertPath,
    serverKeyPath,
    githubAppKeyPath,
    githubAppPrivateKeyPem: fs.readFileSync(githubAppKeyPath, "utf8"),
  };
}

export function runEnvironmentProbe({
  forceFailure = false,
  worktreeDir = BASELINE_WORKTREE_DIR,
} = {}) {
  const checks = [];
  const failReasons = [];

  if (forceFailure || process.env.PARITY_FORCE_PROBE_FAILURE === "1") {
    const reason =
      process.env.PARITY_FORCE_PROBE_FAILURE_REASON || "forced_probe_failure_injected";
    checks.push({
      name: "forced_failure_gate",
      ok: false,
      detail: reason,
    });
    failReasons.push(reason);
  }

  // 1. Node version >= 24
  const nodeVersion = process.versions.node;
  const major = Number.parseInt(nodeVersion.split(".")[0], 10);
  const nodeOk = Number.isFinite(major) && major >= 24;
  checks.push({ name: "node_version", ok: nodeOk, detail: `v${nodeVersion}` });
  if (!nodeOk) failReasons.push(`Node >= 24 required, found v${nodeVersion}`);

  // 2. Git binary
  try {
    const gitVer = execFileSync("git", ["--version"], { encoding: "utf8" }).trim();
    checks.push({ name: "git_binary", ok: true, detail: gitVer });
  } catch (err) {
    checks.push({ name: "git_binary", ok: false, detail: String(err.message || err) });
    failReasons.push("git binary unavailable");
  }

  // 3. OpenSSL & Certs
  let certs = null;
  try {
    certs = ensureCertsAndKeys();
    checks.push({
      name: "tls_certs_and_keys",
      ok: true,
      detail: certs.caCertPath,
    });
  } catch (err) {
    checks.push({ name: "tls_certs_and_keys", ok: false, detail: String(err.message || err) });
    failReasons.push(`TLS certificate provisioning failed: ${err.message || err}`);
  }

  // 4. PostgreSQL 16 connectivity (auto-start service if needed)
  const pgHost = process.env.PARITY_PG_HOST || "127.0.0.1";
  const pgPort = process.env.PARITY_PG_PORT || "5432";
  const pgUser = process.env.PARITY_PG_USER || "pr_agent";
  const pgPassword = process.env.PARITY_PG_PASSWORD || "pr_agent";
  const queryPgVersion = () =>
    execFileSync(
      "psql",
      ["-h", pgHost, "-p", pgPort, "-U", pgUser, "-d", "postgres", "-tAc", "SHOW server_version;"],
      {
        encoding: "utf8",
        env: { ...process.env, PGPASSWORD: pgPassword },
        stdio: ["ignore", "pipe", "pipe"],
      },
    ).trim();

  try {
    let pgVer;
    try {
      pgVer = queryPgVersion();
    } catch {
      execFileSync("sudo", ["service", "postgresql", "start"], { stdio: "pipe" });
      execFileSync(
        "sudo",
        [
          "-u",
          "postgres",
          "psql",
          "-c",
          `DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${pgUser}') THEN CREATE ROLE ${pgUser} WITH SUPERUSER LOGIN PASSWORD '${pgPassword}'; END IF; END $$;`,
        ],
        { stdio: "pipe" },
      );
      pgVer = queryPgVersion();
    }
    const pgOk = pgVer.startsWith("16.");
    checks.push({ name: "postgres_16", ok: pgOk, detail: pgVer });
    if (!pgOk) failReasons.push(`PostgreSQL 16 required, found ${pgVer}`);
  } catch (err) {
    checks.push({ name: "postgres_16", ok: false, detail: String(err.message || err) });
    failReasons.push(`PostgreSQL connectivity check failed: ${err.message || err}`);
  }

  // 5. Baseline worktree pinned to exact SHA
  let worktreeInfo = null;
  try {
    worktreeInfo = ensureBaselineWorktree({ worktreeDir });
    const shaOk = worktreeInfo.commit === BASELINE_COMMIT && worktreeInfo.clean;
    checks.push({
      name: "baseline_worktree_pin",
      ok: shaOk,
      detail: `${worktreeInfo.worktreeDir}@${worktreeInfo.commit}`,
    });
    if (!shaOk) {
      failReasons.push(`Baseline worktree invalid: ${JSON.stringify(worktreeInfo)}`);
    }
  } catch (err) {
    checks.push({
      name: "baseline_worktree_pin",
      ok: false,
      detail: String(err.message || err),
    });
    failReasons.push(`Baseline worktree check failed: ${err.message || err}`);
  }

  const ok = failReasons.length === 0;
  return {
    ok,
    discarded: !ok,
    status: ok ? "passed" : "discarded_invalid_environment",
    baselineCommit: BASELINE_COMMIT,
    worktreeDir: worktreeInfo?.worktreeDir ?? worktreeDir,
    certsDir: CERTS_DIR,
    checks,
    failReasons,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const forceFailure = process.argv.includes("--force-probe-failure");
  const report = runEnvironmentProbe({ forceFailure });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(report.ok ? 0 : 2);
}
