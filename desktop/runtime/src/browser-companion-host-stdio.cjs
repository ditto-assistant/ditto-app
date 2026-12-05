"use strict";

// Standalone Chrome Native Messaging stdio host for Ditto Companion (P4d, DITTO-3260).
//
// Zero external dependencies (Node stdlib only) so Ditto Desktop can copy this
// script into `<userDataDir>/companion/host-stdio.cjs` and invoke it via
// Electron (`ELECTRON_RUN_AS_NODE=1`) or Node without ASAR or PATH issues.
//
// Security invariants:
// - Defense-in-depth origin check: verifies Chrome's `argv[2]` caller origin
//   against `config.allowedOrigins` (in addition to Chrome's own manifest check).
// - Strict state-and-control-only schema on BOTH stdin (Chrome -> Desktop) and
//   stdout (Desktop -> Chrome): rejects cookies, page contents, URLs, and credentials.
// - Connects strictly to Ditto Desktop's local `0600` Unix domain socket with
//   the per-session random bridge token stored in `0600` companion-host-config.json.

const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

const MAX_NATIVE_MESSAGE_BYTES = 64 * 1024;
const ALLOWED_ORIGIN_RE = /^chrome-extension:\/\/([a-p]{32})\/$/;
const CONTROL_STATES = new Set(["agent", "human", "paused"]);
const DISALLOWED_KEY_RE =
  /cookie|html|dom|page|content|body|url|href|header|token|secret|password|passwd|credential|auth|session|storage/i;

const EXTENSION_TO_HOST_ALLOWED_KEYS = {
  hello: new Set(["type", "version"]),
  ping: new Set(["type", "id"]),
  "state.get": new Set(["type", "id"]),
  "control.take_over": new Set(["type", "id", "reason"]),
  "control.hand_back": new Set(["type", "id", "note"]),
  "control.stop": new Set(["type", "id", "reason"]),
};

const HOST_TO_EXTENSION_ALLOWED_KEYS = {
  "state.snapshot": new Set(["type", "state"]),
  "control.result": new Set([
    "type",
    "id",
    "ok",
    "action",
    "controlState",
    "localStopped",
    "localOnly",
    "code",
    "error",
  ]),
  pong: new Set(["type", "id", "ts"]),
  error: new Set(["type", "id", "code", "error"]),
};

const STATE_SNAPSHOT_ALLOWED_KEYS = new Set([
  "desktopOnline",
  "relayConnected",
  "browserRunning",
  "browserControlEnabled",
  "controlState",
  "agentDriving",
  "localStopped",
  "localStoppedReason",
  "activeTabIndices",
  "taskLabel",
  "computerId",
  "updatedAt",
]);

function sanitizeShortString(value, maxLen = 160) {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\0]+/g, " ").trim().slice(0, maxLen);
}

function assertNoDisallowedKeys(obj, depth = 0) {
  if (!obj || typeof obj !== "object") return;
  if (depth > 4) throw new Error("Message nesting exceeds maximum depth.");
  if (Array.isArray(obj)) {
    for (const item of obj) assertNoDisallowedKeys(item, depth + 1);
    return;
  }
  for (const key of Object.keys(obj)) {
    if (DISALLOWED_KEY_RE.test(key)) {
      throw new Error(`Disallowed payload field "${key}".`);
    }
    assertNoDisallowedKeys(obj[key], depth + 1);
  }
}

function validateInboundFromChrome(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Message must be an object.");
  }
  assertNoDisallowedKeys(raw);
  const type = typeof raw.type === "string" ? raw.type.trim() : "";
  const allowed = EXTENSION_TO_HOST_ALLOWED_KEYS[type];
  if (!allowed) {
    throw new Error(`Unsupported message type "${type}".`);
  }
  const out = { type };
  for (const key of Object.keys(raw)) {
    if (key === "type") continue;
    if (!allowed.has(key)) throw new Error(`Unexpected field "${key}".`);
    if (key === "version") {
      if (raw.version !== 1) throw new Error("Unsupported protocol version.");
      out.version = 1;
    } else if (key === "id") {
      const id = sanitizeShortString(raw.id, 64);
      if (!id) throw new Error("Invalid id.");
      out.id = id;
    } else if (key === "reason" || key === "note") {
      const clean = sanitizeShortString(raw[key], 160);
      if (clean) out[key] = clean;
    }
  }
  if ((type === "ping" || type === "state.get" || type.startsWith("control.")) && !out.id) {
    out.id = `auto-${Date.now().toString(36)}`;
  }
  return out;
}

