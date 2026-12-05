"use strict";

// Shared strict state-and-control-only Native Messaging contract for Ditto Companion
// (P4d, DITTO-3260). Mirrors extensions/ditto-companion/protocol.js on the Node side.
//
// Security invariant: Native Messaging carries ONLY state and control
// (who is driving, take over, hand back, STOP). It NEVER carries cookies,
// page HTML/DOM/text, browsing URLs, request headers, tokens, or credentials.

const NATIVE_HOST_NAME = "ai.omniaura.ditto.companion";
const PROTOCOL_VERSION = 1;
const EXTENSION_ID_RE = /^[a-p]{32}$/;
const ALLOWED_ORIGIN_RE = /^chrome-extension:\/\/([a-p]{32})\/$/;
const MAX_NATIVE_MESSAGE_BYTES = 64 * 1024;
const MAX_SHORT_TEXT = 160;
const MAX_TASK_LABEL = 48;
const MAX_TAB_INDICES = 32;

const CONTROL_STATES = new Set(["agent", "human", "paused"]);

const DISALLOWED_KEY_RE =
  /cookie|html|dom|page|content|body|url|href|header|token|secret|password|passwd|credential|auth|session|storage/i;

const EXTENSION_TO_HOST_ALLOWED_KEYS = Object.freeze({
  hello: new Set(["type", "version"]),
  ping: new Set(["type", "id"]),
  "state.get": new Set(["type", "id"]),
  "control.take_over": new Set(["type", "id", "reason"]),
  "control.hand_back": new Set(["type", "id", "note"]),
  "control.stop": new Set(["type", "id", "reason"]),
});

const HOST_TO_EXTENSION_ALLOWED_KEYS = Object.freeze({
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
});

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

function isValidExtensionId(raw) {
  return typeof raw === "string" && EXTENSION_ID_RE.test(raw.trim());
}

function extensionOriginForId(extensionId) {
  const clean = typeof extensionId === "string" ? extensionId.trim() : "";
  if (!EXTENSION_ID_RE.test(clean)) {
    throw new Error("Invalid Chrome extension ID (expected 32 lowercase characters a-p).");
  }
  return `chrome-extension://${clean}/`;
}

function isValidAllowedOrigin(raw) {
  return typeof raw === "string" && ALLOWED_ORIGIN_RE.test(raw.trim());
}

function sanitizeShortString(value, maxLen = MAX_SHORT_TEXT) {
  if (typeof value !== "string") return "";
  return value.replace(/[\r\n\0]+/g, " ").trim().slice(0, maxLen);
}

function assertNoDisallowedKeys(obj, depth = 0) {
  if (!obj || typeof obj !== "object") return;
  if (depth > 4) {
    throw new Error("Message nesting exceeds maximum depth.");
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      assertNoDisallowedKeys(item, depth + 1);
    }
    return;
  }
  for (const key of Object.keys(obj)) {
    if (DISALLOWED_KEY_RE.test(key)) {
      throw new Error(`Disallowed payload field "${key}" rejected by native messaging contract.`);
    }
    assertNoDisallowedKeys(obj[key], depth + 1);
  }
}

function validateExtensionToHostMessage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Native message must be a JSON object.");
  }
  assertNoDisallowedKeys(raw);
  const type = typeof raw.type === "string" ? raw.type.trim() : "";
  const allowed = EXTENSION_TO_HOST_ALLOWED_KEYS[type];
  if (!allowed) {
    throw new Error(`Unsupported extension message type "${type}".`);
  }
  const out = { type };
  for (const key of Object.keys(raw)) {
    if (key === "type") continue;
    if (!allowed.has(key)) {
      throw new Error(`Unexpected field "${key}" for message type "${type}".`);
    }
    if (key === "version") {
      if (raw.version !== PROTOCOL_VERSION) {
        throw new Error(`Unsupported companion protocol version "${raw.version}".`);
      }
      out.version = PROTOCOL_VERSION;
    } else if (key === "id") {
      const id = sanitizeShortString(raw.id, 64);
      if (!id) throw new Error("Message id must be a non-empty string.");
      out.id = id;
    } else if (key === "reason" || key === "note") {
      const clean = sanitizeShortString(raw[key], MAX_SHORT_TEXT);
      if (clean) out[key] = clean;
    }
  }
  if ((type === "ping" || type === "state.get" || type.startsWith("control.")) && !out.id) {
    out.id = `auto-${Date.now().toString(36)}`;
  }
  return out;
}

function sanitizeStatePayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("state.snapshot requires a state object.");
  }
  assertNoDisallowedKeys(raw);
  for (const key of Object.keys(raw)) {
    if (!STATE_SNAPSHOT_ALLOWED_KEYS.has(key)) {
      throw new Error(`Unexpected state.snapshot field "${key}".`);
    }
  }
  const activeTabIndices = [];
  if (Array.isArray(raw.activeTabIndices)) {
    for (const idx of raw.activeTabIndices) {
      if (Number.isInteger(idx) && idx >= 0 && idx < 1000 && !activeTabIndices.includes(idx)) {
        activeTabIndices.push(idx);
        if (activeTabIndices.length >= MAX_TAB_INDICES) break;
      }
    }
  }
  return {
    desktopOnline: raw.desktopOnline === true,
    relayConnected: raw.relayConnected === true,
    browserRunning: raw.browserRunning === true,
    browserControlEnabled: raw.browserControlEnabled === true,
    controlState: CONTROL_STATES.has(raw.controlState) ? raw.controlState : "paused",
    agentDriving: raw.agentDriving === true,
    localStopped: raw.localStopped === true,
    localStoppedReason: sanitizeShortString(raw.localStoppedReason, 96),
    activeTabIndices,
    taskLabel: sanitizeShortString(raw.taskLabel, MAX_TASK_LABEL),
    computerId: sanitizeShortString(raw.computerId, 80),
    updatedAt: sanitizeShortString(raw.updatedAt, 40),
  };
}

function validateHostToExtensionMessage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Host message must be a JSON object.");
  }
  assertNoDisallowedKeys(raw);
  const type = typeof raw.type === "string" ? raw.type.trim() : "";
  const allowed = HOST_TO_EXTENSION_ALLOWED_KEYS[type];
  if (!allowed) {
    throw new Error(`Unsupported host message type "${type}".`);
  }
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      throw new Error(`Unexpected host field "${key}" for message type "${type}".`);
    }
  }
  if (type === "state.snapshot") {
    return {
      type: "state.snapshot",
      state: sanitizeStatePayload(raw.state),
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
      ...(raw.error ? { error: sanitizeShortString(raw.error, MAX_SHORT_TEXT) } : {}),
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
    error: sanitizeShortString(raw.error, MAX_SHORT_TEXT) || "Native host error.",
  };
}

function encodeNativeMessage(message) {
  const json = Buffer.from(JSON.stringify(message), "utf8");
  if (json.length === 0 || json.length > MAX_NATIVE_MESSAGE_BYTES) {
    throw new Error(`Native message size (${json.length} bytes) exceeds limit.`);
  }
  const header = Buffer.alloc(4);
  header.writeUInt32LE(json.length, 0);
  return Buffer.concat([header, json]);
}

class NativeMessageFrameReader {
  constructor({ onMessage, onError, maxBytes = MAX_NATIVE_MESSAGE_BYTES } = {}) {
    this.onMessage = typeof onMessage === "function" ? onMessage : () => {};
    this.onError = typeof onError === "function" ? onError : () => {};
    this.maxBytes = maxBytes;
    this.buffer = Buffer.alloc(0);
    this.failed = false;
  }

  push(chunk) {
    if (this.failed || !chunk || chunk.length === 0) return;
    this.buffer = this.buffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32LE(0);
      if (length === 0 || length > this.maxBytes) {
        this.failed = true;
        this.buffer = Buffer.alloc(0);
        this.onError(new Error(`Invalid native message frame length (${length}).`));
        return;
      }
      if (this.buffer.length < 4 + length) return;
      const payload = this.buffer.subarray(4, 4 + length).toString("utf8");
      this.buffer = this.buffer.subarray(4 + length);
      let parsed;
      try {
        parsed = JSON.parse(payload);
      } catch {
        this.failed = true;
        this.buffer = Buffer.alloc(0);
        this.onError(new Error("Invalid JSON in native message frame."));
        return;
      }
      this.onMessage(parsed);
      if (this.failed) return;
    }
  }
}

module.exports = {
  ALLOWED_ORIGIN_RE,
  CONTROL_STATES,
  DISALLOWED_KEY_RE,
  EXTENSION_ID_RE,
  MAX_NATIVE_MESSAGE_BYTES,
  NATIVE_HOST_NAME,
  PROTOCOL_VERSION,
  NativeMessageFrameReader,
  assertNoDisallowedKeys,
  encodeNativeMessage,
  extensionOriginForId,
  isValidAllowedOrigin,
  isValidExtensionId,
  sanitizeStatePayload,
  validateExtensionToHostMessage,
  validateHostToExtensionMessage,
};
