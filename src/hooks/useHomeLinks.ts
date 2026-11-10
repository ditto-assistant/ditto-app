import { useQueryClient } from "@tanstack/solid-query"
import { HomeLinksSchema, homeLinksURL, markHomeLink } from "@/api/homeLinks"
import type { HomeLinks } from "@/api/homeLinks"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import {
  createPreviewPoll,
  linkWrites,
  recordLinkWrite,
  withLinkDismissed,
  withLinkOpened,
} from "@/lib/homeLinks"
import { useDittoQuery } from "@/lib/useDittoQuery"

const homeLinksKey = (kgID: string | undefined) => ["home-links", kgID] as const
const writeScope = (kgID: unknown) => String(kgID ?? "")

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
  // While an open or hide is being recorded, any refetch could return the
  // pre-write server state and undo the optimistic update. The tracker is
  // module-level, so every mounted observer of this graph pauses: polling,
  // focus and remount refetches alike.
  const writing = (q: { queryKey: readonly unknown[] }) =>
    linkWrites.active(writeScope(q.queryKey[1]))
  const query = useDittoQuery({
    queryKey: () => homeLinksKey(kg()),
    url: () => homeLinksURL(kg()),
    schema: HomeLinksSchema,
    enabled: () => graph().ready,
    staleTime: 60_000,
    refetchOnWindowFocus: (q) => !writing(q),
    refetchOnMount: (q) => !writing(q),
    retry: 1,
    refetchInterval: (q) =>
      writing(q)
        ? false
        : previewPoll(
            q.state.data as HomeLinks | undefined,
            JSON.stringify(q.queryKey)
          ),
  })

  const record = (
    id: string,
    action: "opened" | "dismiss",
    update: (data: HomeLinks, id: string) => HomeLinks
  ) =>
    recordLinkWrite(
      queryClient,
      linkWrites,
      [...homeLinksKey(kg())],
      writeScope(kg()),
      (data) => update(data, id),
      () => markHomeLink(id, action)
    )

  // Fire-and-forget: a failed open record must never block opening the link.
  // An opened link leaves "missed" (and loses its unread dot) at once.
  const opened = (id: string) => {
    void record(id, "opened", withLinkOpened).catch(() => undefined)
  }
  const dismiss = (id: string) => record(id, "dismiss", withLinkDismissed)
  return { query, opened, dismiss }
}
