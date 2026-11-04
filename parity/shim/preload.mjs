import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { createRequire, syncBuiltinESMExports } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import perfHooks from "node:perf_hooks";
import timers from "node:timers";
import tls from "node:tls";

const require = createRequire(import.meta.url);
const cjsCrypto = require("node:crypto");
const cjsOs = require("node:os");
const cjsPerfHooks = require("node:perf_hooks");
const cjsTimers = require("node:timers");

const rawSetTimeout = globalThis.setTimeout.bind(globalThis);
const rawClearTimeout = globalThis.clearTimeout.bind(globalThis);
const rawSetInterval = globalThis.setInterval.bind(globalThis);
const rawClearInterval = globalThis.clearInterval.bind(globalThis);
const RawDate = globalThis.Date;

const ROLE = process.env.ROLE || "web";
const RNG_SEED = process.env.PARITY_RNG_SEED || "parity-default-seed";
const CLOCK_FILE = process.env.PARITY_CLOCK_FILE || "";
const WAKE_WORKERS_FILE = process.env.PARITY_WAKE_WORKERS_FILE || "";
const RNG_LOG_DIR = process.env.PARITY_RNG_LOG_DIR || "";
const FAKE_ROUTER_PORT = Number.parseInt(process.env.PARITY_FAKE_ROUTER_PORT || "0", 10);
const INITIAL_TIME_MS = Number.parseInt(
  process.env.PARITY_INITIAL_TIME_MS || "1768478400000",
  10,
);

let fallbackClockMs = Number.isFinite(INITIAL_TIME_MS) ? INITIAL_TIME_MS : 1768478400000;

export function readVirtualClockMs() {
  if (CLOCK_FILE) {
    try {
      const raw = fs.readFileSync(CLOCK_FILE, "utf8").trim();
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed)) {
        fallbackClockMs = parsed;
        return parsed;
      }
    } catch {
      // fall back to cached value
    }
  }
  return fallbackClockMs;
}

export function writeVirtualClockMs(nextMs) {
  const clamped = Math.max(fallbackClockMs, Math.floor(nextMs));
  fallbackClockMs = clamped;
  if (CLOCK_FILE) {
    try {
      fs.writeFileSync(CLOCK_FILE, String(clamped));
    } catch {
      // ignore
    }
  }
  return clamped;
}

// 1. OS & Process Identity Determinism
const FIXED_HOSTNAME = "parity-host";
const FIXED_PID = ROLE === "worker" ? 20002 : 20001;

cjsOs.hostname = () => FIXED_HOSTNAME;
os.hostname = () => FIXED_HOSTNAME;
try {
  Object.defineProperty(process, "pid", {
    value: FIXED_PID,
    writable: false,
    configurable: true,
  });
} catch {
  // ignore
}

// 2. Virtual Clock (Date, performance.now, process.hrtime)
class VirtualDate extends RawDate {
  constructor(...args) {
    if (args.length === 0) {
      super(readVirtualClockMs());
    } else {
      super(...args);
    }
  }

  static now() {
    return readVirtualClockMs();
  }

  static parse(str) {
    return RawDate.parse(str);
  }

  static UTC(...args) {
    return RawDate.UTC(...args);
  }
}

Object.defineProperty(VirtualDate, "name", { value: "Date" });
globalThis.Date = VirtualDate;

const virtualPerfNow = () => Math.max(0, readVirtualClockMs() - INITIAL_TIME_MS);
try {
  globalThis.performance.now = virtualPerfNow;
} catch {
  // ignore
}
try {
  cjsPerfHooks.performance.now = virtualPerfNow;
  perfHooks.performance.now = virtualPerfNow;
} catch {
  // ignore
}

const origHrtime = process.hrtime;
function virtualHrtime(prev) {
  const elapsedMs = virtualPerfNow();
  let sec = Math.floor(elapsedMs / 1000);
  let nsec = Math.floor((elapsedMs % 1000) * 1_000_000);
  if (Array.isArray(prev) && prev.length === 2) {
    sec -= prev[0];
    nsec -= prev[1];
    if (nsec < 0) {
      sec -= 1;
      nsec += 1_000_000_000;
    }
  }
  return [sec, nsec];
}
virtualHrtime.bigint = () => BigInt(Math.floor(virtualPerfNow())) * 1_000_000n;
try {
  process.hrtime = virtualHrtime;
} catch {
  void origHrtime;
}

