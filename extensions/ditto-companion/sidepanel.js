import {
  FULL_APP_URL,
  SIDEPANEL_APP_URL,
  createDefaultCompanionState,
} from "./protocol.js"

// Security invariant: sidepanel.js NEVER registers a window "message" listener
// from the embedded https://app.heyditto.ai iframe. Web origins have zero access
// to Native Messaging or extension APIs (Hacktron Atlas lesson).

const statusDot = document.getElementById("status-dot")
const statusLabel = document.getElementById("status-label")
const btnTakeOver = document.getElementById("btn-take-over")
const btnHandBack = document.getElementById("btn-hand-back")
const btnStop = document.getElementById("btn-stop")
const btnReload = document.getElementById("btn-reload")
const btnOpenTab = document.getElementById("btn-open-tab")
const noticeBar = document.getElementById("notice-bar")
const noticeText = document.getElementById("notice-text")
const btnReconnect = document.getElementById("btn-reconnect")
const chatFrame = document.getElementById("ditto-chat-frame")

let currentState = createDefaultCompanionState()
let busy = false
let stopBusy = false
let wasDesktopOnline = false
let transientNotice = ""
let transientTone = "warn"

function setBusy(next) {
  busy = next
  btnTakeOver.disabled = next
  btnHandBack.disabled = next
  // Never disable STOP during another in-flight action; the Mac-local kill
  // switch must stay immediately reachable even if Take over / Hand back stalls.
}

function showNotice(text, tone = "warn", showRetry = false) {
  if (!text) {
    noticeBar.classList.add("hidden")
    noticeText.textContent = ""
    btnReconnect.classList.add("hidden")
    return
  }
  noticeBar.dataset.tone = tone
  noticeText.textContent = text
  noticeBar.classList.remove("hidden")
  btnReconnect.classList.toggle("hidden", !showRetry)
}

function render(state) {
  currentState = state || createDefaultCompanionState()

  const desktopOnline =
    currentState.nativeConnected && currentState.desktopOnline
  const isStopped = currentState.localStopped
  const isHuman = currentState.controlState === "human"
  const isPaused = currentState.controlState === "paused"
  const isDriving =
    currentState.agentDriving && currentState.controlState === "agent"

  if (!desktopOnline) {
    statusDot.dataset.state = "offline"
    statusLabel.textContent = "Ditto Desktop offline"
  } else if (isStopped) {
    statusDot.dataset.state = "stopped"
    statusLabel.textContent = "STOPPED on this Mac"
  } else if (isDriving) {
    statusDot.dataset.state = "driving"
    statusLabel.textContent = currentState.taskLabel
      ? `Ditto · ${currentState.taskLabel}`
      : "Ditto is driving"
  } else if (isHuman) {
    statusDot.dataset.state = "human"
    statusLabel.textContent = "You have control"
  } else if (isPaused) {
    statusDot.dataset.state = "paused"
    statusLabel.textContent = "Agent paused"
  } else {
    statusDot.dataset.state = "ready"
    statusLabel.textContent = "Ditto ready"
  }

  const showTakeOver =
    desktopOnline &&
    !isStopped &&
    currentState.controlState === "agent" &&
    (currentState.agentDriving ||
      currentState.relayConnected ||
      currentState.browserControlEnabled)
  const showHandBack = desktopOnline && !isStopped && (isHuman || isPaused)
  const showStop = desktopOnline && !isStopped

  btnTakeOver.classList.toggle("hidden", !showTakeOver)
  btnHandBack.classList.toggle("hidden", !showHandBack)
  btnStop.classList.toggle("hidden", !showStop)

  if (transientNotice) {
    showNotice(transientNotice, transientTone, !desktopOnline)
  } else if (isStopped) {
    showNotice(
      "Local computer control is stopped. Resume it in Ditto Desktop or the menu bar.",
      "danger",
      false
    )
  } else if (!desktopOnline) {
    showNotice(
      "Open Ditto Desktop and enable the Companion native host to see live agent status and Take over controls.",
      "warn",
      true
    )
  } else {
    showNotice("")
  }
}

async function runAction(type, extra = {}) {
  const isStop = type === "stop"
  if (isStop) {
    if (stopBusy) return
    stopBusy = true
    btnStop.disabled = true
  } else {
    if (busy) return
    setBusy(true)
  }
  transientNotice = ""
  try {
    const response = await chrome.runtime.sendMessage({ type, ...extra })
    if (!response?.ok) {
      transientTone = response?.code === "local_stopped" ? "danger" : "warn"
      transientNotice =
        response?.error || "Could not complete that action in Ditto Desktop."
      render(currentState)
    } else {
      if (response.localOnly) {
        transientTone = "warn"
        transientNotice =
          "Applied locally on this Mac (cloud relay is disconnected)."
      }
      try {
        const latest = await chrome.runtime.sendMessage({ type: "get_state" })
        if (latest?.ok && latest.state) {
          render(latest.state)
        } else {
          render(currentState)
        }
      } catch {
        // Keep the action's own outcome; live state will refresh on next push.
        render(currentState)
      }
    }
  } catch {
    transientTone = "warn"
    transientNotice = "Could not reach HeyDitto Companion background service."
    render(currentState)
  } finally {
    if (isStop) {
      stopBusy = false
      btnStop.disabled = false
    } else {
      setBusy(false)
    }
  }
}

btnTakeOver.addEventListener("click", () => {
  void runAction("take_over", { reason: "side_panel_take_over" })
})

btnHandBack.addEventListener("click", () => {
  void runAction("hand_back")
})

btnStop.addEventListener("click", () => {
  void runAction("stop", { reason: "side_panel_stop" })
})

btnReconnect.addEventListener("click", () => {
  transientNotice = ""
  void runAction("reconnect")
})

btnReload.addEventListener("click", () => {
  chatFrame.src = SIDEPANEL_APP_URL
})

btnOpenTab.addEventListener("click", () => {
  window.open(FULL_APP_URL, "_blank", "noopener,noreferrer")
})

let panelPort = null
let panelReconnectTimer = null

function connectPanelPort() {
  if (panelReconnectTimer !== null) {
    clearTimeout(panelReconnectTimer)
    panelReconnectTimer = null
  }
  try {
    const port = chrome.runtime.connect({ name: "ditto-sidepanel" })
    panelPort = port
    port.onMessage.addListener((msg) => {
      if (panelPort !== port) return
      if (msg?.type === "companion.state" && msg.state) {
        const isNowOnline = Boolean(
          msg.state.nativeConnected && msg.state.desktopOnline
        )
        if (!wasDesktopOnline && isNowOnline) {
          transientNotice = ""
        }
        wasDesktopOnline = isNowOnline
        render(msg.state)
      }
    })
    port.onDisconnect.addListener(() => {
      if (panelPort !== port) return
      panelPort = null
      panelReconnectTimer = setTimeout(connectPanelPort, 1_000)
    })
  } catch {
    panelReconnectTimer = setTimeout(connectPanelPort, 2_000)
  }
}

connectPanelPort()

void chrome.runtime
  .sendMessage({ type: "get_state" })
  .then((res) => {
    if (res?.ok && res.state) {
      wasDesktopOnline = Boolean(
        res.state.nativeConnected && res.state.desktopOnline
      )
      render(res.state)
    }
  })
  .catch(() => {
    render(currentState)
  })
