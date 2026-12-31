import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"

import { liveSocketTarget } from "../src/lib/liveSocketTarget"

// Channel names are repeated from computerLive.ts: the preload bundle must not
// import main-process code.
const CHANNEL = "desktop:computer-live"
const EVENT_CHANNEL = "desktop:computer-live-event"
const CLIENT_CONTEXT_CHANNEL = "ditto-live:client-context"

type OverlayAction =
  | "toggle-mute"
  | "stop"
  | "restart"
  | "toggle-computer-use"
  | "toggle-camera"
  | "focus-app"
  | "approve"
  | "decline"

const OVERLAY_ACTIONS = new Set<OverlayAction>([
  "toggle-mute",
  "stop",
  "restart",
  "toggle-computer-use",
  "toggle-camera",
  "focus-app",
  "approve",
  "decline",
])

type ComputerLiveEvent =
  | { type: "computer-enabled"; enabled: boolean }
  | { type: "live-active"; active: boolean }
  | { type: "live-state"; state: string }
  | { type: "live-token-request"; id: string }
  | { type: "live-toggle-request" }
  | { type: "live-stop-request"; reason: string }
  | { type: "overlay-action"; action: OverlayAction }
  | { type: "overlay-gone"; reason: string }

function isEvent(value: unknown): value is ComputerLiveEvent {
  if (!value || typeof value !== "object") return false
  const event = value as Record<string, unknown>
  switch (event.type) {
    case "computer-enabled":
      return typeof event.enabled === "boolean"
    case "live-active":
      return typeof event.active === "boolean"
    case "live-state":
      return typeof event.state === "string"
    case "live-token-request":
      return typeof event.id === "string"
    case "live-toggle-request":
      return true
    case "live-stop-request":
      return typeof event.reason === "string"
    case "overlay-action":
      return (
        typeof event.action === "string" &&
        OVERLAY_ACTIONS.has(event.action as OverlayAction)
      )
    case "overlay-gone":
      return typeof event.reason === "string"
    default:
      return false
  }
}

const listeners = new Set<(event: ComputerLiveEvent) => void>()
// Main can ask for a token before the renderer has subscribed.
const pendingTokenRequests: string[] = []
ipcRenderer.on(EVENT_CHANNEL, (_event: IpcRendererEvent, value: unknown) => {
  if (!isEvent(value)) return
  const tokenRequest = value.type === "live-token-request"
  if (tokenRequest && ![...listeners].length) {
    if (pendingTokenRequests.length < 8) pendingTokenRequests.push(value.id)
    return
  }
  for (const listener of listeners) listener(value)
})

const invoke = (operation: string, ...args: unknown[]) =>
  ipcRenderer.invoke(CHANNEL, operation, ...args)

// Every operation main accepts, and nothing else (see computer-live-host.cjs).
export const computerLivePreload = Object.freeze({
  status: () => invoke("status"),
  setAvailable: (available: boolean) =>
    invoke("set-available", available === true),
  setSignedIn: (signedIn: boolean, uid?: string) =>
    invoke(
      "set-signed-in",
      signedIn === true,
      ...(typeof uid === "string" ? [uid] : [])
    ),
  openSetup: () => invoke("open-setup"),
  revoke: () => invoke("revoke"),
  liveToggle: () => invoke("live-toggle"),
  liveStatus: () => invoke("live-status"),
  liveStop: () => invoke("live-stop"),
  liveTokenReply: (id: string, reply: { token?: string; error?: string }) =>
    invoke("live-token", String(id), {
      ...(typeof reply?.token === "string" ? { token: reply.token } : {}),
      ...(typeof reply?.error === "string"
        ? { error: reply.error.slice(0, 300) }
        : {}),
    }),
  overlayOpen: () => invoke("overlay-open"),
  overlayClose: () => invoke("overlay-close"),
  overlayUpdate: (snapshot: unknown) => invoke("overlay-update", snapshot),
  focusMainWindow: () => invoke("focus-main"),
  // A page cannot call "accept" through IPC. Issue a single-use function
  // during synchronous delivery of the corresponding production server frame.
  openVoiceSocket: (
    url: string,
    relay: (kind: string, data?: string, step?: () => Promise<unknown>) => void
  ) => {
    const target = new URL(url)
    if (
      target.origin !== "wss://api.heyditto.ai" ||
      target.pathname !== "/api/v2/realtime/ws" ||
      target.username ||
      target.password ||
      target.searchParams.get("client_caps") !== "delegated_task,desktop_offer"
    )
      return null
    const connection = liveSocketTarget(target.href)
    const socket = new WebSocket(connection.url, connection.protocols)
    socket.onopen = () => relay("open")
    socket.onerror = () => relay("error")
    socket.onclose = (event) => relay("close", String(event.code))
    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return
      let type: unknown
      try {
        type = JSON.parse(event.data).type
      } catch {
        return
      }
      const step =
        type === "desktop_offer"
          ? "offer"
          : type === "desktop_offer_accepted"
            ? "accept"
            : null
      if (!step) {
        relay("message", event.data)
        return
      }
      let valid = true
      try {
        relay("message", event.data, async () => {
          if (!valid || socket.readyState !== WebSocket.OPEN)
            return { ok: false, code: "unavailable" }
          valid = false
          return invoke("computer-voice", step)
        })
      } finally {
        valid = false
      }
    }
    return {
      readyState: () => socket.readyState,
      bufferedAmount: () => socket.bufferedAmount,
      send: (data: string) => socket.send(data),
      close: () => socket.close(),
    }
  },
  computerSessionStart: () => invoke("computer-session-start"),
  computerSessionStop: (reason?: string) =>
    invoke(
      "computer-session-stop",
      typeof reason === "string" ? reason.slice(0, 80) : "stopped"
    ),
  captureScreen: (options?: { maxWidth?: number; quality?: number }) =>
    invoke("computer-capture", options ?? {}),
  frontmost: () => invoke("computer-frontmost"),
  runComputerTool: (name: string, args: unknown) =>
    invoke("computer-tool", String(name), args ?? {}),
  // ditto-app's client_context messages, forwarded to the aura by live-bridge.
  liveClientContext: (message: unknown) =>
    ipcRenderer.send(CLIENT_CONTEXT_CHANNEL, message),
  onEvent(callback: (event: ComputerLiveEvent) => void): () => void {
    listeners.add(callback)
    for (const id of pendingTokenRequests.splice(0))
      callback({ type: "live-token-request", id })
    return () => listeners.delete(callback)
  },
})