// 3. Seeded Non-Constant DRBG + Collaborator RNG Draw Recorder
const sourceCounters = new Map();
let globalDrawSeq = 0;

function extractCallerSite() {
  const stack = new Error().stack || "";
  const lines = stack.split("\n").slice(2);
  for (const line of lines) {
    if (
      line.includes("parity/shim/preload.mjs") ||
      line.includes("node:internal") ||
      line.includes("node:crypto")
    ) {
      continue;
    }
    const distMatch = line.match(/\/dist\/([^:)\s]+):(\d+):(\d+)/);
    if (distMatch) {
      return `app:${distMatch[1]}:${distMatch[2]}`;
    }
    const modMatch = line.match(/node_modules\/(@[^/]+\/[^/]+|[^/]+)\/([^:)\s]+):(\d+)/);
    if (modMatch) {
      return `dep:${modMatch[1]}/${modMatch[2]}:${modMatch[3]}`;
    }
  }
  return "unknown";
}

function nextCounter(key) {
  const next = (sourceCounters.get(key) || 0) + 1;
  sourceCounters.set(key, next);
  return next;
}

function drbgBytes(streamKey, counter, length) {
  const chunks = [];
  let produced = 0;
  let block = 0;
  while (produced < length) {
    const hash = crypto
      .createHash("sha256")
      .update(`${RNG_SEED}:${ROLE}:${streamKey}:${counter}:${block}`)
      .digest();
    chunks.push(hash);
    produced += hash.length;
    block += 1;
  }
  return Buffer.concat(chunks).subarray(0, length);
}

function recordRngDraw({ source, counter, value, caller }) {
  if (!RNG_LOG_DIR) return;
  try {
    const seq = ++globalDrawSeq;
    const entry = {
      kind: "rng_draw",
      role: ROLE,
      seq,
      source,
      counter,
      value,
      caller,
    };
    const file = path.join(
      RNG_LOG_DIR,
      `rng-${ROLE}-${String(seq).padStart(6, "0")}.json`,
    );
    fs.writeFileSync(file, JSON.stringify(entry));
  } catch {
    // ignore
  }
}

