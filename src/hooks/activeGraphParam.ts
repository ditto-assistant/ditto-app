import { useSearchParams } from "@solidjs/router"
import { createEffect, createSignal, type JSX } from "solid-js"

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

export function GraphParamProvider(props: {
  children: JSX.Element
}): JSX.Element {
  const [params, setParams] = useSearchParams()
  // URL -> signal projection. Runs on first paint and on every ?graph= change
  // (switch, deep link, back/forward), so consumers above the Router stay in sync.
  createEffect(() => {
    const g = params.graph
    setAliasSignal(g ? String(g) : "main")
  })
  writeParam = (alias: string) =>
    setParams(
      { graph: !alias || alias === "main" ? undefined : alias },
      { replace: true }
    )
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
