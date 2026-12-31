import { createStore } from "solid-js"
import { getActiveAuth } from "@/lib/firebase"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import {
  fetchMemoryByPairID,
  fetchMemoryBySourcePairID,
} from "@/api/getSingleMemory"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import { msg, useT } from "@/i18n"
import { withMemoryGraph } from "@/lib/memoryGraph"

/**
 * Hook for viewing memories by fetching and opening them in the memory node viewer.
 * Consolidates duplicated memory fetching logic from MemoryResultCard, SeedMemoriesDisplay,
 * and MarkdownRenderer into a single reusable hook.
 */
// Second-click instant: a memory pair is immutable once its response lands, and
// the v5 read is served with Cache-Control max-age=300 — mirror that TTL here so
// re-opening a Ditto memory link renders with ZERO network (also skips the CORS
// preflight round-trip). Module-level so every useMemoryViewer() consumer shares it.
const memoryViewCache = new Map<
  string,
  { memory: Awaited<ReturnType<typeof fetchMemoryByPairID>>; at: number }
>()
const MEMORY_VIEW_CACHE_TTL_MS = 5 * 60 * 1000

function cachedMemory(key: string) {
  const hit = memoryViewCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > MEMORY_VIEW_CACHE_TTL_MS) {
    memoryViewCache.delete(key)
    return null
  }
  return hit.memory
}

export function useMemoryViewer(onRecalled?: (source?: string) => void) {
  const t = useT()
  const [loadingIds, setLoadingIds] = createStore<Record<string, boolean>>({})
  const isLoading = (pairID: string) => loadingIds[pairID] ?? false
  const sourceLoadingKey = (sourcePairID: string) => `source:${sourcePairID}`
  const isSourcePairLoading = (sourcePairID: string) =>
    loadingIds[sourceLoadingKey(sourcePairID)] ?? false
  // The graph the user is currently viewing (?graph=). Threaded into the
  // KG-aware v5 read so a memory recalled from a subscribed/shared graph (which
  // the caller doesn't own) opens instead of 404'ing, while staying scoped to
  // the active graph. "" = main KG (no graph param sent).
  const activeKgID = useActiveGraphKgID()

  // `graph` names the graph the memory is in when that is known and is not
  // the one being viewed ("" = the person's main memory, where their facts
  // come from); left out, the active graph is used.
  async function openMemory(
    kind: "pair" | "source",
    pairID: string,
    graph?: string
  ) {
    const kg = graph ?? activeKgID()
    const uid = getActiveAuth().currentUser?.uid
    if (!uid) {
      toast.error(t(msg("Sign in to open this memory.")))
      return
    }
    if (kind === "pair" && kg === undefined) {
      toast.error(t(msg("Wait for the workspace to finish loading.")))
      return
    }
    // The source endpoint has no graph parameter. While the graph resolves, bind
    // the request to the original route and skip the graph-scoped cache.
    const alias = kg === undefined ? activeGraphAlias() : undefined
    const sameSpace = () =>
      graph !== undefined ||
      (kg === undefined ? activeGraphAlias() === alias : activeKgID() === kg)
    const cacheKey =
      kg === undefined ? null : JSON.stringify([uid, kg, kind, pairID])
    const loadingKey = kind === "source" ? sourceLoadingKey(pairID) : pairID
    const cached = cacheKey && cachedMemory(cacheKey)
    if (cached) {
      setPendingMemory(cached)
      if (kind === "pair") onRecalled?.(cached.source)
      return
    }
    setLoadingIds((draft) => {
      draft[loadingKey] = true
    })
    try {
      const memoryResult = withMemoryGraph(
        kind === "source"
          ? await fetchMemoryBySourcePairID(pairID)
          : await fetchMemoryByPairID(pairID, kg),
        uid,
        // A source read is not scoped to a graph, so only the server knows.
        kind === "source" ? undefined : kg
      )
      if (getActiveAuth().currentUser?.uid !== uid) return
      // A source lookup has no graph parameter, but a pending viewer belongs
      // to the Space that requested it. Never open its contents in another.
      if (!sameSpace()) {
        toast.info(
          t(
            msg(
              "The workspace changed. Return to the original Space to open this memory."
            )
          )
        )
        return
      }
      if (cacheKey)
        memoryViewCache.set(cacheKey, { memory: memoryResult, at: Date.now() })
      setPendingMemory(memoryResult)
      if (kind === "pair") onRecalled?.(memoryResult.source)
    } catch (error) {
      if (getActiveAuth().currentUser?.uid === uid && sameSpace()) {
        notifyError(error, t, {
          operation: t(msg("Couldn’t open this memory")),
          where: "Memory viewer",
        })
      }
    } finally {
      setLoadingIds((draft) => {
        draft[loadingKey] = false
      })
    }
  }

  const viewMemory = (pairID: string, graph?: string) =>
    openMemory("pair", pairID, graph)
  const viewMemoryBySourcePairID = (sourcePairID: string) =>
    openMemory("source", sourcePairID)

  return {
    viewMemory,
    viewMemoryBySourcePairID,
    isLoading,
    isSourcePairLoading,
  }
}
