import { createSignal } from "solid-js"
import type { DittoDesktopComputerLiveAPI } from "@/types/desktop"
import { computerLiveValue, onComputerLiveEvent } from "./desktopComputerLive"

// Ported from ditto-desktop renderer/liveLauncherState.ts@d30f753.
// Main pushes `live-active` on every transition, whichever entry point
// (Cmd+Shift+L, the composer launcher, Alt+L) caused it. The initial status
// read can resolve after a push; a push is newer, so a late status never
// overrides it.
export function followLiveActive(
  desktop: Pick<DittoDesktopComputerLiveAPI, "liveStatus" | "onEvent">,
  set: (active: boolean) => void
): () => void {
  let pushed = false
  let disposed = false
  const unsubscribe = onComputerLiveEvent(
    desktop as DittoDesktopComputerLiveAPI,
    "live-active",
    ({ active }) => {
      pushed = true
      if (!disposed) set(active)
    }
  )
  desktop.liveStatus().then(
    (status) => {
      if (!pushed && !disposed) set(!!computerLiveValue(status)?.active)
    },
    () => {}
  )
  return () => {
    disposed = true
    unsubscribe()
  }
}

// Whether Live starts in the desktop aura rather than ditto-app's in-window
// session: the shell has the bridge and this account has `desktop_live_mode`.
// DesktopComputerController owns both signals.
const [desktopLiveRouted, setDesktopLiveRouted] = createSignal(false)
const [desktopLiveActive, setDesktopLiveActive] = createSignal(false)
export {
  desktopLiveActive,
  desktopLiveRouted,
  setDesktopLiveActive,
  setDesktopLiveRouted,
}

/**
 * Toggle the desktop aura. Resolves to whether Live is running afterwards;
 * main reports failures to start itself (a notice, or the setup window).
 */
export async function toggleDesktopLive(
  desktop: Pick<DittoDesktopComputerLiveAPI, "liveToggle"> | undefined
): Promise<boolean> {
  if (!desktop) return false
  const active = computerLiveValue(await desktop.liveToggle()) === true
  setDesktopLiveActive(active)
  return active
}
