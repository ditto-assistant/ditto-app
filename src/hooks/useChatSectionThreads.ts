import { useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  untrack,
} from "solid-js"
import {
  chatSidebarItemUrl,
  ChatSidebarSelectedItemSchema,
} from "@/api/chatSidebar"
import type { Session } from "@/api/sessions"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/** Resolve filed IDs directly; recent-history pagination never owns membership. */
export function useChatSectionThreads(
  ids: Accessor<string[]>,
  loaded: Accessor<Session[]>,
  onResolved?: (sessions: Session[]) => void
) {
  const { user } = useAuth()
  const graph = useActiveGraphKgID()
  const client = useQueryClient()
  const scope = createMemo(() => JSON.stringify([user()?.uid, graph()]))
  const missing = createMemo(() => {
    const known = new Set(loaded().map((row) => row.id))
    return JSON.stringify([...new Set(ids())].filter((id) => !known.has(id)))
  })
  const [records, setRecords] = createSignal<Record<string, Session>>({})
  const [failed, setFailed] = createSignal<ReadonlySet<string>>(new Set())
  const [loading, setLoading] = createSignal(false)
  const [retry, setRetry] = createSignal(0)
  // Undo can restore a filed chat after it left the shared metadata. These
  // imperative queries have no observer, so explicitly honor invalidations.
  // Fetch/data events are ignored: adopting one item must not restart its peers.
  let disposed = false
  let queuedScope: string | undefined
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "invalidate") return
    untrack(() => {
      const key = event.query.queryKey
      const uid = user()?.uid
      if (
        !uid ||
        key.length !== 5 ||
        key[0] !== "sessions" ||
        key[1] !== graph() ||
        key[2] !== uid ||
        key[3] !== "section-item" ||
        !(JSON.parse(missing()) as string[]).includes(String(key[4]))
      )
        return
      const identity = scope()
      if (queuedScope === identity) return
      queuedScope = identity
      queueMicrotask(() => {
        if (disposed || queuedScope !== identity) return
        queuedScope = undefined
        if (scope() === identity) setRetry((value) => value + 1)
      })
    })
  })
  onCleanup(() => {
    disposed = true
    queuedScope = undefined
    unsubscribe()
  })
  let retainedScope = ""
  createEffect(
    on([scope, missing, retry], ([identity, serialized, attempt]) => {
      const principal = user()
      const uid = principal?.uid
      const kg = graph()
      let canceled = false
      onCleanup(() => {
        canceled = true
      })
      const requested = JSON.parse(serialized) as string[]
      const previous = retainedScope === identity ? untrack(records) : {}
      retainedScope = identity
      setRecords(
        Object.fromEntries(
          Object.entries(previous).filter(([id]) => requested.includes(id))
        )
      )
      setFailed(new Set<string>())
      if (!uid || kg === undefined || !requested.length) {
        setLoading(false)
        return
      }
      const queue = requested.filter((id) => !previous[id] || attempt > 0)
      setLoading(queue.length > 0)
      const worker = async () => {
        while (queue.length && !canceled) {
          const id = queue.shift()!
          try {
            const response = await client.fetchQuery({
              queryKey: ["sessions", kg, uid, "section-item", id],
              queryFn: ({ signal }) =>
                fetchDittoAPIOrThrow(
                  chatSidebarItemUrl(uid, id, kg),
                  ChatSidebarSelectedItemSchema,
                  { signal, user: principal }
                ),
              // A registered row can disappear after archive/delete. Recheck
              // the server instead of resurrecting its earlier active copy.
              staleTime: 0,
              retry: false,
            })
            if (response.item.id !== id)
              throw new Error("Unexpected saved chat identity")
            if (!canceled) {
              setRecords((current) => ({ ...current, [id]: response.item }))
              // Adopt into the same metadata that rename/pin/archive patch
              // before the person can act on this newly resolved row.
              if (response.item.status === "active")
                onResolved?.([response.item])
            }
          } catch {
            if (!canceled) {
              setRecords((current) =>
                Object.fromEntries(
                  Object.entries(current).filter(([key]) => key !== id)
                )
              )
              setFailed((current) => new Set([...current, id]))
            }
          }
        }
      }
      void Promise.all(
        Array.from({ length: Math.min(4, queue.length) }, worker)
      ).finally(() => {
        if (!canceled) {
          setLoading(false)
        }
      })
    })
  )
  return {
    records,
    failed,
    loading,
    retry: () => setRetry((value) => value + 1),
  }
}
