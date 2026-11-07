import { useQueryClient } from "@tanstack/solid-query"
import { HomeLinksSchema, homeLinksURL, markHomeLink } from "@/api/homeLinks"
import type { HomeLinks } from "@/api/homeLinks"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import {
  createPreviewPoll,
  withLinkDismissed,
  withLinkOpened,
} from "@/lib/homeLinks"
import { useDittoQuery } from "@/lib/useDittoQuery"

const homeLinksKey = (kgID: string | undefined) => ["home-links", kgID] as const

/**
 * Home's links module (DITTO-2397). One bounded request: the backend indexes
 * new messages incrementally and fetches previews in the background, so a
 * response with pending previews is refetched for a bounded time, then left.
 */
export function useHomeLinks() {
  const graph = useActiveGraphState()
  const queryClient = useQueryClient()
  const kg = () => (graph().ready ? graph().kgID : undefined)
  // Time-bounded, not dataUpdateCount-bounded: the optimistic cache writes
  // below also bump dataUpdateCount and would end polling early.
  const previewPoll = createPreviewPoll()
  // While an open or hide is being recorded, a poll could return the
  // pre-write server state and undo the optimistic update until the final
  // refetch. Polling pauses until every such write settles.
  let writesInFlight = 0
  const query = useDittoQuery({
    queryKey: () => homeLinksKey(kg()),
    url: () => homeLinksURL(kg()),
    schema: HomeLinksSchema,
    enabled: () => graph().ready,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
    refetchInterval: (q) =>
      writesInFlight > 0
        ? false
        : previewPoll(
            q.state.data as HomeLinks | undefined,
            JSON.stringify(q.queryKey)
          ),
  })

  // Fire-and-forget: a failed open record must never block opening the link.
  // An opened link leaves "missed" (and loses its unread dot) at once; the
  // refetch after the record settles reconciles a failure.
  const opened = (id: string) => {
    const key = [...homeLinksKey(kg())]
    writesInFlight += 1
    void queryClient
      .cancelQueries({ queryKey: key })
      .then(() => {
        queryClient.setQueriesData<HomeLinks>({ queryKey: key }, (old) =>
          old ? withLinkOpened(old, id) : old
        )
        return markHomeLink(id, "opened")
      })
      .catch(() => undefined)
      .finally(() => {
        writesInFlight -= 1
        void queryClient.invalidateQueries({ queryKey: key })
      })
  }
  const dismiss = async (id: string) => {
    const key = [...homeLinksKey(kg())]
    writesInFlight += 1
    try {
      await queryClient.cancelQueries({ queryKey: key })
      queryClient.setQueriesData<HomeLinks>({ queryKey: key }, (old) =>
        old ? withLinkDismissed(old, id) : old
      )
      await markHomeLink(id, "dismiss")
    } finally {
      writesInFlight -= 1
      void queryClient.invalidateQueries({ queryKey: key })
    }
  }
  return { query, opened, dismiss }
}
