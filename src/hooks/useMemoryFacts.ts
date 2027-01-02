import { queryData } from "@/lib/queryData"
import { useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js"
import { sovereignHttpTransport } from "@/api/sovereignMemory"
import {
  SOVEREIGN_DEVICE_KEY,
  SOVEREIGN_ROSTER_KEY,
  sovereignPlatform,
  useSovereignMemoryEnabled,
  useSovereignStatus,
} from "./useSovereignMemory"
import { createBrowserDeviceStore } from "@heyditto/sovereign-memory/opfsStore"
import { openFactSession } from "@/lib/sovereign/facts"
import type { UnlockRequest } from "@heyditto/sovereign-memory/unlock"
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
import {
  featuresLoaded,
  useFeature,
  useFeatures,
  useFeaturesAnswer,
} from "@/hooks/useFeatures"
import { useDittoQuery } from "@/lib/useDittoQuery"

const QUERY_KEY = "memory-facts"
/** How often to look for facts while earlier conversations are being read. */
const HISTORY_POLL_MS = 15_000

export interface MemoryFactsController {
  scope: Accessor<string>
  sovereign: Accessor<boolean>
  recall?: Accessor<
    Awaited<ReturnType<typeof openFactSession>>["recall"] | undefined
  >
  locked: Accessor<boolean>
  unlock: (request: UnlockRequest) => Promise<void>
  lock: () => void
  sync: () => Promise<void>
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
  save: (input: SaveMemoryFactInput, replaceId?: string) => Promise<MemoryFact>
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
  const answer = useFeaturesAnswer()
  const offered = useSovereignMemoryEnabled()
  const status = useSovereignStatus(() => enabled() && offered())
  const ready = () => enabled() && answer() === "current" && !!user()?.uid
  const sovereign = () =>
    ready() &&
    offered() &&
    status.isSuccess &&
    queryData(status)?.enrolled === true
  const standard = () =>
    ready() &&
    (!offered() || (status.isSuccess && queryData(status)?.enrolled === false))
  const scope = createMemo(
    () =>
      (user()?.uid ?? "") +
      (sovereign() ? ":vault" : standard() ? ":standard" : ":waiting")
  )
  type Session = Awaited<ReturnType<typeof openFactSession>>
  // Never put decrypted data, credentials or undo state into persisted query data.
  const [opened, setOpened] = createSignal<{
    session: Session
    list: MemoryFactList
    key: string
  } | null>(null)
  let disposed = false
  let generation = 0
  const lock = () => {
    generation++
    setOpened(null)
  }
  createEffect(scope, (key) => {
    if (opened() && opened()?.key !== key) lock()
  })
  onCleanup(() => {
    disposed = true
    lock()
  })
  const active = () => (opened()?.key === scope() ? opened() : null)
  const update = (session: Session, list: MemoryFactList) => {
    if (active()?.session === session)
      setOpened({ session, list, key: scope() })
  }
  const query = useDittoQuery({
    // useDittoQuery appends the signed-in user's id, so the cached key is
    // [QUERY_KEY, uid]: the key refresh() invalidates below.
    queryKey: [QUERY_KEY],
    url: (uid) => memoryFactsPath(uid),
    schema: MemoryFactListSchema,
    enabled: standard,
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
  const standardUid = async () => {
    const id = uid()
    if (
      disposed ||
      !standard() ||
      (offered() && (await sovereignHttpTransport.status()).enrolled) ||
      user()?.uid !== id ||
      !standard()
    )
      throw new Error("Memory protection changed")
    return id
  }
  const refresh = () =>
    client.invalidateQueries({ queryKey: [QUERY_KEY, user()?.uid] })

  // Status "error" can still hold the last good answer, so read the data
  // whenever the query is not pending.
  const cached = () =>
    standard() && !query.isPending ? queryData(query) : active()?.list

  // A transient refresh error is still loading until the session has
  // exhausted its shared retry budget.
  const flagKnown = () => featuresLoaded(features)
  const flagsFailed = () => answer() === "unreadable"

  return {
    enabled,
    flagKnown,
    scope,
    sovereign,
    lock,
    recall: () => active()?.session.recall,
    locked: () => sovereign() && !active(),
    sync: async () => {
      const session = active()?.session
      if (session) update(session, await session.sync())
    },
    unlock: async (request) => {
      if (!sovereign()) throw new Error("Vault unavailable")
      const key = scope()
      const attempt = ++generation
      const current = () =>
        !disposed && attempt === generation && key === scope()
      const session = await openFactSession(
        {
          uid: uid(),
          transport: sovereignHttpTransport,
          store: createBrowserDeviceStore({ keepMemories: true }),
          platform: sovereignPlatform(),
          current,
          onRevoked: lock,
        },
        request
      )
      if (current()) {
        setOpened({ session, list: session.initial, key })
        for (const queryKey of [SOVEREIGN_DEVICE_KEY, SOVEREIGN_ROSTER_KEY])
          void client.invalidateQueries({ queryKey: [queryKey] })
      }
    },
    // Until the flags answer, "off" is not known yet: keep loading rather
    // than telling someone with the flag that this isn't available.
    loading: () =>
      !flagsFailed() &&
      (!flagKnown() ||
        (enabled() && !sovereign() && (!standard() || query.isPending))),
    // A failed background refresh keeps the facts already on screen: only a
    // failure with nothing to show is the error state. Flags that did not
    // load are one too, on the same terms: with nothing on screen it is not
    // known whether this is available, and with facts on screen they stay.
    failed: () =>
      (flagsFailed() ||
        (standard() && query.isError) ||
        (offered() && status.isError)) &&
      cached() === undefined,
    list: cached,
    refetch: () => {
      if (flagsFailed()) void features.refetch()
      else if (standard()) void query.refetch()
      else if (offered()) void status.refetch()
    },
    save: async (input, replaceId) => {
      const session = active()?.session
      if (session) {
        const { list, fact } = await session.save(input, replaceId)
        update(session, list)
        return fact
      }
      const result = await saveMemoryFact(await standardUid(), input)
      if (result.err) throw result.err
      await refresh()
      return result.ok as MemoryFact
    },
    remove: async (id) => {
      const session = active()?.session
      if (session) {
        const { list, token } = await session.remove(id)
        update(session, list)
        return token
      }
      const result = await removeMemoryFact(await standardUid(), id)
      if (result.err) throw result.err
      await refresh()
      return result.ok?.removalId ?? ""
    },
    undoRemove: async (removalId) => {
      const session = active()?.session
      if (session) {
        update(session, await session.undo(removalId))
        return
      }
      const result = await undoMemoryFactRemoval(await standardUid(), removalId)
      if (result.err) throw result.err
      await refresh()
    },
  }
}
