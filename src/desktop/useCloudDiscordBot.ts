import { type Accessor, createMemo } from "solid-js"
import { useConnectorConnections } from "@/hooks/useConnectorMessages"
import { useThreads } from "@/hooks/useThreads"
import { normalizeChatSidebarProvider } from "@/lib/chatSidebarProviders"
import { queryData } from "@/lib/queryData"

export interface CloudDiscordBotInfo {
  connected: boolean
  threadCount: number
}

/**
 * Authoritative, lifecycle-independent cloud Ditto Bot state for Discord.
 *
 * Combines live connector link status (`useConnectorConnections`) with live
 * cloud Discord thread counts (`useThreads().sidebarCounts`) so any Discord
 * surface (UnifiedDiscordPane, ChatContactsSidebar, LocalChatSurface) reads
 * current status before any drill pane mounts, while it is open, and after it
 * closes — including a freshly linked bot with zero chats.
 */
export function useCloudDiscordBot(
  enabled?: Accessor<boolean>
): Accessor<CloudDiscordBotInfo> {
  let connections: ReturnType<typeof useConnectorConnections> | null = null
  try {
    connections = useConnectorConnections(enabled)
  } catch {
    // Fail closed when rendered outside QueryClientProvider (e.g. isolated tests).
  }
  let threads: ReturnType<typeof useThreads> | null = null
  try {
    threads = useThreads()
  } catch {
    // Fail closed when rendered outside ThreadsProvider (e.g. isolated tests).
  }

  return createMemo<CloudDiscordBotInfo>(() => {
    if (enabled && !enabled()) {
      return { connected: false, threadCount: 0 }
    }
    const list = connections ? (queryData(connections) ?? []) : []
    const hasActiveConnection = list.some(
      (connection) =>
        normalizeChatSidebarProvider(connection.provider) === "discord" &&
        connection.status === "active"
    )
    const providers = threads?.sidebarCounts?.()?.providers ?? []
    let threadCount = 0
    for (const row of providers) {
      if (normalizeChatSidebarProvider(row.provider) === "discord") {
        threadCount += row.total
      }
    }
    return {
      connected:
        connections?.isSuccess || connections?.isError
          ? hasActiveConnection
          : hasActiveConnection || threadCount > 0,
      threadCount,
    }
  })
}
