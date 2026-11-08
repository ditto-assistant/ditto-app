import {
  applyApprovedSurfaceNavigation,
  deferSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import { useLocation, useNavigate, useSearchParams } from "@solidjs/router"
import { createEffect, createSignal, onCleanup } from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  isSettingsPath,
  settingsReturnFromState,
  settingsReturnState,
} from "@/lib/settingsHistory"

// The active knowledge graph alias lives in the URL as `?graph=` (absent or
// `?graph=main` = the user's main KG, for backward compat). The URL is the SINGLE
// source of truth: switching writes `?graph=` and in-app navigation preserves it
// (ViewUrlSync carries the search string), so there is no bidirectional sync and
// no "sticks on the second switch" race.
//
// GraphParamProvider (mounted once INSIDE <Router>) PROJECTS the URL param into a
// module signal. We need the signal because several consumers — ThreadProvider /
// ConversationProvider and other providers — are mounted ABOVE the <Router> and
// therefore cannot call useSearchParams; they still need to read the active graph
// reactively. The projection is one-directional (URL -> signal); writes go through
// setActiveGraphAlias -> navigate, and the effect then updates the signal.
function currentLocationGraphAlias(): string {
  if (typeof window === "undefined") return "main"
  try {
    const alias = new URLSearchParams(window.location.search).get("graph")
    return alias ? String(alias) : "main"
  } catch {
    return "main"
  }
}

const [aliasSignal, setAliasSignal] = createSignal<string>(
  currentLocationGraphAlias()
)
let writeParam: (alias: string) => void = () => {}
let canonicalDestination: string | undefined

export function consumeCanonicalGraphNavigation(destination: string): boolean {
  if (canonicalDestination !== destination) return false
  canonicalDestination = undefined
  return true
}

let projectLocation: ((search: string) => void) | undefined
let canonicalizeParam: (alias: string, expectedAlias: string) => void = () => {}

/** The route adapter and provider share one idempotent projection transaction.
 * Whichever runs first resets old graph state before applying a destination;
 * the other cannot reset the freshly hydrated thread afterward. */
export function projectActiveGraphLocation(search: string): void {
  projectLocation?.(search)
}

let resetGraphScopedState: () => void = () => {}

export function registerGraphScopedStateReset(reset: () => void): () => void {
  resetGraphScopedState = reset
  return () => {
    if (resetGraphScopedState === reset) resetGraphScopedState = () => {}
  }
}

/**
 * A thread id is scoped to the graph that owns it. Switching graphs while
 * leaving `/chat/:threadId` in place briefly asks the destination graph for the
 * previous graph's thread, which surfaces as a misleading "thread not found".
 * Keep the current surface, but reset graph-scoped chat selection atomically
 * with the query-param change.
 */
export function graphSwitchPathname(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, "") || "/"
  return normalized.startsWith("/chat/") && normalized !== "/chat/archive"
    ? "/chat"
    : pathname
}

export function buildGraphSwitchLocation(args: {
  pathname: string
  search: string
  hash: string
  alias: string
}): string {
  const params = new URLSearchParams(args.search)
  if (!args.alias || args.alias === "main") {
    params.delete("graph")
  } else {
    params.set("graph", args.alias)
  }
  params.delete("artifact")
  params.delete("owner")
  const search = params.toString()
  return `${graphSwitchPathname(args.pathname)}${search ? `?${search}` : ""}${args.hash}`
}

export function GraphParamProvider(props: {
  children: JSX.Element
}): JSX.Element {
  const [params] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  let projectedAlias: string | undefined
  const project = (search: string): void => {
    const nextAlias = new URLSearchParams(search).get("graph") || "main"
    if (projectedAlias === nextAlias) return
    const previousAlias = projectedAlias
    // Set the transaction marker before notifying reactive consumers.
    projectedAlias = nextAlias
    {
      if (
        previousAlias !== undefined &&
        !graphAliasMatches(previousAlias, nextAlias)
      ) {
        resetGraphScopedState()
      }
      setAliasSignal(nextAlias)
    }
  }
  projectLocation = project
  createEffect(() => location.search, project)
  canonicalizeParam = (alias, expectedAlias) => {
    const current = String(params.graph || "main")
    if (
      !graphAliasMatches(current, expectedAlias) ||
      graphAliasMatches(current, alias)
    )
      return
    const query = new URLSearchParams(location.search)
    if (!alias || alias === "main") query.delete("graph")
    else query.set("graph", alias)
    const search = query.toString()
    // Authorized rename: the backend resolved the same graph. This is not a
    // graph switch and must preserve its selected thread, file and drafts.
    projectedAlias = alias || "main"
    canonicalDestination = `${location.pathname}${search ? `?${search}` : ""}`
    // On Settings, keep the entry's return path (DITTO-2472): a replace
    // without state would drop it and leave Back one step short of the chat.
    const returnState = isSettingsPath(location.pathname)
      ? settingsReturnState(settingsReturnFromState(window.history.state))
      : undefined
    applyApprovedSurfaceNavigation(() => {
      setAliasSignal(projectedAlias!)
      navigate(
        `${location.pathname}${search ? `?${search}` : ""}${location.hash}`,
        returnState ? { replace: true, state: returnState } : { replace: true }
      )
    })
  }
  onCleanup(() => {
    if (projectLocation === project) {
      projectLocation = undefined
      canonicalDestination = undefined
      writeParam = () => {}
      canonicalizeParam = () => {}
    }
  })
  writeParam = (alias: string) => {
    const currentAlias = params.graph ? String(params.graph) : "main"
    if (graphAliasMatches(currentAlias, alias || "main")) return
    if (deferSurfaceLeave(() => writeParam(alias))) return
    // The accepted URL is projected with the destination as one transaction.
    // Do not clear state before Router has accepted the navigation.
    // A visit to Settings is one history entry that Back leaves in one step
    // (DITTO-2472), so a space switch there rewrites that entry and keeps
    // where it returns to instead of stacking another Settings entry.
    const inSettings = isSettingsPath(location.pathname)
    const returnState = inSettings
      ? settingsReturnState(settingsReturnFromState(window.history.state))
      : undefined
    navigate(
      buildGraphSwitchLocation({
        pathname: location.pathname,
        search: location.search,
        hash: location.hash,
        alias,
      }),
      returnState
        ? { replace: true, state: returnState }
        : { replace: inSettings }
    )
  }
  return props.children
}

/** The active graph alias ("main" when absent). Reactive everywhere. */
export const activeGraphAlias = (): string => aliasSignal()

/** Set the active graph by writing `?graph=` (main clears the param). */
export const setActiveGraphAlias = (alias: string): void => writeParam(alias)

export function normalizeGraphAliasForCompare(alias: string): string {
  const trimmed = alias.trim()
  return trimmed.startsWith("@") ? trimmed.slice(1) : trimmed
}

export function graphAliasMatches(
  candidate: string,
  requested: string
): boolean {
  if (candidate === requested) return true
  return (
    normalizeGraphAliasForCompare(candidate) ===
    normalizeGraphAliasForCompare(requested)
  )
}

/** Replace an API-authorized alias rename without leaving the current graph. */
export const canonicalizeActiveGraphAlias = (
  alias: string,
  expectedAlias: string
): void => canonicalizeParam(alias, expectedAlias)
