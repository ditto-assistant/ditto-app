import { useLocation, useNavigate, useSearchParams } from "@solidjs/router"
import { createEffect, createSignal, type JSX, on } from "solid-js"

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
// setActiveGraphAlias -> setSearchParams, and the effect then updates the signal.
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
  return normalized.startsWith("/chat/") ? "/chat" : pathname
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
  const search = params.toString()
  return `${graphSwitchPathname(args.pathname)}${search ? `?${search}` : ""}${args.hash}`
}

export function GraphParamProvider(props: {
  children: JSX.Element
}): JSX.Element {
  const [params] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  // URL -> signal projection. Runs on first paint and on every ?graph= change
  // (switch, deep link, back/forward), so consumers above the Router stay in sync.
  createEffect(
    on(
      () => String(params.graph ?? ""),
      (rawAlias, previousRawAlias) => {
        const alias = rawAlias || "main"
        if (
          previousRawAlias !== undefined &&
          !graphAliasMatches(previousRawAlias || "main", alias)
        ) {
          resetGraphScopedState()
        }
        setAliasSignal(alias)
      }
    )
  )
  writeParam = (alias: string) => {
    const currentAlias = params.graph ? String(params.graph) : "main"
    if (graphAliasMatches(currentAlias, alias || "main")) return
    // Clear graph-scoped state before navigation effects run. Otherwise
    // ViewUrlSync can reflect the stale id back into `/chat/:threadId` while
    // the router is still applying the graph switch.
    resetGraphScopedState()
    navigate(
      buildGraphSwitchLocation({
        pathname: location.pathname,
        search: location.search,
        hash: location.hash,
        alias,
      }),
      { replace: true }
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
