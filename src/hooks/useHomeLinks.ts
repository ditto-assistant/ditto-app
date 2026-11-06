import { useQueryClient } from "@tanstack/solid-query"
import { HomeLinksSchema, homeLinksURL, markHomeLink } from "@/api/homeLinks"
import type { HomeLinks } from "@/api/homeLinks"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useDittoQuery } from "@/lib/useDittoQuery"

const homeLinksKey = (kgID: string | undefined) => ["home-links", kgID] as const

/**
 * Home's links module (DITTO-2397). One bounded request: the backend indexes
 * new messages incrementally and fetches previews in the background, so a
 * response with pending previews is refetched a couple of times, then left.
 */
export function useHomeLinks() {
  const graph = useActiveGraphState()
  const queryClient = useQueryClient()
  const kg = () => (graph().ready ? graph().kgID : undefined)
  const query = useDittoQuery({
    queryKey: () => homeLinksKey(kg()),
    url: () => homeLinksURL(kg()),
    schema: HomeLinksSchema,
    enabled: () => graph().ready,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
    refetchInterval: (q) => {
      const data = q.state.data as HomeLinks | undefined
      const pending = [...(data?.recent ?? []), ...(data?.missed ?? [])].some(
        (link) => link.previewPending
      )
      return pending && q.state.dataUpdateCount < 4 ? 6_000 : false
    },
  })

  // Fire-and-forget: a failed open record must never block opening the link.
  const opened = (id: string) => {
    void markHomeLink(id, "opened").catch(() => undefined)
  }
  const dismiss = async (id: string) => {
    const key = [...homeLinksKey(kg())]
    await queryClient.cancelQueries({ queryKey: key })
    const drop = (links: HomeLinks["recent"]) =>
      links.filter((link) => link.id !== id)
    queryClient.setQueriesData<HomeLinks>({ queryKey: key }, (old) =>
      old ? { ...old, recent: drop(old.recent), missed: drop(old.missed) } : old
    )
    try {
      await markHomeLink(id, "dismiss")
    } finally {
      void queryClient.invalidateQueries({ queryKey: key })
    }
  }
  return { query, opened, dismiss }
}
