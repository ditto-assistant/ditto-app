import { createSignal } from "solid-js"
import {
  isSettingsPath,
  planSettingsHistoryStep,
  type SettingsHistoryStep,
} from "@/lib/settingsHistory"

/** Key on `history.state` distinguishing mobile home, drilled lists, and stage. */
export const MOBILE_NAV_STATE_KEY = "dittoMobileNav"

export type MobileNavRole = "home" | "drill" | "stage"

export type MobileNavHistoryState = Record<string, unknown> & {
  [MOBILE_NAV_STATE_KEY]: MobileNavRole
}

const [mobileHomeOpen, setMobileHomeOpen] = createSignal(false)
/** The phone home's agent list has left its loading state at least once. */
const [mobileHomeListed, setMobileHomeListed] = createSignal(false)
const [mobileNavDisabledForDesktop, setMobileNavDisabledForDesktop] =
  createSignal(false)

export {
  mobileHomeListed,
  mobileHomeOpen,
  setMobileHomeListed,
  setMobileHomeOpen,
  mobileNavDisabledForDesktop,
  setMobileNavDisabledForDesktop,
}

export function mobileNavRoleFromState(
  state: unknown
): MobileNavRole | undefined {
  if (!state || typeof state !== "object") return undefined
  const value = (state as Record<string, unknown>)[MOBILE_NAV_STATE_KEY]
  return value === "home" || value === "drill" || value === "stage"
    ? value
    : undefined
}

export function isMobileHomeHistoryState(state: unknown): boolean {
  return mobileNavRoleFromState(state) === "home"
}

export function isMobileDrillHistoryState(state: unknown): boolean {
  return mobileNavRoleFromState(state) === "drill"
}

/** True when the entry represents the mobile sidebar overlay (`home` or a drilled view). */
export function isMobileSidebarHistoryState(state: unknown): boolean {
  const role = mobileNavRoleFromState(state)
  return role === "home" || role === "drill"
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
 * Push one drilled-list entry above the mobile home entry (e.g. a Chat App or
 * agent history view inside the mobile sidebar) so hardware/browser Back
 * returns to the mobile Agents home screen instead of leaving the app.
 * No-op if not currently sitting on `home`.
 */
export function pushMobileDrillHistoryEntry(): boolean {
  if (typeof window === "undefined") return false
  if (!isMobileHomeHistoryState(window.history.state)) return false
  try {
    const prevDepth = (window.history.state as { _depth?: number } | null)
      ?._depth
    const nextDepth =
      typeof prevDepth === "number" ? prevDepth + 1 : window.history.length
    window.history.pushState(
      { [MOBILE_NAV_STATE_KEY]: "drill", _depth: nextDepth },
      "",
      window.location.href
    )
    return true
  } catch {
    return false
  }
}

/**
 * Push one stage entry directly above a mobile sidebar entry (`home` or
 * `drill`) so hardware or browser Back pops straight back to mobile home or
 * the drilled list (even for Main Ditto, whose path can already match `/chat`).
 * No-op if not currently sitting on `home` or `drill`.
 */
export function pushMobileStageHistoryEntry(): boolean {
  if (typeof window === "undefined") return false
  if (!isMobileSidebarHistoryState(window.history.state)) return false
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
 * Wraps `planSettingsHistoryStep` with the mobile navigation stack
 * (`home` ↔ `drill` ↔ `stage`). Desktop entries carry no `dittoMobileNav` key,
 * and `mobileViewport: false` always falls back to desktop history even for
 * entries created before a resize.
 */
export function planMobileAwareHistoryStep(args: {
  current: string
  desired: string
  normalize: boolean
  entryState: unknown
  mobileViewport?: boolean
  personalPR?: boolean
}): MobileAwareHistoryStep {
  const base: SettingsHistoryStep = planSettingsHistoryStep({
    current: args.current,
    desired: args.desired,
    normalize: args.normalize,
    entryState: args.entryState,
  })
  if (base.kind === "back") return base

  const role = mobileNavRoleFromState(args.entryState)

  const fromSettings = isSettingsPath(args.current)
  const toSettings = isSettingsPath(args.desired)

  // Settings manages its own 1-entry return stack above `home`, `drill`, or `stage`.
  if (fromSettings || toSettings) return base

  // A review queue is one level below Code. Next PR replaces that level.
  const previous = (args.entryState as Record<string, unknown> | null)?.prReturn
  const returning =
    typeof previous === "string" && /^\/code(?:[?#]|$)/.test(previous)
  if (returning && args.desired === previous && !args.normalize)
    return { kind: "back" }
  const entering = /^\/code(?:[?#]|$)/.test(args.current) && !args.normalize
  if (
    args.personalPR &&
    (entering || returning) &&
    /^\/chat\//.test(args.desired)
  ) {
    return {
      kind: "navigate",
      replace: !entering,
      state: {
        ...(role === "stage"
          ? withMobileNavState(base.state, "stage")
          : base.state),
        prReturn: entering ? args.current : previous,
      },
    }
  }

  if (!role || args.mobileViewport === false) return base

  // Leaving mobile home or a drilled list for a stage surface pushes one
  // `stage` entry above it, while URL normalization replaces in place.
  if (role === "home" || role === "drill") {
    if (base.replace) {
      return {
        kind: "navigate",
        replace: true,
        state: withMobileNavState(base.state, role),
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