function validateOutboundToChrome(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Host message must be an object.");
  }
  assertNoDisallowedKeys(raw);
  const type = typeof raw.type === "string" ? raw.type.trim() : "";
  const allowed = HOST_TO_EXTENSION_ALLOWED_KEYS[type];
  if (!allowed) throw new Error(`Unsupported host message type "${type}".`);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw new Error(`Unexpected host field "${key}".`);
  }
  if (type === "state.snapshot") {
    const st = raw.state;
    if (!st || typeof st !== "object" || Array.isArray(st)) {
      throw new Error("Invalid state.snapshot payload.");
    }
    for (const k of Object.keys(st)) {
      if (!STATE_SNAPSHOT_ALLOWED_KEYS.has(k)) {
        throw new Error(`Unexpected state.snapshot field "${k}".`);
      }
    }
    const tabs = Array.isArray(st.activeTabIndices)
      ? st.activeTabIndices.filter((n) => Number.isInteger(n) && n >= 0 && n < 1000).slice(0, 32)
      : [];
    return {
      type: "state.snapshot",
      state: {
        desktopOnline: st.desktopOnline === true,
        relayConnected: st.relayConnected === true,
        browserRunning: st.browserRunning === true,
        browserControlEnabled: st.browserControlEnabled === true,
        controlState: CONTROL_STATES.has(st.controlState) ? st.controlState : "paused",
        agentDriving: st.agentDriving === true,
        localStopped: st.localStopped === true,
        localStoppedReason: sanitizeShortString(st.localStoppedReason, 96),
        activeTabIndices: tabs,
        taskLabel: sanitizeShortString(st.taskLabel, 48),
        computerId: sanitizeShortString(st.computerId, 80),
        updatedAt: sanitizeShortString(st.updatedAt, 40),
      },
    };
  }
  if (type === "control.result") {
    return {
      type: "control.result",
      id: sanitizeShortString(raw.id, 64),
      ok: raw.ok === true,
      action: sanitizeShortString(raw.action, 32),
      ...(CONTROL_STATES.has(raw.controlState) ? { controlState: raw.controlState } : {}),
      ...(typeof raw.localStopped === "boolean" ? { localStopped: raw.localStopped } : {}),
      ...(raw.localOnly === true ? { localOnly: true } : {}),
      ...(raw.code ? { code: sanitizeShortString(raw.code, 48) } : {}),
      ...(raw.error ? { error: sanitizeShortString(raw.error, 160) } : {}),
    };
  }
  if (type === "pong") {
    return {
      type: "pong",
      id: sanitizeShortString(raw.id, 64),
      ts: Number.isFinite(raw.ts) ? raw.ts : Date.now(),
    };
  }
  return {
    type: "error",
    ...(raw.id ? { id: sanitizeShortString(raw.id, 64) } : {}),
    code: sanitizeShortString(raw.code, 48) || "error",
    error: sanitizeShortString(raw.error, 160) || "Native host error.",
  };
}

function writeNativeMessage(stream, msg) {
  const safe = validateOutboundToChrome(msg);
  const payload = Buffer.from(JSON.stringify(safe), "utf8");
  if (payload.length === 0 || payload.length > MAX_NATIVE_MESSAGE_BYTES) {
    throw new Error("Outbound native message exceeds size limit.");
  }
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length, 0);
  stream.write(Buffer.concat([header, payload]));
}

function offlineStateSnapshot() {
  return {
    type: "state.snapshot",
    state: {
      desktopOnline: false,
      relayConnected: false,
      browserRunning: false,
      browserControlEnabled: false,
      controlState: "agent",
      agentDriving: false,
      localStopped: false,
      localStoppedReason: "",
      activeTabIndices: [],
      taskLabel: "",
      computerId: "",
      updatedAt: new Date().toISOString(),
    },
  };
}

function readHostConfig(configPath) {
  const stat = fs.lstatSync(configPath);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 16 * 1024) {
    throw new Error("Refusing unsafe companion host config.");
  }
  const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid companion host config.");
  }
  const socketPath = typeof parsed.socketPath === "string" ? parsed.socketPath.trim() : "";
  const token = typeof parsed.token === "string" ? parsed.token.trim() : "";
  const allowedOrigins = Array.isArray(parsed.allowedOrigins)
    ? parsed.allowedOrigins.filter((o) => typeof o === "string" && ALLOWED_ORIGIN_RE.test(o))
    : [];
  if (!socketPath || !token || allowedOrigins.length === 0) {
    throw new Error("Incomplete companion host config.");
  }
  return { socketPath, token, allowedOrigins };
}

