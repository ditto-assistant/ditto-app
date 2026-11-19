import { useQueryClient } from "@tanstack/solid-query"
import { HomeLinksSchema, homeLinksURL, markHomeLink } from "@/api/homeLinks"
import type { HomeLink, HomeLinks } from "@/api/homeLinks"
import { getNotificationScopeRevision } from "@/components/notifications/notificationList"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { openURLForCurrentPlatform } from "@/lib/desktop"
import {
  createPreviewPoll,
  homeLinkHref,
  linkWrites,
  recordLinkWrite,
  withLinkDismissed,
  withLinkOpened,
} from "@/lib/homeLinks"
import { isDesktopApp } from "@/lib/platform"
import { toast } from "@/lib/toast"
import { useDittoQuery } from "@/lib/useDittoQuery"

const homeLinksKey = (kgID: string | undefined) => ["home-links", kgID] as const
const writeScope = (kgID: unknown) => String(kgID ?? "")

/**
 * Home's links module (DITTO-2397). One bounded request: the backend indexes
 * new messages incrementally and fetches previews in the background, so a
 * response with pending previews is refetched for a bounded time, then left.
 */
export function useHomeLinks() {
  const t = useT()
  const { activeAccountID, isCurrentPrincipal } = useAuth()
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

  const open = async (link: HomeLink, event?: MouseEvent) => {
    const href = homeLinkHref(link)
    if (!href) return

    if (isDesktopApp()) {
      event?.preventDefault()
      const account = activeAccountID()
      const graphId = kg()
      const scope = getNotificationScopeRevision()
      const stillActive = () =>
        isCurrentPrincipal() &&
        activeAccountID() === account &&
        kg() === graphId &&
        getNotificationScopeRevision() === scope

      try {
        await openURLForCurrentPlatform(href)
      } catch {
        if (!stillActive()) return
        toast.error(t(msg("Couldn't open this link.")), {
          retention: "transient",
          action: {
            label: t(msg("Copy link")),
            onClick: async () => {
              if (!stillActive()) return
              const copied = await copyTextToClipboard(href)
              if (!stillActive()) return
              if (copied) toast.success(t(msg("Link copied")))
              else
                toast.error(t(msg("Could not copy the link")), {
                  retention: "transient",
                })
            },
          },
        })
        return
      }
      if (!stillActive()) return
    } else if (!event) {
      // Row anchors handle their own navigation, including modified clicks.
      window.open(href, "_blank", "noopener,noreferrer")
    }

    void record(link.id, "opened", withLinkOpened).catch(() => undefined)
  }

  const dismiss = (id: string) => record(id, "dismiss", withLinkDismissed)
  return { query, open, dismiss }
}
