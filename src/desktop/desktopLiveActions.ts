import { getOwner, runWithOwner } from "solid-js"
import type {
  LiveClientActionResult,
  LiveClientContextMessage,
} from "@/lib/liveClientActions"
import type { DittoDesktopComputerLiveAPI } from "@/types/desktop"

// Ported from ditto-desktop renderer/desktopLiveActions.ts@d30f753.
// Contract 3 (ditto-desktop docs/ditto/live-mode.md): web orchestrator actions
// run in this window through ditto-app's own `createLiveClientActions`, exactly
// as LiveModeContext uses it, so the ledger, context-before-result ordering,
// history steps and agent refetch are ditto-app's. desktop/runtime/src/live/
// live-bridge.cjs reaches this shim with executeJavaScript on the main window.
interface DesktopLiveShim {
  /** The aura's socket started (or lost) its session. */
  setReady(ready: boolean): Promise<boolean>
  /** One `client_action` frame; resolves with the result and the context sent right before it. */
  handle(frame: unknown): Promise<{
    result: LiveClientActionResult
    context: LiveClientContextMessage | null
  } | null>
  context(): LiveClientContextMessage | null
}
declare global {
  interface Window {
    __dittoDesktopLive?: DesktopLiveShim
  }
}

// Under the server's 90 s prompt wait; a resent id that is still running gets
// no second reply from ditto-app, so this bounds the main-process call.
const HANDLE_TIMEOUT_MS = 88_000

type LiveClientActionsModule = typeof import("@/lib/liveClientActions")

export function connectDesktopLiveActions(
  desktop: Pick<DittoDesktopComputerLiveAPI, "liveClientContext">,
  load: () => Promise<LiveClientActionsModule> = () =>
    import("@/lib/liveClientActions")
): () => void {
  if (typeof window === "undefined") return () => {}
  const push = (message: LiveClientContextMessage) =>
    desktop.liveClientContext(message)
  // createLiveClientActions sets up effects, so it needs this component's owner.
  const owner = getOwner()
  let ready = false
  let claimed = ""
  const loading = load().then(
    (module) => {
      const actions = runWithOwner(owner, () =>
        module.createLiveClientActions({
          driver: module.liveActionDriver,
          sessionReady: () => ready,
          // Debounced and session-start contexts go to the aura on their own.
          // The one ditto-app sends right before a result travels with that
          // result instead, so the aura can keep the order on its socket.
          sendContext: (message) => {
            const serialized = JSON.stringify(message)
            queueMicrotask(() => {
              if (serialized !== claimed) push(message)
              claimed = ""
            })
          },
        })
      )
      return actions ? { module, actions } : null
    },
    () => null
  )
  const context = (
    module: LiveClientActionsModule
  ): LiveClientContextMessage | null => {
    const driver = module.liveActionDriver()
    return driver ? module.buildClientContext(driver.snapshot()) : null
  }
  let current: LiveClientActionsModule | null = null
  void loading.then((loaded) => {
    current = loaded?.module ?? null
  })

  const shim: DesktopLiveShim = {
    async setReady(value) {
      const loaded = await loading
      const wasReady = ready
      ready = value
      if (value) loaded?.actions.sessionStarted()
      else if (wasReady) loaded?.actions.sessionEnded()
      return Boolean(loaded)
    },
    async handle(frame) {
      const loaded = await loading
      if (!loaded) return null
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), HANDLE_TIMEOUT_MS)
        loaded.actions.handle(frame, (result) => {
          clearTimeout(timer)
          const sent = context(loaded.module)
          // ditto-app's pre-result send ran synchronously just before this
          // reply; its microtask (queued first) sees the claim and skips.
          claimed = sent ? JSON.stringify(sent) : ""
          queueMicrotask(() => {
            claimed = ""
          })
          resolve({ result, context: sent })
        })
      })
    },
    context: () => (current ? context(current) : null),
  }
  window.__dittoDesktopLive = shim
  return () => {
    ready = false
    if (window.__dittoDesktopLive === shim) delete window.__dittoDesktopLive
  }
}
