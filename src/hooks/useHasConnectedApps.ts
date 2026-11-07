import type { Accessor } from "solid-js"
import { useComposioApps } from "@/hooks/useComposioApps"
import { useConnectorConnections } from "@/hooks/useConnectorMessages"
import { queryData } from "@/lib/queryData"

/**
 * Whether the account has connected at least one app: a chat app (Slack,
 * Telegram, Google Messages…) or a Composio toolkit (Gmail, Calendar, Notion…).
 *
 * `undefined` until both lists have answered, so a surface that nudges people
 * to connect apps never flashes the nudge at an account that already has some.
 */
export function useHasConnectedApps(
  enabled?: Accessor<boolean>
): Accessor<boolean | undefined> {
  const connections = useConnectorConnections(enabled)
  const composio = useComposioApps(() => ({
    status: "connected",
    limit: 1,
    enabled: enabled ? enabled() : true,
  }))
  return () => {
    const chat = queryData(connections)
    const chatConnected = !!chat?.some(
      (connection) => connection.status !== "disconnected"
    )
    if (chatConnected) return true
    // The Composio catalog seeds an empty placeholder page; only a real
    // answer can say "none".
    const composioAnswered = composio.isSuccess && !composio.isPlaceholderData
    const composioConnected =
      composioAnswered &&
      !!composio.data?.pages.some((page) => page.apps.length > 0)
    if (composioConnected) return true
    if (!connections.isSuccess || !composioAnswered) return undefined
    return false
  }
}
