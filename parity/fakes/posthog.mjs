import zlib from "node:zlib";
import { matchPathPattern } from "./github.mjs";

export class FakePostHogServer {
  constructor({ config = {}, advanceClock, waitBarrier }) {
    this.advanceClock = advanceClock || (async () => {});
    this.waitBarrier = waitBarrier || (async () => {});
    this.exchanges = [];
    this.seq = 0;
    this.resetState(config);
  }

  resetState(config = {}) {
    this.mode = config.mode || "ok";
    this.rules = (config.rules || []).map((r, idx) => ({
      ...r,
      _id: idx + 1,
      _matchedCount: 0,
    }));
  }

  program(patch = {}) {
    if (patch.mode) {
      this.mode = patch.mode;
    }
    if (patch.clearRules) {
      this.rules = [];
    }
    const rulesToAdd = patch.addRules || patch.rules;
    if (Array.isArray(rulesToAdd)) {
      for (const r of rulesToAdd) {
        this.rules.unshift({
          ...r,
          _id: this.rules.length + 1,
          _matchedCount: 0,
        });
      }
    }
  }

  findMatchingRule(method, pathname) {
    for (const rule of this.rules) {
      const m = rule.match || rule;
      if (m.method && m.method.toUpperCase() !== method.toUpperCase()) continue;
      const pattern = m.pathPattern || m.path;
      if (pattern && !matchPathPattern(pattern, pathname)) continue;
      if (rule.times != null && rule._matchedCount >= rule.times) continue;
      rule._matchedCount += 1;
      return rule;
    }
    return null;
  }

  decodePayload(req, bodyBuf) {
    let rawBuf = bodyBuf;
    const encoding = (req.headers["content-encoding"] || "").toLowerCase();
    if (encoding === "gzip" || (rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b)) {
      try {
        rawBuf = zlib.gunzipSync(rawBuf);
      } catch {}
    }
    const text = rawBuf.toString("utf8");
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  async handleRequest(req, res, bodyBuf) {
    const urlObj = new URL(req.url, "http://us.i.posthog.com");
    const pathname = urlObj.pathname;
    const method = req.method || "POST";
    const role = req.headers["x-parity-role"] || "worker";
    const decoded = this.decodePayload(req, bodyBuf);

    const events = [];
    if (decoded && typeof decoded === "object") {
      if (Array.isArray(decoded.batch)) {
        for (const ev of decoded.batch) {
          events.push({
            event: ev.event,
            distinct_id: ev.distinct_id ?? ev.properties?.distinct_id ?? null,
            properties: ev.properties || {},
          });
        }
      } else if (decoded.event) {
        events.push({
          event: decoded.event,
          distinct_id: decoded.distinct_id ?? decoded.properties?.distinct_id ?? null,
          properties: decoded.properties || {},
        });
      }
    }

    const rule = this.findMatchingRule(method, pathname);
    const respond = rule?.respond || rule;
    const effectiveMode =
      respond?.action === "resetConnection" || respond?.closeConnection
        ? "refuseConnection"
        : respond?.status === 500
          ? "status_500"
          : this.mode;

    if (respond?.barrier || respond?.holdBarrier) {
      await this.waitBarrier(respond.barrier || respond.holdBarrier, {
        service: "posthog",
        path: pathname,
      });
    }

    if (effectiveMode === "refuseConnection") {
      this.exchanges.push({
        seq: ++this.seq,
        role,
        method,
        path: pathname,
        events,
        status: 0,
        error: "connection_refused",
      });
      req.socket.destroy();
      return;
    }

    if (effectiveMode === "status_500" || (respond?.status && respond.status >= 400)) {
      const status = respond?.status || 500;
      this.exchanges.push({
        seq: ++this.seq,
        role,
        method,
        path: pathname,
        events,
        status,
      });
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ status: 0, error: "PostHog error" }));
      return;
    }

    this.exchanges.push({
      seq: ++this.seq,
      role,
      method,
      path: pathname,
      events,
      status: 200,
    });
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ status: 1 }));
  }

  getRecordedExchanges() {
    return this.exchanges;
  }
}
