import { type Accessor, createMemo } from "solid-js"
import { useConnectorConnections } from "@/hooks/useConnectorMessages"
import { useThreads } from "@/hooks/useThreads"
import { normalizeChatSidebarProvider } from "@/lib/chatSidebarProviders"
import { queryData } from "@/lib/queryData"

export interface CloudDiscordBotInfo {
  connected: boolean
  threadCount: number
  connectionId?: string
  syncPaused: boolean
}

/**
 * Authoritative, lifecycle-independent cloud Ditto Bot state for Discord.
 *
 * Combines live connector link status (`useConnectorConnections`) with live
 * cloud Discord thread counts (`useThreads().sidebarCounts`) so any Discord
 * surface (UnifiedDiscordPane, ChatContactsSidebar, LocalChatSurface) reads
 * current status before any drill pane mounts, while it is open, and after it
 * closes — including a freshly linked bot with zero chats.
 *
 * Desktop-only Discord rows (`desktopOnly: true`) hold synced user-account
 * threads without a hosted bot credential and are excluded here so they never
 * falsely appear as a connected Ditto Bot.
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
      return { connected: false, threadCount: 0, syncPaused: false }
    }
    const list = connections ? (queryData(connections) ?? []) : []
    const hostedBot = list.find(
      (connection) =>
        normalizeChatSidebarProvider(connection.provider) === "discord" &&
        connection.status === "active" &&
        !connection.desktopOnly
    )
    const hasActiveConnection = Boolean(hostedBot)
    const loadedSessions = threads?.sessions?.() ?? []
    let desktopLocalDiscordCount = 0
    let hostedBotDiscordCount = 0
    for (const session of loadedSessions) {
      if (
        session.status === "archived" ||
        session.status === "deleted" ||
        normalizeChatSidebarProvider(
          typeof session.metadata?.provider === "string"
            ? session.metadata.provider
            : undefined
        ) !== "discord"
      ) {
        continue
      }
      if (session.metadata?.source === "desktop-local") {
        desktopLocalDiscordCount += 1
      } else {
        hostedBotDiscordCount += 1
      }
    }
    const providers = threads?.sidebarCounts?.()?.providers ?? []
    let providerTotal = 0
    for (const row of providers) {
      if (normalizeChatSidebarProvider(row.provider) === "discord") {
        providerTotal += row.total
      }
    }
    const threadCount =
      desktopLocalDiscordCount > 0
        ? Math.max(
            hostedBotDiscordCount,
            providerTotal - desktopLocalDiscordCount
          )
        : Math.max(hostedBotDiscordCount, providerTotal)
    const connected =
      connections?.isSuccess || connections?.isError
        ? hasActiveConnection
        : hasActiveConnection || threadCount > 0
    return {
      connected,
      threadCount: connected ? threadCount : 0,
      connectionId: hostedBot?.id,
      syncPaused: Boolean(hostedBot?.syncPaused),
    }
  })
}
