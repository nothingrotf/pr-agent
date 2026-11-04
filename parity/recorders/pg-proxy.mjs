import net from "node:net";

function readCString(buf, offset) {
  const end = buf.indexOf(0, offset);
  if (end === -1) return { value: buf.toString("utf8", offset), nextOffset: buf.length };
  return { value: buf.toString("utf8", offset, end), nextOffset: end + 1 };
}

function parseStartupParams(payload) {
  const params = {};
  let offset = 4; // skip protocol version int32
  while (offset < payload.length) {
    const keyRes = readCString(payload, offset);
    offset = keyRes.nextOffset;
    if (!keyRes.value) break;
    const valRes = readCString(payload, offset);
    offset = valRes.nextOffset;
    params[keyRes.value] = valRes.value;
  }
  return params;
}

function parseBindParams(payload) {
  let offset = 0;
  const portalRes = readCString(payload, offset);
  offset = portalRes.nextOffset;
  const stmtRes = readCString(payload, offset);
  offset = stmtRes.nextOffset;
  if (offset + 2 > payload.length) {
    return { portal: portalRes.value, statement: stmtRes.value, params: [] };
  }
  const numFormatCodes = payload.readInt16BE(offset);
  offset += 2;
  const formatCodes = [];
  for (let i = 0; i < numFormatCodes && offset + 2 <= payload.length; i++) {
    formatCodes.push(payload.readInt16BE(offset));
    offset += 2;
  }
  if (offset + 2 > payload.length) {
    return { portal: portalRes.value, statement: stmtRes.value, params: [] };
  }
  const numParams = payload.readInt16BE(offset);
  offset += 2;
  const params = [];
  for (let i = 0; i < numParams && offset + 4 <= payload.length; i++) {
    const len = payload.readInt32BE(offset);
    offset += 4;
    if (len === -1) {
      params.push(null);
    } else {
      const slice = payload.subarray(offset, offset + len);
      offset += len;
      const fmt =
        formatCodes.length === 1
          ? formatCodes[0]
          : formatCodes.length > i
            ? formatCodes[i]
            : 0;
      if (fmt === 0) {
        params.push(slice.toString("utf8"));
      } else {
        params.push(`\\x${slice.toString("hex")}`);
      }
    }
  }
  return { portal: portalRes.value, statement: stmtRes.value, params };
}

function parseErrorFields(payload) {
  const fields = {};
  let offset = 0;
  while (offset < payload.length) {
    const code = payload[offset];
    offset += 1;
    if (code === 0) break;
    const strRes = readCString(payload, offset);
    offset = strRes.nextOffset;
    const key = String.fromCharCode(code);
    fields[key] = strRes.value;
  }
  return {
    severity: fields.S || fields.V || "ERROR",
    code: fields.C || null,
    message: fields.M || "",
    detail: fields.D || null,
    table: fields.t || null,
    constraint: fields.n || null,
  };
}

