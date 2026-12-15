import { queryData } from "@/lib/queryData"
import { useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { FLAG_MEMORY_FACTS } from "@/api/features"
import {
  type MemoryFact,
  type MemoryFactList,
  MemoryFactListSchema,
  memoryFactsPath,
  removeMemoryFact,
  saveMemoryFact,
  type SaveMemoryFactInput,
  undoMemoryFactRemoval,
} from "@/api/memoryFacts"
import { useAuth } from "@/hooks/useAuth"
import { featuresLoaded, useFeature, useFeatures } from "@/hooks/useFeatures"
import { useDittoQuery } from "@/lib/useDittoQuery"

const QUERY_KEY = "memory-facts"
/** How often to look for facts while earlier conversations are being read. */
const HISTORY_POLL_MS = 15_000

export interface MemoryFactsController {
  /** The memory_facts flag: closed until it is known to be on. */
  enabled: Accessor<boolean>
  /** The flags have answered, so a closed flag really means off. */
  flagKnown: Accessor<boolean>
  /** Nothing to show yet: the first answer has not arrived. */
  loading: Accessor<boolean>
  /** The first load failed and there is nothing to show. */
  failed: Accessor<boolean>
  /** The topics and current facts; undefined until loaded. */
  list: Accessor<MemoryFactList | undefined>
  refetch: () => void
  /** Add a fact or replace a one-value topic's value. Throws on failure. */
  save: (input: SaveMemoryFactInput) => Promise<MemoryFact>
  /**
   * Stop Ditto using a fact. Resolves to the id that undoes it; throws on
   * failure.
   */
  remove: (id: string) => Promise<string>
  /** Take a removal back, exactly as it was. Throws on failure. */
  undoRemove: (removalId: string) => Promise<void>
}

/**
 * What Ditto knows about the signed-in person, for the About you view.
 *
 * Only that view reads this, under its own Suspense boundary, so plain
 * isPending guards are enough. No `fallback`: a failed first load must show
 * its error state, not an empty list that reads as "Ditto knows nothing".
 */
export function useMemoryFacts(): MemoryFactsController {
  const { user } = useAuth()
  const client = useQueryClient()
  const enabled = useFeature(FLAG_MEMORY_FACTS)
  const features = useFeatures()
  const query = useDittoQuery({
    // useDittoQuery appends the signed-in user's id, so the cached key is
    // [QUERY_KEY, uid]: the key refresh() invalidates below.
    queryKey: [QUERY_KEY],
    url: (uid) => memoryFactsPath(uid),
    schema: MemoryFactListSchema,
    enabled,
    staleTime: 30_000,
    retry: false,
    // What the history holds arrives all at once when it has been read, so
    // look again while that is under way.
    refetchInterval: (q) =>
      q.state.data?.historyPending ? HISTORY_POLL_MS : false,
  })

  const uid = (): string => {
    const id = user()?.uid
    if (!id) throw new Error("Not signed in")
    return id
  }
  const refresh = () =>
    client.invalidateQueries({ queryKey: [QUERY_KEY, user()?.uid] })

  // Status "error" can still hold the last good answer, so read the data
  // whenever the query is not pending.
  const cached = () => (query.isPending ? undefined : queryData(query))

  // The flags request settled without flags: it failed (see featuresLoaded).
  // isSuccess is a plain store property: reading it cannot suspend.
  const flagKnown = () => featuresLoaded(features)
  const flagsFailed = () =>
    features.isError || (features.isSuccess && !flagKnown())

  return {
    enabled,
    flagKnown,
    // Until the flags answer, "off" is not known yet: keep loading rather
    // than telling someone with the flag that this isn't available.
    loading: () =>
      !flagsFailed() && (!flagKnown() || (enabled() && query.isPending)),
    // A failed background refresh keeps the facts already on screen: only a
    // failure with nothing to show is the error state. Flags that did not
    // load are one too, on the same terms: with nothing on screen it is not
    // known whether this is available, and with facts on screen they stay.
    failed: () => (flagsFailed() || query.isError) && cached() === undefined,
    list: cached,
    refetch: () => {
      if (flagsFailed()) void features.refetch()
      else void query.refetch()
    },
    save: async (input) => {
      const result = await saveMemoryFact(uid(), input)
      if (result.err) throw result.err
      await refresh()
      return result.ok as MemoryFact
    },
    remove: async (id) => {
      const result = await removeMemoryFact(uid(), id)
      if (result.err) throw result.err
      await refresh()
      return result.ok?.removalId ?? ""
    },
    undoRemove: async (removalId) => {
      const result = await undoMemoryFactRemoval(uid(), removalId)
      if (result.err) throw result.err
      await refresh()
    },
  }
}
