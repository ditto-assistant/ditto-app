// Strict state-and-control-only wire contract between Ditto Companion and
// Ditto Desktop's Native Messaging host (P4d, DITTO-3260).
//
// Security invariant: this protocol NEVER carries cookies, page HTML/DOM/text,
// browsing URLs, request headers, tokens, or credentials in either direction.

export const NATIVE_HOST_NAME = "ai.omniaura.ditto.companion"
export const PROTOCOL_VERSION = 1
export const SIDEPANEL_APP_URL =
  "https://app.heyditto.ai/?surface=chrome-sidepanel"
export const FULL_APP_URL = "https://app.heyditto.ai/"

export const CONTROL_STATES = new Set(["agent", "human", "paused"])

const OUTBOUND_ALLOWED_KEYS = {
  hello: new Set(["type", "version"]),
  ping: new Set(["type", "id"]),
  "state.get": new Set(["type", "id"]),
  "control.take_over": new Set(["type", "id", "reason"]),
  "control.hand_back": new Set(["type", "id", "note"]),
  "control.stop": new Set(["type", "id", "reason"]),
}

const DISALLOWED_KEY_RE =
  /cookie|html|dom|page|content|body|url|href|header|token|secret|password|passwd|credential|auth|session|storage/i

const MAX_SHORT_TEXT = 160
const MAX_TASK_LABEL = 48
const MAX_TAB_INDICES = 32

export function createDefaultCompanionState() {
  return {
    desktopOnline: false,
    nativeConnected: false,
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
    updatedAt: "",
    lastError: "",
  }
}

function sanitizeShortString(value, maxLen = MAX_SHORT_TEXT) {
  if (typeof value !== "string") return ""
  return value
    .replace(/[\r\n\0]+/g, " ")
    .trim()
    .slice(0, maxLen)
}

export function sanitizeOutboundMessage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Companion message must be an object.")
  }
  const type = typeof raw.type === "string" ? raw.type.trim() : ""
  const allowedKeys = OUTBOUND_ALLOWED_KEYS[type]
  if (!allowedKeys) {
    throw new Error(`Unsupported companion message type "${type}".`)
  }
  const out = { type }
  for (const key of Object.keys(raw)) {
    if (key === "type") continue
    if (!allowedKeys.has(key) || DISALLOWED_KEY_RE.test(key)) {
      throw new Error(`Disallowed companion message field "${key}".`)
    }
    const val = raw[key]
    if (key === "version") {
      out.version = PROTOCOL_VERSION
    } else if (key === "id") {
      const cleanId = sanitizeShortString(val, 64)
      if (!cleanId) throw new Error("Message id must be a non-empty string.")
      out.id = cleanId
    } else if (key === "reason" || key === "note") {
      const clean = sanitizeShortString(val, MAX_SHORT_TEXT)
      if (clean) out[key] = clean
    }
  }
  return out
}

export function sanitizeStateSnapshot(raw) {
  const base = createDefaultCompanionState()
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return base
  }
  const controlState = CONTROL_STATES.has(raw.controlState)
    ? raw.controlState
    : "paused"
  const rawTabs = Array.isArray(raw.activeTabIndices)
    ? raw.activeTabIndices
    : []
  const activeTabIndices = []
  for (const idx of rawTabs) {
    if (
      Number.isInteger(idx) &&
      idx >= 0 &&
      idx < 1000 &&
      !activeTabIndices.includes(idx)
    ) {
      activeTabIndices.push(idx)
      if (activeTabIndices.length >= MAX_TAB_INDICES) break
    }
  }
  return {
    desktopOnline: raw.desktopOnline === true,
    nativeConnected: true,
    relayConnected: raw.relayConnected === true,
    browserRunning: raw.browserRunning === true,
    browserControlEnabled: raw.browserControlEnabled === true,
    controlState,
    agentDriving: raw.agentDriving === true,
    localStopped: raw.localStopped === true,
    localStoppedReason: sanitizeShortString(raw.localStoppedReason, 96),
    activeTabIndices,
    taskLabel: sanitizeShortString(raw.taskLabel, MAX_TASK_LABEL),
    computerId: sanitizeShortString(raw.computerId, 80),
    updatedAt: sanitizeShortString(raw.updatedAt, 40),
    lastError: "",
  }
}

export function sanitizeInboundMessage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null
  }
  const type = typeof raw.type === "string" ? raw.type.trim() : ""
  if (type === "state.snapshot") {
    return {
      type: "state.snapshot",
      state: sanitizeStateSnapshot(raw.state),
    }
  }
  if (type === "control.result") {
    return {
      type: "control.result",
      id: sanitizeShortString(raw.id, 64),
      ok: raw.ok === true,
      action: sanitizeShortString(raw.action, 32),
      controlState: CONTROL_STATES.has(raw.controlState)
        ? raw.controlState
        : undefined,
      localStopped:
        typeof raw.localStopped === "boolean" ? raw.localStopped : undefined,
      localOnly: raw.localOnly === true,
      code: sanitizeShortString(raw.code, 48),
      error: sanitizeShortString(raw.error, MAX_SHORT_TEXT),
    }
  }
  if (type === "pong") {
    return {
      type: "pong",
      id: sanitizeShortString(raw.id, 64),
      ts: Number.isFinite(raw.ts) ? raw.ts : Date.now(),
    }
  }
  if (type === "error") {
    return {
      type: "error",
      id: sanitizeShortString(raw.id, 64),
      code: sanitizeShortString(raw.code, 48),
      error: sanitizeShortString(raw.error, MAX_SHORT_TEXT),
    }
  }
  return null
}
