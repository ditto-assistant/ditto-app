import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { queryData } from "@/lib/queryData"
import { syncActiveStudentSpaceKgID } from "@/lib/studentPrivateThread"
import { type Accessor, createEffect, createMemo } from "solid-js"
import {
  findKnowledgeGraphByAlias,
  findKnowledgeGraphByStorageKgID,
  useAccessibleKnowledgeGraphs,
  useCachedAccessibleKnowledgeGraphs,
  useResolvedAccessibleKnowledgeGraphAlias,
} from "@/hooks/useAccessibleKnowledgeGraphs"
import {
  activeGraphAlias,
  canonicalizeActiveGraphAlias,
  graphAliasMatches,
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
  /**
   * True when the caller may message Space agents (student role or higher).
   * Students can chat in private per-member threads without KG write rights.
   * Optional for compatibility with fixtures; default falls back to canWrite.
   */
  canChat?: boolean
  /**
   * The viewer may moderate the graph (owner or admin): the backend lets them
   * cancel, promote, steer and reorder a teammate's queued turn, but never
   * edit it. Personal Main is the viewer's own graph.
   */
  canAdminister?: boolean
  /** True for the caller's personal Space or a Space they own directly. */
  owned?: boolean
  /** Space role when resolved from accessible knowledge graphs. */
  role?: AccessibleKnowledgeGraph["role"]
  /** True when the active Space grants only the student role. */
  isStudent?: boolean
  /** Ownership mode from accessible knowledge graphs (personal/company/shared). */
  mode?: "personal" | "company" | "shared"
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

export function activeGraphCanChat(
  graph: Pick<ActiveGraphState, "canWrite" | "canChat">
): boolean {
  return graph.canChat ?? graph.canWrite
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

/**
 * Capture one immutable, authoritative workspace for chat messaging.
 * Admits student-role Spaces (canChat=true, canWrite=false) without opening
 * KG/artifact/agent write surfaces that still require writableActiveGraphTarget.
 */
export function chatableActiveGraphTarget(
  graph: ActiveGraphState
): ActiveGraphTarget | null {
  if (!graph.ready || !activeGraphCanChat(graph)) return null
  return {
    alias: graph.alias,
    kgID: graph.kgID,
    label: graph.label,
    companyID: graph.companyID,
    companySlug: graph.companySlug,
    companyName: graph.companyName,
  }
}

export function chatableActiveGraphTargetMatches(
  target: ActiveGraphTarget,
  graph: ActiveGraphState
): boolean {
  return (
    graph.ready &&
    activeGraphCanChat(graph) &&
    graph.alias === target.alias &&
    graph.kgID === target.kgID &&
    graph.companyID === target.companyID
  )
}

export function useActiveGraphState(): Accessor<ActiveGraphState> {
  const accessible = useAccessibleKnowledgeGraphs()
  // The access list comes from the query CACHE, never from `accessible.data`
  // (DITTO-2802). solid-query v6 serves `.data` from a projection that waits
  // on any refetch in flight, and `untrack` does not opt out of that wait in
  // Solid 2. So every access poll (every 15 s while a company graph is
  // visible) and every invalidation left this state pending, and with it
  // every graph-scoped key in the app. A space switch inside that window
  // never landed. `accessible` still owns the observer (fetching, polling,
  // refetch on mount) and the status reads.
  const accessibleList = useCachedAccessibleKnowledgeGraphs()
  const alias = activeGraphAlias
  const shouldResolveRedirect = () => {
    const requested = alias()
    if (
      !requested.includes("/") ||
      requested.startsWith("@") ||
      accessible.isPending
    ) {
      return false
    }
    return !findKnowledgeGraphByAlias(accessibleList(), requested)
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
  createEffect(
    () => ({
      canonicalAlias: queryData(redirected)?.alias,
      requestedAlias: alias(),
    }),
    ({ canonicalAlias, requestedAlias }) => {
      if (
        canonicalAlias &&
        !graphAliasMatches(canonicalAlias, requestedAlias)
      ) {
        canonicalizeActiveGraphAlias(canonicalAlias, requestedAlias)
      }
    }
  )
  // A legacy `?graph=<storage kgID>` link (CLI 3.6.1 session links) names a
  // graph the caller can already open under its real alias. Rewrite the URL to
  // that alias; until it lands the state below stays "loading", so nothing
  // reads or writes under a spelling the rest of the app cannot resolve.
  const storageKgMatch = () => {
    const requested = alias()
    if (accessible.isPending) return undefined
    const list = accessibleList()
    if (findKnowledgeGraphByAlias(list, requested)) return undefined
    return findKnowledgeGraphByStorageKgID(list, requested)
  }
  createEffect(
    () => ({ match: storageKgMatch()?.alias, requestedAlias: alias() }),
    ({ match, requestedAlias }) => {
      if (match) canonicalizeActiveGraphAlias(match, requestedAlias)
    }
  )
  const state = createMemo<ActiveGraphState>(
    () => {
      const requestedAlias = alias()
      if (!requestedAlias || requestedAlias === "main") {
        return {
          alias: "main",
          kgID: "",
          status: "main",
          label: "Personal Space",
          canWrite: true,
          canChat: true,
          canAdminister: true,
          owned: true,
          mode: "personal",
          ready: true,
        }
      }
      // Guard with isPending, not just isLoading: a persist-rehydrated or re-keyed
      // query is status:"pending"/fetchStatus:"idle" (isLoading false, data
      // undefined), and reading .data there still suspends. (#1845)
      if (accessible.isPending) {
        return {
          alias: requestedAlias,
          kgID: "",
          status: "loading",
          label: "Loading Space…",
          canWrite: false,
          ready: false,
        }
      }
      // Not `accessible.data` (DITTO-2142, DITTO-2802): this memo runs inside
      // every space switch, and the switch mounts readers that refetch an
      // access list older than ACCESS_REMOUNT_FRESH_MS. A `.data` read of that
      // refetching query, tracked or not, went pending under the switch and
      // never settled: the URL changed and the app stayed on the old space.
      const list = accessibleList()
      let match = findKnowledgeGraphByAlias(list, requestedAlias)
      if (!match && shouldResolveRedirect()) {
        if (redirected.isPending) {
          return {
            alias: requestedAlias,
            kgID: "",
            status: "loading",
            label: "Loading Space…",
            canWrite: false,
            ready: false,
          }
        }
        match = redirected.isSuccess ? queryData(redirected) : undefined
      }
      if (!match && storageKgMatch()) {
        return {
          alias: requestedAlias,
          kgID: "",
          status: "loading",
          label: "Loading Space…",
          canWrite: false,
          ready: false,
        }
      }
      if (!match) {
        return {
          alias: requestedAlias,
          kgID: "",
          status: "missing",
          label: "Unavailable Space",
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
        canChat: match.canChat ?? (match.canWrite || match.role === "student"),
        canAdminister: match.role === "owner" || match.role === "admin",
        ...(match.role !== undefined ? { role: match.role } : {}),
        ...(match.role === "student" ? { isStudent: true } : {}),
        owned: match.owned,
        mode: match.mode,
        ready: true,
        companyID: match.companyID,
        companySlug: match.companySlug,
        companyName: match.companyName,
      }
    },
    { equals: sameActiveGraphState }
  )
  createEffect(
    () => {
      const current = state()
      return current.ready && current.isStudent && current.kgID
        ? current.kgID
        : null
    },
    (studentKg) => {
      syncActiveStudentSpaceKgID(studentKg)
    }
  )
  return state
}

/**
 * The state is rebuilt as a new object on every recompute, and the access-list
 * query it reads re-notifies whenever its observers change. Every reader of the
 * state (the Settings shell, Files, the composer, …) mounts more of those
 * observers, so with the active Space not yet in the list — a Space just
 * created or archived, or a cold load of Settings with `?graph=` — an
 * unchanged "missing" state re-ran every reader, which disturbed the query
 * again, all within one flush: the tab froze. Readers now hear only a real
 * change.
 */
const sameActiveGraphState = (
  a: ActiveGraphState,
  b: ActiveGraphState
): boolean =>
  a.alias === b.alias &&
  a.kgID === b.kgID &&
  a.threadOwnerUID === b.threadOwnerUID &&
  a.status === b.status &&
  a.label === b.label &&
  a.canWrite === b.canWrite &&
  a.canChat === b.canChat &&
  a.canAdminister === b.canAdminister &&
  a.role === b.role &&
  a.isStudent === b.isStudent &&
  a.owned === b.owned &&
  a.mode === b.mode &&
  a.ready === b.ready &&
  a.companyID === b.companyID &&
  a.companySlug === b.companySlug &&
  a.companyName === b.companyName

// useActiveGraphKgID maps the active alias to its authoritative namespace.
// Explicit Personal Main is ""; an unresolved/loading/missing non-main alias is
// undefined. Consumers must gate graph reads while undefined so an unavailable
// company route can never hydrate Personal Main data under the wrong label.
export function useActiveGraphKgID(): Accessor<string | undefined> {
  const state = useActiveGraphState()
  return createMemo(() => (state().ready ? state().kgID : undefined))
}