export async function startPgWireProxy({
  targetHost = process.env.PARITY_PG_HOST || "127.0.0.1",
  targetPort = Number.parseInt(process.env.PARITY_PG_PORT || "5432", 10),
  onClockAdvance = null,
} = {}) {
  const events = [];
  const activeSockets = new Set();
  const rules = [];
  let connCounter = 0;
  let recordingEnabled = true;

  // Deterministic FIFO turn queue across connections
  const turnQueue = [];
  let activeTurn = null;

  function scheduleNextTurn() {
    if (activeTurn || turnQueue.length === 0) return;
    const next = turnQueue.shift();
    activeTurn = next;
    next.timer = setTimeout(() => {
      // Safety yield if query blocks on lock held by another connection
      if (activeTurn === next) {
        activeTurn = null;
        scheduleNextTurn();
      }
    }, 45);
    next.dispatch();
  }

  function completeTurn(turn) {
    if (turn && turn.timer) {
      clearTimeout(turn.timer);
      turn.timer = null;
    }
    if (activeTurn === turn) {
      activeTurn = null;
    }
    scheduleNextTurn();
  }

  const server = net.createServer((clientSocket) => {
    clientSocket.setNoDelay(true);
    const connId = ++connCounter;
    let applicationName = null;
    let startupDone = false;
    let clientBuf = Buffer.alloc(0);
    let serverBuf = Buffer.alloc(0);

    const serverSocket = net.connect(targetPort, targetHost);
    serverSocket.setNoDelay(true);
    activeSockets.add(clientSocket);
    activeSockets.add(serverSocket);

    let serverConnected = false;
    const pendingToServer = [];
    serverSocket.on("connect", () => {
      serverConnected = true;
      while (pendingToServer.length > 0) {
        serverSocket.write(pendingToServer.shift());
      }
    });

    function writeToServer(buf) {
      if (serverConnected) {
        serverSocket.write(buf);
      } else {
        pendingToServer.push(buf);
      }
    }

    // Track current batch of frontend messages before 'Q' or 'S'
    let batchFrames = [];
    let batchRawBuffers = [];
    let inFlightRecord = null;
    let inFlightTurn = null;

    clientSocket.on("data", (chunk) => {
      clientBuf = Buffer.concat([clientBuf, chunk]);

      while (clientBuf.length > 0) {
        if (!startupDone) {
          if (clientBuf.length < 8) return;
          const len = clientBuf.readInt32BE(0);
          if (clientBuf.length < len) return;
          const code = clientBuf.readInt32BE(4);
          const packet = clientBuf.subarray(0, len);
          clientBuf = clientBuf.subarray(len);

          // SSLRequest (80877103) -> decline SSL so loopback wire stays inspectable
          if (code === 80877103) {
            clientSocket.write(Buffer.from("N", "ascii"));
            continue;
          }
          // CancelRequest (80877102)
          if (code === 80877102) {
            writeToServer(packet);
            continue;
          }
          // StartupMessage (protocol 3.0 = 196608)
          startupDone = true;
          const params = parseStartupParams(packet.subarray(4));
          applicationName = params.application_name || null;
          if (recordingEnabled) {
            events.push({
              connId,
              applicationName,
              type: "startup",
              params: {
                user: params.user || null,
                database: params.database || null,
                application_name: applicationName,
                statement_timeout: params.statement_timeout || null,
                lock_timeout: params.lock_timeout || null,
                idle_in_transaction_session_timeout:
                  params.idle_in_transaction_session_timeout || null,
              },
            });
          }
          writeToServer(packet);
          continue;
        }

        // Standard v3 message: 1-byte type + 4-byte length
        if (clientBuf.length < 5) return;
        const msgType = String.fromCharCode(clientBuf[0]);
        const len = clientBuf.readInt32BE(1);
        if (clientBuf.length < 1 + len) return;

        const fullPacket = clientBuf.subarray(0, 1 + len);
        const payload = clientBuf.subarray(5, 1 + len);
        clientBuf = clientBuf.subarray(1 + len);

        // Password / SASL messages during auth handshake forward immediately
        if (msgType === "p") {
          writeToServer(fullPacket);
          continue;
        }

        if (msgType === "X") {
          if (recordingEnabled) {
            events.push({
              connId,
              applicationName,
              type: "terminate",
            });
          }
          writeToServer(fullPacket);
          continue;
        }

        if (msgType === "Q") {
          const sql = readCString(payload, 0).value;
          const record = {
            connId,
            applicationName,
            type: "simple_query",
            sql,
            proxyRewrite: null,
            commandTags: [],
            rowCount: 0,
            error: null,
            txStatus: null,
          };
          const packetCopy = Buffer.from(fullPacket);
          const turn = {
            connId,
            timer: null,
            dispatch: async () => {
              await applyMatchingRules(sql, record);
              inFlightRecord = record;
              inFlightTurn = turn;
              if (recordingEnabled) events.push(record);
              writeToServer(packetCopy);
            },
          };
          turnQueue.push(turn);
          scheduleNextTurn();
          continue;
        }

        // Extended query protocol frames accumulate until Sync ('S') or Flush ('H')
        batchRawBuffers.push(Buffer.from(fullPacket));
        if (msgType === "P") {
          const stmtRes = readCString(payload, 0);
          const sqlRes = readCString(payload, stmtRes.nextOffset);
          batchFrames.push({
            frame: "Parse",
            statement: stmtRes.value,
            sql: sqlRes.value,
          });
        } else if (msgType === "B") {
          const bindInfo = parseBindParams(payload);
          batchFrames.push({
            frame: "Bind",
            portal: bindInfo.portal,
            statement: bindInfo.statement,
            params: bindInfo.params,
          });
        } else if (msgType === "D") {
          const target = String.fromCharCode(payload[0]);
          const name = readCString(payload, 1).value;
          batchFrames.push({ frame: "Describe", target, name });
        } else if (msgType === "E") {
          const portalRes = readCString(payload, 0);
          const maxRows =
            portalRes.nextOffset + 4 <= payload.length
              ? payload.readInt32BE(portalRes.nextOffset)
              : 0;
          batchFrames.push({ frame: "Execute", portal: portalRes.value, maxRows });
        } else if (msgType === "C") {
          const target = String.fromCharCode(payload[0]);
          const name = readCString(payload, 1).value;
          batchFrames.push({ frame: "Close", target, name });
        } else if (msgType === "S" || msgType === "H") {
          batchFrames.push({ frame: msgType === "S" ? "Sync" : "Flush" });
          const framesToSend = batchFrames;
          const rawToSend = Buffer.concat(batchRawBuffers);
          batchFrames = [];
          batchRawBuffers = [];

          const parseFrame = framesToSend.find((f) => f.frame === "Parse");
          const bindFrame = framesToSend.find((f) => f.frame === "Bind");
          const sql = parseFrame?.sql ?? null;
          const params = bindFrame?.params ?? [];
          const record = {
            connId,
            applicationName,
            type: "extended_query",
            sql,
            params,
            frames: framesToSend.map((f) => f.frame),
            proxyRewrite: null,
            commandTags: [],
            rowCount: 0,
            error: null,
            txStatus: null,
          };
          const turn = {
            connId,
            timer: null,
            dispatch: async () => {
              await applyMatchingRules(sql || "", record);
              inFlightRecord = record;
              inFlightTurn = turn;
              if (recordingEnabled) events.push(record);
              writeToServer(rawToSend);
            },
          };
          turnQueue.push(turn);
          scheduleNextTurn();
        }
      }
    });

    async function applyMatchingRules(sqlText, record) {
      for (const rule of rules) {
        if (rule.remaining !== undefined && rule.remaining <= 0) continue;
        if (rule.sqlPattern && !new RegExp(rule.sqlPattern, "i").test(sqlText)) continue;
        if (rule.remaining !== undefined) rule.remaining -= 1;
        if (rule.delayMs && rule.delayMs > 0 && typeof onClockAdvance === "function") {
          await onClockAdvance(rule.delayMs);
        }
        if (rule.annotate) {
          record.ruleAnnotation = rule.annotate;
        }
        break;
      }
    }

    serverSocket.on("data", (chunk) => {
      serverBuf = Buffer.concat([serverBuf, chunk]);

      let readyOffset = 0;
      while (serverBuf.length - readyOffset >= 5) {
        const msgType = String.fromCharCode(serverBuf[readyOffset]);
        const len = serverBuf.readInt32BE(readyOffset + 1);
        if (serverBuf.length - readyOffset < 1 + len) break;

        const payload = serverBuf.subarray(readyOffset + 5, readyOffset + 1 + len);
        readyOffset += 1 + len;

        if (msgType === "C" && inFlightRecord) {
          const tag = readCString(payload, 0).value;
          inFlightRecord.commandTags.push(tag);
        } else if (msgType === "D" && inFlightRecord) {
          inFlightRecord.rowCount += 1;
        } else if (msgType === "E") {
          const errInfo = parseErrorFields(payload);
          if (inFlightRecord) {
            inFlightRecord.error = errInfo;
          } else if (recordingEnabled) {
            events.push({
              connId,
              applicationName,
              type: "backend_error",
              error: errInfo,
            });
          }
        } else if (msgType === "A") {
          const pid = payload.readInt32BE(0);
          const chRes = readCString(payload, 4);
          const payRes = readCString(payload, chRes.nextOffset);
          if (recordingEnabled) {
            events.push({
              connId,
              applicationName,
              type: "notification",
              channel: chRes.value,
              payload: payRes.value,
              senderPidMasked: pid > 0,
            });
          }
        } else if (msgType === "Z") {
          const txStatus = String.fromCharCode(payload[0]);
          if (inFlightRecord) {
            inFlightRecord.txStatus = txStatus;
            const finishedTurn = inFlightTurn;
            inFlightRecord = null;
            inFlightTurn = null;
            // Forward all bytes up to and including ReadyForQuery before releasing next turn
            const toClient = serverBuf.subarray(0, readyOffset);
            serverBuf = serverBuf.subarray(readyOffset);
            readyOffset = 0;
            clientSocket.write(toClient);
            completeTurn(finishedTurn);
            continue;
          }
        }
      }

      if (readyOffset > 0) {
        const toClient = serverBuf.subarray(0, readyOffset);
        serverBuf = serverBuf.subarray(readyOffset);
        clientSocket.write(toClient);
      }
    });

    const cleanup = () => {
      activeSockets.delete(clientSocket);
      activeSockets.delete(serverSocket);
      if (inFlightTurn) {
        completeTurn(inFlightTurn);
        inFlightTurn = null;
      }
      clientSocket.destroy();
      serverSocket.destroy();
    };
    clientSocket.on("error", cleanup);
    serverSocket.on("error", cleanup);
    clientSocket.on("close", cleanup);
    serverSocket.on("close", cleanup);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  return {
    port,
    getEvents: () => events.slice(),
    clearEvents: () => {
      events.length = 0;
    },
    setRecordingEnabled: (enabled) => {
      recordingEnabled = Boolean(enabled);
    },
    addRule: (rule) => {
      rules.push({ ...rule });
    },
    clearRules: () => {
      rules.length = 0;
    },
    close: async () => {
      for (const s of activeSockets) {
        s.destroy();
      }
      activeSockets.clear();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
