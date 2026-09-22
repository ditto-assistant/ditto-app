import { createSignal } from "solid-js"
import { isNativePlatform } from "@/lib/platform"

const [visibleThread, setVisibleThread] = createSignal("")
// The first native mount starts foregrounded; cleanup and remount use the
// controller's authoritative Capacitor lifecycle state.
let nativeAppActive = true

export function setVisibleNotificationThread(
  graphId: string,
  sessionId: string
): void {
  setVisibleThread(sessionId ? `${graphId}:${sessionId}` : "")
}

export function setNotificationAppActive(active: boolean): void {
  nativeAppActive = active
}

export function nativeNotificationAppIsActive(): boolean {
  return !isNativePlatform() || nativeAppActive
}

/** Event-time presence shared by inbox, socket and foreground native delivery.
 * A selected thread is not necessarily on screen: ChatFeed clears this scope
 * while another surface covers it and when it unmounts.
 */
export function isVisibleNotificationThread(
  threadKey: string | undefined
): boolean {
  return Boolean(
    threadKey &&
    visibleThread() === threadKey &&
    typeof document !== "undefined" &&
    document.visibilityState === "visible" &&
    nativeNotificationAppIsActive()
  )
}

export function isViewedTurnCompletion(
  kind: string,
  graphId: string,
  sessionId: string
): boolean {
  return (
    kind === "turn_completed" &&
    !!sessionId &&
    isVisibleNotificationThread(`${graphId}:${sessionId}`)
  )
}