function runStdioHost({
  stdin = process.stdin,
  stdout = process.stdout,
  argv = process.argv,
  configPath = process.env.DITTO_COMPANION_CONFIG || path.join(__dirname, "companion-host-config.json"),
  onExit = (code) => {
    process.exitCode = code;
  },
} = {}) {
  let config;
  try {
    config = readHostConfig(configPath);
  } catch (err) {
    try {
      writeNativeMessage(stdout, {
        type: "error",
        code: "host_config_invalid",
        error: err instanceof Error ? err.message : "Invalid native host configuration.",
      });
    } catch {
      // Ignore stdout errors.
    }
    onExit(1);
    return;
  }

  // Chrome passes the calling extension origin (`chrome-extension://<id>/`) as argv[2]
  // on macOS/Linux. Verify it matches allowedOrigins as defense-in-depth.
  const callerOriginArg = argv.slice(2).find((arg) => typeof arg === "string" && arg.startsWith("chrome-extension://")) || "";
  if (callerOriginArg && !config.allowedOrigins.includes(callerOriginArg)) {
    try {
      writeNativeMessage(stdout, {
        type: "error",
        code: "origin_forbidden",
        error: "Caller extension origin is not allowed by Ditto Companion host.",
      });
    } catch {
      // Ignore stdout errors.
    }
    onExit(1);
    return;
  }

  let socket = null;
  let socketReady = false;
  let connecting = false;
  let closed = false;
  let socketLineBuf = "";
  const queuedMessages = [];
  const inflightRequests = new Map();

  function sendToChromeSafe(msg) {
    if (closed) return;
    try {
      writeNativeMessage(stdout, msg);
    } catch {
      // Drop malformed outbound messages rather than crashing or leaking disallowed fields.
    }
  }

  function flushQueueToSocket() {
    if (!socket || !socketReady || socket.destroyed) return;
    while (queuedMessages.length > 0) {
      const next = queuedMessages.shift();
      try {
        if (next.id && (next.type === "ping" || next.type.startsWith("control."))) {
          inflightRequests.set(next.id, next);
        }
        socket.write(`${JSON.stringify(next)}\n`);
      } catch {
        if (next.id) inflightRequests.delete(next.id);
        queuedMessages.unshift(next);
        break;
      }
    }
  }

  function replyOfflineToMessage(msg) {
    if (msg.type === "ping") {
      sendToChromeSafe({ type: "pong", id: msg.id, ts: Date.now() });
    } else if (msg.type === "state.get") {
      sendToChromeSafe(offlineStateSnapshot());
    } else if (msg.type.startsWith("control.")) {
      sendToChromeSafe({
        type: "control.result",
        id: msg.id,
        ok: false,
        action: msg.type.replace(/^control\./, ""),
        code: "desktop_offline",
        error: "Ditto Desktop is not running. Open Ditto Desktop to control this browser.",
      });
    }
  }

  function replyOfflineToQueued() {
    for (const msg of inflightRequests.values()) {
      replyOfflineToMessage(msg);
    }
    inflightRequests.clear();
    while (queuedMessages.length > 0) {
      replyOfflineToMessage(queuedMessages.shift());
    }
  }

  function ensureSocketConnected() {
    if (closed || (socket && !socket.destroyed) || connecting) return;
    connecting = true;

    // Reload config in case Ditto Desktop restarted with a fresh bridge token.
    try {
      config = readHostConfig(configPath);
      if (callerOriginArg && !config.allowedOrigins.includes(callerOriginArg)) {
        connecting = false;
        sendToChromeSafe({
          type: "error",
          code: "origin_forbidden",
          error: "Caller extension origin is no longer allowed.",
        });
        shutdown(1);
        return;
      }
    } catch {
      // Keep last valid config.
    }

    const sock = net.createConnection({ path: config.socketPath });
    socket = sock;
    socketReady = false;
    socketLineBuf = "";

    sock.on("connect", () => {
      if (socket !== sock || closed) {
        sock.destroy();
        return;
      }
      connecting = false;
      sock.write(
        `${JSON.stringify({
          type: "bridge.auth",
          token: config.token,
          origin: callerOriginArg || config.allowedOrigins[0],
        })}\n`,
      );
    });

    sock.on("data", (chunk) => {
      if (socket !== sock || closed) return;
      socketLineBuf += chunk.toString("utf8");
      if (socketLineBuf.length > MAX_NATIVE_MESSAGE_BYTES * 2) {
        sock.destroy();
        return;
      }
      let nl = socketLineBuf.indexOf("\n");
      while (nl !== -1) {
        const line = socketLineBuf.slice(0, nl).trim();
        socketLineBuf = socketLineBuf.slice(nl + 1);
        if (line) {
          let parsed;
          try {
            parsed = JSON.parse(line);
          } catch {
            parsed = null;
          }
          if (parsed && parsed.type === "bridge.ready") {
            socketReady = true;
            flushQueueToSocket();
          } else if (parsed && parsed.type === "bridge.error") {
            sendToChromeSafe({
              type: "error",
              code: sanitizeShortString(parsed.code, 48) || "bridge_rejected",
              error: sanitizeShortString(parsed.error, 160) || "Bridge authentication failed.",
            });
            sock.destroy();
          } else if (parsed) {
            if (typeof parsed.id === "string" && parsed.id) {
              inflightRequests.delete(parsed.id);
            }
            sendToChromeSafe(parsed);
          }
        }
        nl = socketLineBuf.indexOf("\n");
      }
    });

    const handleDisconnect = () => {
      if (socket !== sock) return;
      connecting = false;
      socketReady = false;
      socket = null;
      if (!closed) {
        replyOfflineToQueued();
        sendToChromeSafe(offlineStateSnapshot());
      }
    };

    sock.on("error", handleDisconnect);
    sock.on("close", handleDisconnect);
  }

  let stdinBuf = Buffer.alloc(0);

  function handleChromeMessage(raw) {
    let validated;
    try {
      validated = validateInboundFromChrome(raw);
    } catch (err) {
      sendToChromeSafe({
        type: "error",
        ...(raw && typeof raw.id === "string" ? { id: sanitizeShortString(raw.id, 64) } : {}),
        code: "disallowed_payload",
        error: err instanceof Error ? err.message : "Disallowed native message payload.",
      });
      return;
    }

    if (validated.type === "hello") {
      ensureSocketConnected();
      return;
    }

    if (socket && socketReady && !socket.destroyed) {
      if (validated.id && (validated.type === "ping" || validated.type.startsWith("control."))) {
        inflightRequests.set(validated.id, validated);
      }
      socket.write(`${JSON.stringify(validated)}\n`);
      return;
    }

    queuedMessages.push(validated);
    if (queuedMessages.length > 16) {
      queuedMessages.shift();
    }
    ensureSocketConnected();
  }

  function shutdown(code = 0) {
    if (closed) return;
    closed = true;
    if (socket && !socket.destroyed) {
      socket.destroy();
    }
    socket = null;
    onExit(code);
  }

  stdin.on("data", (chunk) => {
    if (closed || !chunk || chunk.length === 0) return;
    stdinBuf = stdinBuf.length === 0 ? Buffer.from(chunk) : Buffer.concat([stdinBuf, chunk]);
    while (stdinBuf.length >= 4) {
      const len = stdinBuf.readUInt32LE(0);
      if (len === 0 || len > MAX_NATIVE_MESSAGE_BYTES) {
        sendToChromeSafe({
          type: "error",
          code: "frame_too_large",
          error: `Native message frame length (${len}) out of bounds.`,
        });
        shutdown(1);
        return;
      }
      if (stdinBuf.length < 4 + len) return;
      const body = stdinBuf.subarray(4, 4 + len).toString("utf8");
      stdinBuf = stdinBuf.subarray(4 + len);
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        sendToChromeSafe({
          type: "error",
          code: "invalid_json",
          error: "Malformed JSON in native message.",
        });
        continue;
      }
      handleChromeMessage(parsed);
    }
  });

  stdin.on("end", () => shutdown(0));
  stdin.on("close", () => shutdown(0));
  stdin.on("error", () => shutdown(1));
  stdout.on("error", () => shutdown(0));

  ensureSocketConnected();
}

if (require.main === module) {
  runStdioHost();
}

module.exports = {
  runStdioHost,
  validateInboundFromChrome,
  validateOutboundToChrome,
};
