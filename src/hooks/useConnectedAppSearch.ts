import type { Accessor } from "solid-js"
import { useComposioApps } from "@/hooks/useComposioApps"
import { useGitHubStatus } from "@/hooks/useGitHub"
import { useMCPServersList } from "@/hooks/useMCPServers"
import { useNativeApps } from "@/hooks/useNativeApps"
import { useT } from "@/i18n"
import { connectedAppResults } from "@/lib/connectedAppSearch"
import { MENTION_COMPOSIO_APPS_LIMIT } from "@/lib/prefetchMentionSources"
import { queryData } from "@/lib/queryData"

/**
 * The person's connected apps for ⌘K search, from the lists Connectors and the
 * composer's @ picker read. The @ picker's idle prefetch usually has most of
 * them cached already. Nothing loads until `enabled`.
 */
export function useConnectedAppSearch(enabled: Accessor<boolean>) {
  const t = useT()
  const connected = useComposioApps(() => ({
    enabled: enabled(),
    status: "connected",
    limit: MENTION_COMPOSIO_APPS_LIMIT,
  }))
  const attention = useComposioApps(() => ({
    enabled: enabled(),
    status: "needs_attention",
    limit: MENTION_COMPOSIO_APPS_LIMIT,
  }))
  const native = useNativeApps(enabled)
  const github = useGitHubStatus({ enabled })
  const servers = useMCPServersList(enabled)
  const lists = [connected, attention, native, github, servers]
  const failed = () =>
    lists.filter((list) => list.isError && !list.isRefetchError)

  return {
    apps: () =>
      connectedAppResults(
        {
          // An app with one broken account among several is in both lists; the
          // broken one is what its row should say.
          composio: [attention, connected].flatMap(
            (list) => queryData(list)?.pages.flatMap((page) => page.apps) ?? []
          ),
          native: queryData(native)?.apps ?? [],
          github: queryData(github),
          servers: queryData(servers)?.servers ?? [],
        },
        t
      ),
    /** Some list has not answered yet: every query starts on a placeholder. */
    isLoading: () =>
      enabled() &&
      lists.some(
        (list) => list.isPending || (list.isPlaceholderData && list.isFetching)
      ),
    isError: () => enabled() && failed().length > 0,
    retry: () => {
      for (const list of failed()) void list.refetch()
    },
  }
}
