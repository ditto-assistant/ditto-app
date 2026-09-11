import { type Accessor, createEffect, createMemo, untrack } from "solid-js"
import {
  findKnowledgeGraphByAlias,
  useAccessibleKnowledgeGraphs,
  useResolvedAccessibleKnowledgeGraphAlias,
} from "@/hooks/useAccessibleKnowledgeGraphs"
import {
  activeGraphAlias,
  graphAliasMatches,
  setActiveGraphAlias,
} from "@/hooks/activeGraphParam"

// The active knowledge graph is identified by an ALIAS ("main", or a graph/app id
// like "feedback-triager"). It lives in the URL as ?graph= (absent or "main" =
// main KG, for backward compat) — the URL is the single source of truth (see
// activeGraphParam.ts). The sidebar switcher writes ?graph=; every surface reads it.

// Resolution status of the active graph alias → kg_id mapping. The key reason
// this is TRI-STATE (not just a string) is that "" is overloaded: it is BOTH the
// main KG AND the value we'd otherwise fall back to when a NON-main alias hasn't
// resolved yet (the accessible-graphs query is still cold) or isn't found. For
// READS that fallback is harmless (the query re-keys when it resolves). For
// WRITES it is dangerous: a chat sent while a company/dedicated alias is still
// "loading" would silently save into the user's MAIN graph. Callers that write
// (SendMessage) MUST treat "loading"/"missing" as "not ready" and not send.
//   - "main":     alias is main (or absent); kgID = "" (the historical default).
//   - "resolved": a non-main alias mapped to a concrete kgID.
//   - "loading":  a non-main alias, but the accessible-graphs query is still
//                 pending — kgID not known yet.
//   - "missing":  a non-main alias that is NOT in the resolved readable set
//                 (invalid/stale alias, or no access). kgID unknown.
export type ActiveGraphStatus = "main" | "resolved" | "loading" | "missing"

export interface ActiveGraphState {
  alias: string
  kgID: string
  threadOwnerUID?: string
  status: ActiveGraphStatus
  /** Stable, user-facing workspace name for persistent context UI. */
  label: string
  /** False for unresolved aliases and resolved read-only workspaces. */
  canWrite: boolean
  // Convenience: true only when the kgID is authoritative (main or resolved).
  ready: boolean
  companyID?: string
  companySlug?: string
  companyName?: string
}

export interface ActiveGraphTarget {
  alias: string
  kgID: string
  label: string
  companyID?: string
  companySlug?: string
  companyName?: string
}

/** Capture one immutable, authoritative workspace for an async write flow. */
export function writableActiveGraphTarget(
  graph: ActiveGraphState
): ActiveGraphTarget | null {
  if (!graph.ready || !graph.canWrite) return null
  return {
    alias: graph.alias,
    kgID: graph.kgID,
    label: graph.label,
    companyID: graph.companyID,
    companySlug: graph.companySlug,
    companyName: graph.companyName,
  }
}

export function activeGraphTargetMatches(
  target: ActiveGraphTarget,
  graph: ActiveGraphState
): boolean {
  return (
    graph.ready &&
    graph.canWrite &&
    graph.alias === target.alias &&
    graph.kgID === target.kgID &&
    graph.companyID === target.companyID
  )
}

export function useActiveGraphState(): Accessor<ActiveGraphState> {
  const accessible = useAccessibleKnowledgeGraphs()
  const alias = activeGraphAlias
  const shouldResolveRedirect = () => {
    const requested = alias()
    if (
      !requested.includes("/") ||
      requested.startsWith("@") ||
      accessible.isLoading ||
      accessible.isPending
    ) {
      return false
    }
    // UNTRACKED: reactivity comes from dataUpdatedAt. ChatFeed calls
    // useActiveGraphState (ChatFeed.tsx:313), so this memo's owner sits inside
    // the shell Suspense at V2Shell.tsx:740 — the boundary that wraps the WHOLE
    // feed. A *tracked* .data read registers it there, and a later transition
    // of that query then evicts div.chat-feed-container, losing scroll and
    // focus across every surface. The isPending guards below are correct and
    // insufficient: with data present they pass and the tracked read still
    // registers. AGENTS.md names this hook as an #1845 culprit for exactly
    // this reason.
    void accessible.dataUpdatedAt
    return !findKnowledgeGraphByAlias(
      untrack(() => accessible.data)?.knowledgeGraphs ?? [],
      requested
    )
  }
  const redirected = useResolvedAccessibleKnowledgeGraphAlias(
    alias,
    shouldResolveRedirect
  )
  // Once the redirect-aware API has authorized and resolved the old path,
  // replace it in the URL. Several settings surfaces intentionally consume the
  // canonical accessible-graph list directly; converging the URL lets every
  // existing consumer use that one cache and prevents a stale alias from
  // lingering across the next reload.
  createEffect(() => {
    const canonicalAlias = redirected.isSuccess
      ? redirected.data?.alias
      : undefined
    if (canonicalAlias && !graphAliasMatches(canonicalAlias, alias())) {
      setActiveGraphAlias(canonicalAlias)
    }
  })
  return createMemo<ActiveGraphState>(() => {
    const requestedAlias = alias()
    if (!requestedAlias || requestedAlias === "main") {
      return {
        alias: "main",
        kgID: "",
        status: "main",
        label: "Main memory",
        canWrite: true,
        ready: true,
      }
    }
    // Guard with isPending, not just isLoading: a persist-rehydrated or re-keyed
    // query is status:"pending"/fetchStatus:"idle" (isLoading false, data
    // undefined), and reading .data there still suspends. (#1845)
    if (accessible.isLoading || accessible.isPending) {
      return {
        alias: requestedAlias,
        kgID: "",
        status: "loading",
        label: "Loading workspace…",
        canWrite: false,
        ready: false,
      }
    }
    void accessible.dataUpdatedAt
    const list = untrack(() => accessible.data)?.knowledgeGraphs ?? []
    let match = findKnowledgeGraphByAlias(list, requestedAlias)
    if (!match && shouldResolveRedirect()) {
      if (redirected.isLoading || redirected.isPending) {
        return {
          alias: requestedAlias,
          kgID: "",
          status: "loading",
          label: "Loading workspace…",
          canWrite: false,
          ready: false,
        }
      }
      void redirected.dataUpdatedAt
      match = redirected.isSuccess ? untrack(() => redirected.data) : undefined
    }
    if (!match) {
      return {
        alias: requestedAlias,
        kgID: "",
        status: "missing",
        label: "Unavailable workspace",
        canWrite: false,
        ready: false,
      }
    }
    return {
      alias: requestedAlias,
      kgID: match.kgID,
      threadOwnerUID: match.threadOwnerUID,
      status: "resolved",
      label: match.name?.trim() || match.alias,
      canWrite: match.canWrite,
      ready: true,
      companyID: match.companyID,
      companySlug: match.companySlug,
      companyName: match.companyName,
    }
  })
}

// useActiveGraphKgID maps the active alias to its authoritative namespace.
// Explicit Personal Main is ""; an unresolved/loading/missing non-main alias is
// undefined. Consumers must gate graph reads while undefined so an unavailable
// company route can never hydrate Personal Main data under the wrong label.
export function useActiveGraphKgID(): Accessor<string | undefined> {
  const state = useActiveGraphState()
  return createMemo(() => (state().ready ? state().kgID : undefined))
}
