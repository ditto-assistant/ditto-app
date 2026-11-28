import { createSignal } from "solid-js"
import {
  isSettingsPath,
  planSettingsHistoryStep,
  type SettingsHistoryStep,
} from "@/lib/settingsHistory"

/** Key on `history.state` distinguishing mobile home from a single stage layer. */
export const MOBILE_NAV_STATE_KEY = "dittoMobileNav"

export type MobileNavRole = "home" | "stage"

export type MobileNavHistoryState = Record<string, unknown> & {
  [MOBILE_NAV_STATE_KEY]: MobileNavRole
}

const [mobileHomeOpen, setMobileHomeOpen] = createSignal(false)
const [mobileNavDisabledForDesktop, setMobileNavDisabledForDesktop] =
  createSignal(false)

export {
  mobileHomeOpen,
  setMobileHomeOpen,
  mobileNavDisabledForDesktop,
  setMobileNavDisabledForDesktop,
}

export function mobileNavRoleFromState(
  state: unknown
): MobileNavRole | undefined {
  if (!state || typeof state !== "object") return undefined
  const value = (state as Record<string, unknown>)[MOBILE_NAV_STATE_KEY]
  return value === "home" || value === "stage" ? value : undefined
}

export function isMobileHomeHistoryState(state: unknown): boolean {
  return mobileNavRoleFromState(state) === "home"
}

export function isMobileStageHistoryState(state: unknown): boolean {
  return mobileNavRoleFromState(state) === "stage"
}

function stateObject(state: unknown): Record<string, unknown> {
  return state && typeof state === "object"
    ? { ...(state as Record<string, unknown>) }
    : {}
}

export function withMobileNavState(
  state: unknown,
  role: MobileNavRole
): MobileNavHistoryState {
  return {
    ...stateObject(state),
    [MOBILE_NAV_STATE_KEY]: role,
  }
}

/**
 * Tag the current history entry as the mobile Agents home screen, preserving
 * existing router metadata (such as `_depth`) without pushing a new entry.
 */
export function markMobileHomeHistoryEntry(): void {
  if (typeof window === "undefined") return
  try {
    const next = withMobileNavState(window.history.state, "home")
    window.history.replaceState(next, "", window.location.href)
  } catch {
    // Sandboxed or rate-limited history simply keeps the current entry.
  }
}

/**
 * Remove any mobile navigation role tag from the current history entry when
 * resizing onto a desktop viewport so desktop history stays unaffected.
 */
export function clearMobileNavHistoryEntry(): void {
  if (typeof window === "undefined") return
  if (mobileNavRoleFromState(window.history.state) === undefined) return
  try {
    const next = stateObject(window.history.state)
    delete next[MOBILE_NAV_STATE_KEY]
    window.history.replaceState(next, "", window.location.href)
  } catch {
    // Ignore sandboxed or rate-limited history failures.
  }
}

/**
 * Push one stage entry directly above the mobile home entry so hardware or
 * browser Back pops straight back to mobile home (even for Main Ditto, whose
 * path can already match `/chat`). No-op if not currently sitting on `home`.
 */
export function pushMobileStageHistoryEntry(): boolean {
  if (typeof window === "undefined") return false
  if (!isMobileHomeHistoryState(window.history.state)) return false
  try {
    const prevDepth = (window.history.state as { _depth?: number } | null)
      ?._depth
    const nextDepth =
      typeof prevDepth === "number" ? prevDepth + 1 : window.history.length
    window.history.pushState(
      { [MOBILE_NAV_STATE_KEY]: "stage", _depth: nextDepth },
      "",
      window.location.href
    )
    return true
  } catch {
    return false
  }
}

export type MobileAwareHistoryStep =
  | { kind: "back" }
  | {
      kind: "navigate"
      replace: boolean
      state?: Record<string, unknown>
    }

/**
 * Wraps `planSettingsHistoryStep` with the mobile two-level navigation stack
 * (`home` ↔ `stage`). Desktop entries carry no `dittoMobileNav` key, and
 * `mobileViewport: false` always falls back to desktop history even for
 * entries created before a resize.
 */
export function planMobileAwareHistoryStep(args: {
  current: string
  desired: string
  normalize: boolean
  entryState: unknown
  mobileViewport?: boolean
}): MobileAwareHistoryStep {
  const base: SettingsHistoryStep = planSettingsHistoryStep({
    current: args.current,
    desired: args.desired,
    normalize: args.normalize,
    entryState: args.entryState,
  })
  if (base.kind === "back") return base
  if (args.mobileViewport === false) return base

  const role = mobileNavRoleFromState(args.entryState)
  if (!role) return base

  const fromSettings = isSettingsPath(args.current)
  const toSettings = isSettingsPath(args.desired)

  // Settings manages its own 1-entry return stack above either `home` or `stage`.
  if (fromSettings || toSettings) return base

  // Leaving mobile home for a surface pushes one `stage` entry above `home`,
  // while URL normalization replaces the home entry in place.
  if (role === "home") {
    if (base.replace) {
      return {
        kind: "navigate",
        replace: true,
        state: withMobileNavState(base.state, "home"),
      }
    }
    return {
      kind: "navigate",
      replace: false,
      state: withMobileNavState(base.state, "stage"),
    }
  }

  // Moving between chats/surfaces while already on `stage` replaces `stage`
  // so hardware/browser Back always returns to mobile home instead of cycling
  // through previous chats.
  return {
    kind: "navigate",
    replace: true,
    state: withMobileNavState(base.state, "stage"),
  }
}