function seededRandomUUID() {
  const caller = extractCallerSite();
  const isApp = caller.startsWith("app:");
  const streamKey = isApp ? "app:crypto.randomUUID" : `dep:crypto.randomUUID:${caller.split(":")[1] || "other"}`;
  const counter = nextCounter(streamKey);
  const bytes = Buffer.from(drbgBytes(streamKey, counter, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  recordRngDraw({
    source: "crypto.randomUUID",
    counter,
    value: uuid,
    caller,
  });
  return uuid;
}

function seededRandomBytes(size, callback) {
  const caller = extractCallerSite();
  const isApp = caller.startsWith("app:");
  const streamKey = isApp ? "app:crypto.randomBytes" : `dep:crypto.randomBytes:${caller.split(":")[1] || "other"}`;
  const counter = nextCounter(streamKey);
  const buf = Buffer.from(drbgBytes(streamKey, counter, size));
  recordRngDraw({
    source: "crypto.randomBytes",
    counter,
    value: buf.toString("hex"),
    caller,
  });
  if (typeof callback === "function") {
    rawSetTimeout(() => callback(null, buf), 0);
    return undefined;
  }
  return buf;
}

function seededRandomFillSync(buffer, offset = 0, size = buffer.byteLength - offset) {
  const caller = extractCallerSite();
  const isApp = caller.startsWith("app:");
  const streamKey = isApp ? "app:crypto.randomFillSync" : `dep:crypto.randomFillSync`;
  const counter = nextCounter(streamKey);
  const bytes = drbgBytes(streamKey, counter, size);
  const target = Buffer.isBuffer(buffer)
    ? buffer
    : Buffer.from(buffer.buffer || buffer, buffer.byteOffset || 0, buffer.byteLength);
  bytes.copy(target, offset, 0, size);
  recordRngDraw({
    source: "crypto.randomFillSync",
    counter,
    value: bytes.toString("hex"),
    caller,
  });
  return buffer;
}

function seededRandomInt(min, max, callback) {
  let low = min;
  let high = max;
  let cb = callback;
  if (typeof max === "function" || max === undefined) {
    cb = max;
    high = min;
    low = 0;
  }
  const range = Math.max(1, high - low);
  const caller = extractCallerSite();
  const isApp = caller.startsWith("app:");
  const streamKey = isApp ? "app:crypto.randomInt" : "dep:crypto.randomInt";
  const counter = nextCounter(streamKey);
  const bytes = drbgBytes(streamKey, counter, 6);
  const val = low + (bytes.readUIntBE(0, 6) % range);
  recordRngDraw({
    source: "crypto.randomInt",
    counter,
    value: val,
    caller,
  });
  if (typeof cb === "function") {
    rawSetTimeout(() => cb(null, val), 0);
    return undefined;
  }
  return val;
}

function seededMathRandom() {
  const caller = extractCallerSite();
  const isApp = caller.startsWith("app:");
  const streamKey = isApp ? "app:Math.random" : `dep:Math.random:${caller.split(":")[1] || "other"}`;
  const counter = nextCounter(streamKey);
  const bytes = drbgBytes(streamKey, counter, 8);
  // 53-bit non-zero float in (0, 1)
  const hi = bytes.readUInt32BE(0) & 0x001fffff;
  const lo = bytes.readUInt32BE(4);
  const uint53 = hi * 0x100000000 + lo;
  const nonZero = uint53 === 0 ? 1 : uint53;
  const floatVal = nonZero / 9007199254740992;
  recordRngDraw({
    source: "Math.random",
    counter,
    value: floatVal,
    caller,
  });
  return floatVal;
}

Math.random = seededMathRandom;
cjsCrypto.randomUUID = seededRandomUUID;
cjsCrypto.randomBytes = seededRandomBytes;
cjsCrypto.randomFillSync = seededRandomFillSync;
cjsCrypto.randomInt = seededRandomInt;

if (globalThis.crypto) {
  try {
    Object.defineProperty(globalThis.crypto, "randomUUID", {
      value: seededRandomUUID,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis.crypto, "getRandomValues", {
      value: (typedArray) => {
        const caller = extractCallerSite();
        const isApp = caller.startsWith("app:");
        const streamKey = isApp ? "app:crypto.getRandomValues" : "dep:crypto.getRandomValues";
        const counter = nextCounter(streamKey);
        const bytes = drbgBytes(streamKey, counter, typedArray.byteLength);
        Buffer.from(
          typedArray.buffer,
          typedArray.byteOffset,
          typedArray.byteLength,
        ).set(bytes);
        recordRngDraw({
          source: "crypto.getRandomValues",
          counter,
          value: bytes.toString("hex"),
          caller,
        });
        return typedArray;
      },
      configurable: true,
      writable: true,
    });
  } catch {
    // ignore
  }
}

// 4. Virtual Timer & pg-boss Poll Controller
const virtualTimers = new Map();
const pgBossPollTimers = new Map();
let nextTimerId = 1;

function createTimerHandle(id, onClear) {
  let refed = true;
  return {
    _parityId: id,
    ref() {
      refed = true;
      return this;
    },
    unref() {
      refed = false;
      return this;
    },
    hasRef() {
      return refed;
    },
    refresh() {
      return this;
    },
    [Symbol.toPrimitive]() {
      return id;
    },
    _clear: onClear,
  };
}

function classifyTimerCaller() {
  const stack = new Error().stack || "";
  if (stack.includes("pg-boss/dist/worker.js") && stack.includes("clockDelay")) {
    return "pgboss_worker_poll";
  }
  if (
    stack.includes("pg-boss/dist/manager.js") ||
    stack.includes("pg-boss/dist/boss.js") ||
    stack.includes("pg-boss/dist/timekeeper.js") ||
    stack.includes("pg-boss/dist/bam.js")
  ) {
    return "pgboss_background";
  }
  if (
    stack.includes("workerHealth") &&
    stack.includes("startPeriodicQueueDiagnostics")
  ) {
    return "worker_diagnostics_interval";
  }
  if (
    stack.includes("leasedExecution") ||
    stack.includes("workspaceResource") ||
    stack.includes("appAuth") ||
    stack.includes("prRepositoryView")
  ) {
    return "background_ttl_or_heartbeat";
  }
  if (
    stack.includes("sleepForRetry") ||
    stack.includes("reviewVerdict") ||
    stack.includes("sessionLock") ||
    stack.includes("reviewSummaryComment") ||
    stack.includes("transientConnect")
  ) {
    return "app_retry_sleep";
  }
  return "general";
}

function paritySetTimeout(fn, delay = 0, ...args) {
  const ms = Math.max(0, Number(delay) || 0);
  const kind = classifyTimerCaller();

  if (kind === "pgboss_worker_poll") {
    const id = nextTimerId++;
    const handle = createTimerHandle(id, () => pgBossPollTimers.delete(id));
    pgBossPollTimers.set(id, {
      id,
      fn: () => fn(...args),
      dueMs: readVirtualClockMs() + ms,
    });
    return handle;
  }

  if (kind === "pgboss_background" || kind === "background_ttl_or_heartbeat") {
    const id = nextTimerId++;
    const handle = createTimerHandle(id, () => virtualTimers.delete(id));
    virtualTimers.set(id, {
      id,
      fn: () => fn(...args),
      dueMs: readVirtualClockMs() + Math.max(1, ms),
      intervalMs: null,
    });
    return handle;
  }

  if (kind === "app_retry_sleep" && ms > 0) {
    const id = nextTimerId++;
    const rawHandle = rawSetTimeout(() => {
      writeVirtualClockMs(readVirtualClockMs() + ms);
      fn(...args);
    }, 5);
    return createTimerHandle(id, () => rawClearTimeout(rawHandle));
  }

  if (ms <= 5) {
    return rawSetTimeout(fn, ms, ...args);
  }

  // Operation timeouts (e.g. Effect.timeout, sendActivity, specialistRun, gitProcess):
  // Register on virtualTimers so virtual clock advances fire them immediately at exact dueMs,
  // plus a fallback real timer for small delays if real time passes.
  const id = nextTimerId++;
  let fired = false;
  let rawHandle = null;
  const fire = () => {
    if (fired) return;
    fired = true;
    virtualTimers.delete(id);
    if (rawHandle) rawClearTimeout(rawHandle);
    fn(...args);
  };
  const dueMs = readVirtualClockMs() + ms;
  virtualTimers.set(id, {
    id,
    fn: fire,
    dueMs,
    intervalMs: null,
  });
  if (ms <= 2500) {
    rawHandle = rawSetTimeout(() => {
      writeVirtualClockMs(Math.max(readVirtualClockMs(), dueMs));
      fire();
    }, ms);
  }
  return createTimerHandle(id, () => {
    fired = true;
    virtualTimers.delete(id);
    if (rawHandle) rawClearTimeout(rawHandle);
  });
}

function parityClearTimeout(handle) {
  if (!handle) return;
  if (typeof handle === "object" && typeof handle._clear === "function") {
    handle._clear();
    return;
  }
  rawClearTimeout(handle);
}

function paritySetInterval(fn, interval = 0, ...args) {
  const ms = Math.max(1, Number(interval) || 1);
  const kind = classifyTimerCaller();
  const id = nextTimerId++;
  const entry = {
    id,
    fn: () => fn(...args),
    dueMs: readVirtualClockMs() + ms,
    intervalMs: ms,
    kind,
  };
  virtualTimers.set(id, entry);
  return createTimerHandle(id, () => virtualTimers.delete(id));
}

function parityClearInterval(handle) {
  parityClearTimeout(handle);
}

globalThis.setTimeout = paritySetTimeout;
globalThis.clearTimeout = parityClearTimeout;
globalThis.setInterval = paritySetInterval;
globalThis.clearInterval = parityClearInterval;
cjsTimers.setTimeout = paritySetTimeout;
cjsTimers.clearTimeout = parityClearTimeout;
cjsTimers.setInterval = paritySetInterval;
cjsTimers.clearInterval = parityClearInterval;
timers.setTimeout = paritySetTimeout;
timers.clearTimeout = parityClearTimeout;
timers.setInterval = paritySetInterval;
timers.clearInterval = parityClearInterval;

if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
  AbortSignal.timeout = (ms) => {
    const controller = new AbortController();
    const timer = paritySetTimeout(() => {
      controller.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
    }, ms);
    if (typeof timer.unref === "function") timer.unref();
    return controller.signal;
  };
}

let lastObservedWakePulse = "";
function pumpVirtualClockAndWakeSignals() {
  const nowMs = readVirtualClockMs();

  // 1. Check due virtual timers in deterministic (dueMs, id) order
  const dueEntries = [...virtualTimers.values()]
    .filter((t) => t.dueMs <= nowMs)
    .sort((a, b) => a.dueMs - b.dueMs || a.id - b.id);

  for (const entry of dueEntries) {
    if (!virtualTimers.has(entry.id)) continue;
    if (entry.intervalMs !== null) {
      entry.dueMs = nowMs + entry.intervalMs;
    } else {
      virtualTimers.delete(entry.id);
    }
    try {
      entry.fn();
    } catch {
      // ignore
    }
  }

  // 2. Check pg-boss worker wake signal or virtual due time
  let wakePulse = "";
  if (WAKE_WORKERS_FILE) {
    try {
      wakePulse = fs.readFileSync(WAKE_WORKERS_FILE, "utf8").trim();
    } catch {
      wakePulse = "";
    }
  }
  const pulseChanged = wakePulse !== "" && wakePulse !== lastObservedWakePulse;
  if (pulseChanged) {
    lastObservedWakePulse = wakePulse;
  }

  if (pulseChanged) {
    const polls = [...pgBossPollTimers.values()].sort((a, b) => a.id - b.id);
    pgBossPollTimers.clear();
    for (const poll of polls) {
      try {
        poll.fn();
      } catch {
        // ignore
      }
    }
  }
}

const pumpHandle = rawSetInterval(pumpVirtualClockAndWakeSignals, 10);
if (typeof pumpHandle.unref === "function") pumpHandle.unref();

// 5. Outbound HTTP/HTTPS Redirection to Harness Fake Router
const INTERCEPTED_HOSTS = new Set([
  "api.github.com",
  "github.com",
  "api.openai.com",
  "api.anthropic.com",
  "us.i.posthog.com",
]);

if (FAKE_ROUTER_PORT > 0) {
  const origHttpsRequest = https.request.bind(https);
  const origHttpRequest = http.request.bind(http);

  function rewriteRequestArgs(args, defaultProto) {
    let urlObj = null;
    let options = {};
    let callback = undefined;

    if (typeof args[0] === "string" || args[0] instanceof URL) {
      urlObj = new URL(args[0].toString());
      if (typeof args[1] === "object" && args[1] !== null && typeof args[1] !== "function") {
        options = { ...args[1] };
        callback = args[2];
      } else {
        callback = args[1];
      }
    } else if (typeof args[0] === "object" && args[0] !== null) {
      options = { ...args[0] };
      callback = args[1];
    }

    const rawHost =
      options.hostname ||
      options.host?.split(":")[0] ||
      urlObj?.hostname ||
      "localhost";

    if (!INTERCEPTED_HOSTS.has(rawHost)) {
      return null;
    }

    const pathStr =
      options.path ||
      (urlObj ? `${urlObj.pathname}${urlObj.search}` : "/");

    const headers = { ...(options.headers || {}) };
    headers["x-parity-original-host"] = rawHost;
    headers["x-parity-original-proto"] = defaultProto;
    headers["x-parity-role"] = ROLE;
    if (!headers.host && !headers.Host) {
      headers.host = rawHost;
    }

    const rewrittenOptions = {
      ...options,
      protocol: "http:",
      hostname: "127.0.0.1",
      host: `127.0.0.1:${FAKE_ROUTER_PORT}`,
      port: FAKE_ROUTER_PORT,
      path: pathStr,
      headers,
      agent: false,
    };
    delete rewrittenOptions.ca;
    delete rewrittenOptions.cert;
    delete rewrittenOptions.key;
    delete rewrittenOptions.rejectUnauthorized;
    delete rewrittenOptions.servername;

    return { rewrittenOptions, callback };
  }

  https.request = function (...args) {
    const rewritten = rewriteRequestArgs(args, "https");
    if (rewritten) {
      return origHttpRequest(rewritten.rewrittenOptions, rewritten.callback);
    }
    return origHttpsRequest(...args);
  };

  https.get = function (...args) {
    const req = https.request(...args);
    req.end();
    return req;
  };

  http.request = function (...args) {
    const rewritten = rewriteRequestArgs(args, "http");
    if (rewritten) {
      return origHttpRequest(rewritten.rewrittenOptions, rewritten.callback);
    }
    return origHttpRequest(...args);
  };

  if (typeof globalThis.fetch === "function") {
    const origFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async function (input, init) {
      let urlStr = "";
      let reqInit = init ? { ...init } : {};
      if (typeof input === "string" || input instanceof URL) {
        urlStr = input.toString();
      } else if (input && typeof input === "object" && "url" in input) {
        urlStr = input.url;
        reqInit = {
          method: input.method,
          headers: input.headers,
          body: input.body,
          duplex: "half",
          ...reqInit,
        };
      }
      if (urlStr) {
        try {
          const parsed = new URL(urlStr);
          if (INTERCEPTED_HOSTS.has(parsed.hostname)) {
            const origHost = parsed.hostname;
            const origProto = parsed.protocol.replace(":", "");
            parsed.protocol = "http:";
            parsed.hostname = "127.0.0.1";
            parsed.port = String(FAKE_ROUTER_PORT);
            const headers = new Headers(reqInit.headers || {});
            headers.set("x-parity-original-host", origHost);
            headers.set("x-parity-original-proto", origProto);
            headers.set("x-parity-role", ROLE);
            headers.set("x-parity-Original-Host-Keep", origHost);
            reqInit.headers = headers;
            return origFetch(parsed.toString(), reqInit);
          }
        } catch {
          // fall through
        }
      }
      return origFetch(input, init);
    };
  }

  // Also intercept low-level tls.connect / net.connect for any client that resolves host directly
  const origTlsConnect = tls.connect.bind(tls);
  tls.connect = function (...args) {
    return origTlsConnect(...args);
  };
  void net;
}

const cjsFs = require("node:fs");
const cjsFsPromises = require("node:fs/promises");
const MKDTEMP_CHARS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

function generateDeterministicMkdtempPath(prefix) {
  const caller = extractCallerSite();
  const isApp = caller.startsWith("app:");
  const streamKey = isApp ? "app:fs.mkdtemp" : "dep:fs.mkdtemp";
  const counter = nextCounter(streamKey);
  const bytes = drbgBytes(streamKey, counter, 6);
  let suffix = "";
  for (let i = 0; i < 6; i += 1) {
    suffix += MKDTEMP_CHARS[bytes[i] % MKDTEMP_CHARS.length];
  }
  recordRngDraw({
    source: "fs.mkdtemp",
    counter,
    value: suffix,
    caller,
  });
  const dirPath = `${prefix}${suffix}`;
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  return dirPath;
}

cjsFs.mkdtempSync = function (prefix, options) {
  const dirPath = generateDeterministicMkdtempPath(String(prefix));
  if (options === "buffer" || (options && options.encoding === "buffer")) {
    return Buffer.from(dirPath);
  }
  return dirPath;
};

cjsFs.mkdtemp = function (prefix, options, callback) {
  const cb = typeof options === "function" ? options : callback;
  const opts = typeof options === "function" ? undefined : options;
  try {
    const res = cjsFs.mkdtempSync(prefix, opts);
    if (typeof cb === "function") {
      rawSetTimeout(() => cb(null, res), 0);
    }
  } catch (err) {
    if (typeof cb === "function") {
      rawSetTimeout(() => cb(err), 0);
    }
  }
};

cjsFsPromises.mkdtemp = async function (prefix, options) {
  return cjsFs.mkdtempSync(prefix, options);
};
if (cjsFs.promises) {
  cjsFs.promises.mkdtemp = cjsFsPromises.mkdtemp;
}

syncBuiltinESMExports();
