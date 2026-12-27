import {
  applyApprovedSurfaceNavigation,
  deferSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import { MEMORY_TOPIC_PARAM } from "@/lib/memoryTopicRoute"
import { TODO_ROUTE_PARAMS } from "@/lib/todoRoute"
import { useLocation, useNavigate, useSearchParams } from "@solidjs/router"
import {
  createEffect,
  createSignal,
  latest,
  onCleanup,
  untrack,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  isSettingsPath,
  settingsReturnFromState,
  settingsReturnState,
} from "@/lib/settingsHistory"
import {
  mobileNavDisabledForDesktop,
  mobileNavRoleFromState,
  withMobileNavState,
} from "@/lib/mobileHomeHistory"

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

// Where the last Space switch that changed nothing but `?graph=` sent the
// router. Such a switch keeps the current view, so re-applying the URL's view
// when it lands can only undo a view change made in the same gesture:
// Memories opens a graph card by switching Space and opening the map at once,
// and the arriving `/files/memories?graph=…` put the pane back on the list
// (DITTO-4176). The view's own URL sync writes its path afterwards.
let switchDestination: string | undefined

/** True when a switch keeps the path and every query param but `?graph=`.
 * A switch that also drops a thread, file or owner must re-apply the URL. */
function onlyGraphChanges(
  pathname: string,
  search: string,
  destination: string
): boolean {
  const url = new URL(destination, "http://ditto.local")
  if (url.pathname !== pathname) return false
  const before = new URLSearchParams(search)
  const after = url.searchParams
  before.delete("graph")
  after.delete("graph")
  before.sort()
  after.sort()
  return before.toString() === after.toString()
}

// Every applied navigation clears the marker, so a switch that never landed
// can't swallow a later navigation to the same URL.
export function consumeGraphSwitchNavigation(destination: string): boolean {
  if (switchDestination === undefined) return false
  const matches = switchDestination === destination
  switchDestination = undefined
  return matches
}

let projectLocation: ((search: string) => void) | undefined
let canonicalizeParam: (alias: string, expectedAlias: string) => void = () => {}

/** The route adapter and provider share one idempotent projection transaction.
 * Whichever runs first resets old graph state before applying a destination;
 * the other cannot reset the freshly hydrated thread afterward. */
export function projectActiveGraphLocation(search: string): void {
  projectLocation?.(search)
}

// Every graph-scoped selection the app keeps outside the query cache: the
// selected thread, and the agent the pane is drilled into (DITTO-2802).
const graphScopedResets = new Set<() => void>()
const resetGraphScopedState = (): void => {
  for (const reset of graphScopedResets) reset()
}

// The alias the provider last wrote, set before the signal write. Solid 2
// defers that write to the flush, so until then every graph-scoped read
// (the kgID, the sidebar directory, the sessions) still describes the
// previous space. Deliberately not reactive: it answers "is a projection
// in flight", which is exactly what reactive reads cannot see.
let writtenAlias: string | undefined

/**
 * True between a graph projection's alias write and the flush that commits
 * it: inside the very navigation that switches spaces. Imperative work that
 * resolves something from graph-scoped state (Main's identity from the
 * loaded directory, say) must not trust those reads here; they still answer
 * for the space being left (DITTO-2802).
 */
export function graphProjectionPending(): boolean {
  return (
    writtenAlias !== undefined &&
    !graphAliasMatches(untrack(aliasSignal), writtenAlias)
  )
}

export function registerGraphScopedStateReset(reset: () => void): () => void {
  graphScopedResets.add(reset)
  return () => {
    graphScopedResets.delete(reset)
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
  // A to-do board follows the Space just picked.
  for (const param of TODO_ROUTE_PARAMS) params.delete(param)
  // Topics belong to the Space being left.
  params.delete(MEMORY_TOPIC_PARAM)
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
      writtenAlias = nextAlias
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
    // On phones, also preserve the active mobile nav role (`home`/`drill`/`stage`)
    // so Back still returns to mobile Home instead of losing the history stack.
    const returnState = isSettingsPath(location.pathname)
      ? settingsReturnState(settingsReturnFromState(window.history.state))
      : undefined
    const mobileRole = !untrack(mobileNavDisabledForDesktop)
      ? mobileNavRoleFromState(window.history.state)
      : undefined
    const nextState = mobileRole
      ? withMobileNavState(returnState, mobileRole)
      : returnState
    applyApprovedSurfaceNavigation(() => {
      writtenAlias = projectedAlias
      setAliasSignal(projectedAlias!)
      navigate(
        `${location.pathname}${search ? `?${search}` : ""}${location.hash}`,
        nextState ? { replace: true, state: nextState } : { replace: true }
      )
    })
  }
  let disposed = false
  let mobileWriteToken = 0
  onCleanup(() => {
    disposed = true
    if (projectLocation === project) {
      projectLocation = undefined
      canonicalDestination = undefined
      switchDestination = undefined
      writtenAlias = undefined
      writeParam = () => {}
      canonicalizeParam = () => {}
    }
  })
  writeParam = (alias: string) => {
    // Compare with where Router is HEADING, not where it last flushed. A
    // switch that overlaps an access refetch is held until the refetch
    // lands, and a switch back inside that window queues behind it; the
    // flushed `params.graph` still named the first destination, so a third
    // switch to that same space read as "already there" and was dropped.
    // The app then landed on the space the user had just left (DITTO-2802).
    const heading = latest(() => location.search)
    const currentAlias = new URLSearchParams(heading).get("graph") || "main"
    if (graphAliasMatches(currentAlias, alias || "main")) return
    if (deferSurfaceLeave(() => writeParam(alias))) return
    // The accepted URL is projected with the destination as one transaction.
    // Do not clear state before Router has accepted the navigation.
    // A visit to Settings is one history entry that Back leaves in one step
    // (DITTO-2472), so a space switch there rewrites that entry and keeps
    // where it returns to instead of stacking another Settings entry.
    // On mobile viewports, keep the active mobile nav stack (`home`/`drill`/`stage`)
    // intact by replacing in place with the same `dittoMobileNav` role so
    // switching or creating a Space never pushes untagged entries that break Back.
    const inSettings = isSettingsPath(location.pathname)
    const returnState = inSettings
      ? settingsReturnState(settingsReturnFromState(window.history.state))
      : undefined
    const mobileRole = !untrack(mobileNavDisabledForDesktop)
      ? mobileNavRoleFromState(window.history.state)
      : undefined
    const dest = buildGraphSwitchLocation({
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
      alias,
    })
    switchDestination = onlyGraphChanges(
      location.pathname,
      location.search,
      dest
    )
      ? dest.slice(
          0,
          location.hash ? dest.length - location.hash.length : dest.length
        )
      : undefined
    if (mobileRole !== undefined) {
      const nextState = withMobileNavState(returnState, mobileRole)
      // Update the current mobile entry synchronously so a caller that closes
      // Mobile Home on the very next line (e.g. CreateSpaceDialog -> onCreated)
      // pushes its `stage` entry with the NEW space URL, and let the deferred
      // router sync keep the post-push mobile role (`stage` or `home`) instead
      // of overwriting `stage` back to `home`.
      try {
        const depth = (window.history.state as { _depth?: number } | null)
          ?._depth
        window.history.replaceState(
          depth !== undefined ? { ...nextState, _depth: depth } : nextState,
          "",
          dest
        )
      } catch {
        // Ignore sandboxed/rate-limited history errors; router sync still runs.
      }
      const token = ++mobileWriteToken
      queueMicrotask(() => {
        if (disposed || token !== mobileWriteToken) return
        const settledRole = !untrack(mobileNavDisabledForDesktop)
          ? (mobileNavRoleFromState(window.history.state) ?? mobileRole)
          : undefined
        const settledState = settledRole
          ? withMobileNavState(returnState, settledRole)
          : returnState
        navigate(
          dest,
          settledState
            ? { replace: true, state: settledState }
            : { replace: true }
        )
      })
      return
    }
    navigate(
      dest,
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
