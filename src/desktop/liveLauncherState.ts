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

// Main pushes `computer-enabled` on every consent grant/revoke transition.
// The initial status read can resolve after a push; a push is newer, so a
// late status never overrides it.
export function followComputerEnabled(
  desktop: Pick<DittoDesktopComputerLiveAPI, "status" | "onEvent">,
  set: (enabled: boolean) => void
): () => void {
  let pushed = false
  let disposed = false
  const unsubscribe = onComputerLiveEvent(
    desktop as DittoDesktopComputerLiveAPI,
    "computer-enabled",
    ({ enabled }) => {
      pushed = true
      if (!disposed) set(enabled)
    }
  )
  desktop.status().then(
    (status) => {
      if (!pushed && !disposed) {
        set(!!computerLiveValue(status)?.computer?.enabled)
      }
    },
    () => {}
  )
  return () => {
    disposed = true
    unsubscribe()
  }
}

// Unified Live Mode desktop state:
// - `computerLiveAvailable`: Electron bridge is present AND this account has
//   the `desktop_live_mode` flag (enables Computer Use screen/control affordances).
// - `desktopComputerEnabled`: Computer Use is on. The person enables it once in
//   the native setup window; main restores it at each launch.
// - `desktopOverlayOpen`: The floating native Ditto Pixel window is currently open.
// - `desktopLiveActive`: Legacy standalone session active flag (kept for compat).
// DesktopComputerController owns all four signals.
const [computerLiveAvailable, setComputerLiveAvailable] = createSignal(false)
const [desktopComputerEnabled, setDesktopComputerEnabled] = createSignal(false)
const [desktopOverlayOpen, setDesktopOverlayOpen] = createSignal(false)
const [desktopLiveActive, setDesktopLiveActive] = createSignal(false)
export {
  computerLiveAvailable,
  desktopComputerEnabled,
  desktopLiveActive,
  desktopOverlayOpen,
  setComputerLiveAvailable,
  setDesktopComputerEnabled,
  setDesktopLiveActive,
  setDesktopOverlayOpen,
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
