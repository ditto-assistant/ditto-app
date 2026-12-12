import {
  NATIVE_HOST_NAME,
  PROTOCOL_VERSION,
  createDefaultCompanionState,
  sanitizeInboundMessage,
  sanitizeOutboundMessage,
} from "./protocol.js"

const PANEL_PORT_NAME = "ditto-sidepanel"
const RECONNECT_INITIAL_MS = 1_500
const RECONNECT_MAX_MS = 30_000
const REQUEST_TIMEOUT_MS = 10_000

let nativePort = null
let reconnectTimer = null
let reconnectDelayMs = RECONNECT_INITIAL_MS
let dittoGroupId = null
let state = createDefaultCompanionState()
const panelPorts = new Set()
const pendingRequests = new Map()
let reqCounter = 0

function nextRequestId(prefix = "req") {
  reqCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${reqCounter}`
}

function broadcastState() {
  const payload = { type: "companion.state", state: { ...state } }
  for (const port of panelPorts) {
    try {
      port.postMessage(payload)
    } catch {
      panelPorts.delete(port)
    }
  }
}

async function updateActionBadge() {
  if (!chrome.action) return
  try {
    if (state.localStopped) {
      await chrome.action.setBadgeText({ text: "STOP" })
      await chrome.action.setBadgeBackgroundColor({ color: "#dc2626" })
      await chrome.action.setTitle({
        title: "HeyDitto Companion — STOPPED on this Mac",
      })
      return
    }
    if (state.agentDriving && state.controlState === "agent") {
      await chrome.action.setBadgeText({ text: "AI" })
      await chrome.action.setBadgeBackgroundColor({ color: "#0891b2" })
      await chrome.action.setTitle({
        title: "HeyDitto Companion — Agent is driving",
      })
      return
    }
    if (state.controlState === "human") {
      await chrome.action.setBadgeText({ text: "YOU" })
      await chrome.action.setBadgeBackgroundColor({ color: "#d97706" })
      await chrome.action.setTitle({
        title: "HeyDitto Companion — You have control",
      })
      return
    }
    if (state.controlState === "paused") {
      await chrome.action.setBadgeText({ text: "II" })
      await chrome.action.setBadgeBackgroundColor({ color: "#64748b" })
      await chrome.action.setTitle({
        title: "HeyDitto Companion — Agent paused",
      })
      return
    }
    await chrome.action.setBadgeText({ text: "" })
    await chrome.action.setTitle({ title: "Open HeyDitto Companion" })
  } catch {
    // Badge APIs are best-effort; never fail state updates.
  }
}

function resolveGroupPresentation() {
  if (state.localStopped) {
    return { title: "Ditto · Stopped", color: "red" }
  }
  if (state.controlState === "human") {
    return { title: "Ditto · You", color: "yellow" }
  }
  if (state.controlState === "paused") {
    return { title: "Ditto · Paused", color: "grey" }
  }
  if (state.agentDriving) {
    const suffix = state.taskLabel ? ` · ${state.taskLabel}` : ""
    return { title: `Ditto${suffix}`, color: "cyan" }
  }
  return { title: "Ditto", color: "grey" }
}

async function syncAgentTabGroup() {
  if (!chrome.tabs || !chrome.tabGroups) return
  try {
    // Verify tracked group still exists before querying tabs.
    let trackedWindowId = null
    if (dittoGroupId !== null) {
      try {
        const existingGroup = await chrome.tabGroups.get(dittoGroupId)
        if (typeof existingGroup?.windowId === "number") {
          trackedWindowId = existingGroup.windowId
        }
      } catch {
        dittoGroupId = null
      }
    }

    // Query only tab metadata permitted without the "tabs" permission
    // (id, index, windowId, active, groupId — never url or title), strictly
    // scoped to a single normal browser window. Prefer the tracked Ditto
    // group's window whenever it still exists so focusing another window
    // does not remap indices onto unrelated tabs.
    let windowTabs = []
    if (trackedWindowId !== null) {
      windowTabs = await chrome.tabs.query({
        windowId: trackedWindowId,
        windowType: "normal",
      })
    }
    if (!Array.isArray(windowTabs) || windowTabs.length === 0) {
      windowTabs = await chrome.tabs.query({
        lastFocusedWindow: true,
        windowType: "normal",
      })
    }
    if (!Array.isArray(windowTabs) || windowTabs.length === 0) {
      const normalTabs = await chrome.tabs.query({ windowType: "normal" })
      if (Array.isArray(normalTabs) && normalTabs.length > 0) {
        const fallbackWindowId = normalTabs[0].windowId
        windowTabs = normalTabs.filter((t) => t.windowId === fallbackWindowId)
      }
    }
    if (!Array.isArray(windowTabs) || windowTabs.length === 0) return

    const scopeWindowId = windowTabs[0].windowId
    const scopedTabs = windowTabs.filter((t) => t.windowId === scopeWindowId)

    const targetTabIds = []
    if (state.agentDriving) {
      if (
        Array.isArray(state.activeTabIndices) &&
        state.activeTabIndices.length > 0
      ) {
        const indexSet = new Set(state.activeTabIndices)
        for (const tab of scopedTabs) {
          if (typeof tab.id === "number" && indexSet.has(tab.index)) {
            targetTabIds.push(tab.id)
          }
        }
      } else {
        // When tab-strip order is ambiguous across multiple tabs, group the
        // window's active tab rather than guessing from CDP target order.
        const activeTab = scopedTabs.find(
          (tab) => tab.active && typeof tab.id === "number"
        )
        if (activeTab) {
          targetTabIds.push(activeTab.id)
        }
      }
    }

    const presentation = resolveGroupPresentation()

    if (targetTabIds.length > 0) {
      const canReuseTrackedGroup =
        dittoGroupId !== null &&
        (trackedWindowId === null || trackedWindowId === scopeWindowId)
      const groupOptions = canReuseTrackedGroup
        ? { groupId: dittoGroupId, tabIds: targetTabIds }
        : { tabIds: targetTabIds }
      dittoGroupId = await chrome.tabs.group(groupOptions)
      await chrome.tabGroups.update(dittoGroupId, {
        ...presentation,
        collapsed: false,
      })
      return
    }

    if (dittoGroupId !== null) {
      await chrome.tabGroups.update(dittoGroupId, presentation).catch(() => {})
    }
  } catch {
    // Tab group updates are best-effort (e.g. window closed mid-update).
  }
}

function applyState(nextState) {
  state = { ...nextState }
  broadcastState()
  void updateActionBadge()
  void syncAgentTabGroup()
}

function clearReconnectTimer() {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
}

function scheduleReconnect() {
  if (reconnectTimer !== null) return
  const delay = reconnectDelayMs
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, RECONNECT_MAX_MS)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    ensureNativeConnection()
  }, delay)
}

function rejectAllPending(code, error) {
  for (const [id, entry] of pendingRequests.entries()) {
    clearTimeout(entry.timer)
    entry.resolve({ ok: false, id, code, error })
  }
  pendingRequests.clear()
}

function handleNativeMessage(raw) {
  const msg = sanitizeInboundMessage(raw)
  if (!msg) return
  if (msg.type === "state.snapshot") {
    reconnectDelayMs = RECONNECT_INITIAL_MS
    applyState(msg.state)
    return
  }
  if (msg.type === "control.result") {
    const entry = msg.id ? pendingRequests.get(msg.id) : null
    if (entry) {
      clearTimeout(entry.timer)
      pendingRequests.delete(msg.id)
      entry.resolve(msg)
    }
    if (msg.controlState || typeof msg.localStopped === "boolean") {
      const nextControlState = msg.controlState || state.controlState
      const nextLocalStopped =
        typeof msg.localStopped === "boolean"
          ? msg.localStopped
          : state.localStopped
      applyState({
        ...state,
        controlState: nextControlState,
        localStopped: nextLocalStopped,
        agentDriving:
          !nextLocalStopped &&
          nextControlState === "agent" &&
          state.agentDriving,
      })
    }
    return
  }
  if (msg.type === "pong" || msg.type === "error") {
    const entry = msg.id ? pendingRequests.get(msg.id) : null
    if (entry) {
      clearTimeout(entry.timer)
      pendingRequests.delete(msg.id)
      entry.resolve(
        msg.type === "pong"
          ? { ok: true, id: msg.id, ts: msg.ts }
          : { ok: false, id: msg.id, code: msg.code, error: msg.error }
      )
    }
  }
}

function postNative(payload) {
  const sanitized = sanitizeOutboundMessage(payload)
  if (!nativePort) {
    throw new Error("Native messaging host is not connected.")
  }
  nativePort.postMessage(sanitized)
  return sanitized
}

function ensureNativeConnection() {
  if (nativePort) return true
  clearReconnectTimer()
  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST_NAME)
    nativePort = port
    port.onMessage.addListener((raw) => {
      if (nativePort !== port) return
      handleNativeMessage(raw)
    })
    port.onDisconnect.addListener(() => {
      if (nativePort !== port) return
      const errMsg =
        chrome.runtime.lastError?.message || "Native host disconnected."
      nativePort = null
      rejectAllPending("native_disconnected", errMsg)
      applyState({
        ...createDefaultCompanionState(),
        lastError: errMsg,
      })
      scheduleReconnect()
    })
    postNative({ type: "hello", version: PROTOCOL_VERSION })
    postNative({ type: "state.get", id: nextRequestId("state") })
    return true
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    nativePort = null
    applyState({
      ...createDefaultCompanionState(),
      lastError: errMsg,
    })
    scheduleReconnect()
    return false
  }
}

function sendControlRequest(payload) {
  if (!ensureNativeConnection()) {
    return Promise.resolve({
      ok: false,
      code: "native_unavailable",
      error: state.lastError || "Ditto Desktop native host is not connected.",
    })
  }
  const id = nextRequestId("ctrl")
  let sanitized
  try {
    sanitized = sanitizeOutboundMessage({ ...payload, id })
  } catch (err) {
    return Promise.resolve({
      ok: false,
      code: "invalid_message",
      error: err instanceof Error ? err.message : String(err),
    })
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingRequests.delete(id)
      resolve({
        ok: false,
        id,
        code: "timeout",
        error: "Timed out waiting for Ditto Desktop.",
      })
    }, REQUEST_TIMEOUT_MS)
    pendingRequests.set(id, { resolve, timer })
    try {
      nativePort.postMessage(sanitized)
    } catch (err) {
      clearTimeout(timer)
      pendingRequests.delete(id)
      resolve({
        ok: false,
        id,
        code: "native_send_failed",
        error: err instanceof Error ? err.message : String(err),
      })
    }
  })
}

async function handleInternalAction(msg) {
  if (!msg || typeof msg !== "object") {
    return { ok: false, code: "invalid_request" }
  }
  switch (msg.type) {
    case "get_state":
      ensureNativeConnection()
      return { ok: true, state: { ...state } }
    case "reconnect":
      if (nativePort) {
        try {
          nativePort.disconnect()
        } catch {
          // Ignore disconnect errors.
        }
        nativePort = null
      }
      reconnectDelayMs = RECONNECT_INITIAL_MS
      ensureNativeConnection()
      return { ok: true, state: { ...state } }
    case "take_over":
      return sendControlRequest({
        type: "control.take_over",
        reason:
          typeof msg.reason === "string" ? msg.reason : "side_panel_take_over",
      })
    case "hand_back":
      return sendControlRequest({
        type: "control.hand_back",
        note: typeof msg.note === "string" ? msg.note : "",
      })
    case "stop":
      return sendControlRequest({
        type: "control.stop",
        reason: typeof msg.reason === "string" ? msg.reason : "side_panel_stop",
      })
    case "ping":
      return sendControlRequest({ type: "ping" })
    default:
      return { ok: false, code: "unsupported_action" }
  }
}

// Configure Chrome toolbar icon click to toggle the native Ditto side panel.
if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => {})
}

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch(() => {})
  }
  ensureNativeConnection()
})

chrome.runtime.onStartup.addListener(() => {
  ensureNativeConnection()
})

chrome.runtime.onConnect.addListener((port) => {
  // Strictly accept connections only from this extension's own pages.
  if (port.sender?.id !== chrome.runtime.id || port.name !== PANEL_PORT_NAME) {
    try {
      port.disconnect()
    } catch {
      // Ignore.
    }
    return
  }
  panelPorts.add(port)
  port.onDisconnect.addListener(() => {
    panelPorts.delete(port)
  })
  ensureNativeConnection()
  try {
    port.postMessage({ type: "companion.state", state: { ...state } })
  } catch {
    panelPorts.delete(port)
  }
})

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Strictly refuse messages from any other extension or web origin.
  if (sender?.id !== chrome.runtime.id) {
    sendResponse({ ok: false, code: "unauthorized_sender" })
    return false
  }
  void handleInternalAction(msg).then(sendResponse)
  return true
})

ensureNativeConnection()
