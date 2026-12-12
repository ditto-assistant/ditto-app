import { createStore } from "solid-js"
import { getActiveAuth } from "@/lib/firebase"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import {
  fetchMemoryByPairID,
  fetchMemoryBySourcePairID,
} from "@/api/getSingleMemory"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import { msg, useT } from "@/i18n"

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
  const viewMemory = async (pairID: string, graph?: string) => {
    const kg = graph ?? activeKgID()
    if (kg === undefined) {
      toast.error(t(msg("Wait for the workspace to finish loading.")))
      return
    }
    const uid = getActiveAuth().currentUser?.uid
    const cacheKey = JSON.stringify([uid, kg, pairID])
    const cached = cachedMemory(cacheKey)
    if (cached) {
      setPendingMemory(cached)
      onRecalled?.(cached.source)
      return
    }
    setLoadingIds((draft) => {
      draft[pairID] = true
    })
    try {
      const memoryResult = await fetchMemoryByPairID(pairID, kg)
      if (getActiveAuth().currentUser?.uid !== uid) return
      if (graph === undefined && activeKgID() !== kg) {
        if (activeKgID() === undefined)
          toast.info(
            t(
              msg(
                "Wait for the workspace to finish loading, then open the memory again."
              )
            )
          )
        return
      }
      memoryViewCache.set(cacheKey, { memory: memoryResult, at: Date.now() })
      setPendingMemory(memoryResult)
      onRecalled?.(memoryResult.source)
    } catch (error) {
      if (
        getActiveAuth().currentUser?.uid === uid &&
        (graph !== undefined || activeKgID() === kg)
      ) {
        notifyError(error, t, {
          operation: t(msg("Couldn’t open this memory")),
          where: "Memory viewer",
        })
      }
    } finally {
      setLoadingIds((draft) => {
        draft[pairID] = false
      })
    }
  }

  const viewMemoryBySourcePairID = async (sourcePairID: string) => {
    const key = sourceLoadingKey(sourcePairID)
    const cached = cachedMemory(key)
    if (cached) {
      setPendingMemory(cached)
      return
    }
    setLoadingIds((draft) => {
      draft[key] = true
    })
    try {
      const memoryResult = await fetchMemoryBySourcePairID(sourcePairID)
      memoryViewCache.set(key, { memory: memoryResult, at: Date.now() })
      setPendingMemory(memoryResult)
    } catch (error) {
      console.error(`Failed to load source memory: ${error}`)
      toast.error(
        t(msg("Failed to load source memory: {{error}}"), {
          error: String(error),
        })
      )
    } finally {
      setLoadingIds((draft) => {
        draft[key] = false
      })
    }
  }

  return {
    viewMemory,
    viewMemoryBySourcePairID,
    isLoading,
    isSourcePairLoading,
  }
}
