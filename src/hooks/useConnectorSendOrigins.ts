import { useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createEffect, createMemo } from "solid-js"
import type { ConnectorMessage } from "@/api/connectors"
import {
  type ConnectorSendOrigin,
  ConnectorSendOriginsSchema,
} from "@/api/connectorSendOrigins"
import type { Session } from "@/api/sessions"
import {
  localMessagePrefix,
  parseLocalSessionID,
} from "@/desktop/local-chat-model"
import { latestQueryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

const ORIGINS_STALE_MS = 60_000
// An agent's message can reach the chat before the backend finishes recording
// what sent it, so a new message asks again a moment later.
export const ORIGINS_REFRESH_DELAY_MS = 2_000

interface OriginTarget {
  provider: string
  conversation: string
  /** What the app puts in front of the provider's message id. */
  messagePrefix: string
}

/** How the backend names this conversation, or null when it records no sends. */
export function sendOriginTarget(
  session: Pick<Session, "id" | "metadata">
): OriginTarget | null {
  const local = parseLocalSessionID(session.id)
  if (local) {
    // Agents cannot send through iMessage.
    if (local.service === "imessage") return null
    return {
      provider: local.service,
      conversation: local.conversationID,
      messagePrefix: localMessagePrefix(
        local.service as Parameters<typeof localMessagePrefix>[0],
        local.conversationID,
        local.accountId
      ),
    }
  }
  const provider = session.metadata?.provider?.trim().toLowerCase()
  return provider
    ? { provider, conversation: session.id, messagePrefix: "" }
    : null
}

/**
 * Which agent sent each of the owner's messages in the open chat. Optional
 * detail: while it loads, fails, or the backend predates it, messages simply
 * show without it.
 */
export function useConnectorSendOrigins(
  session: Accessor<Pick<Session, "id" | "metadata">>,
  messages: Accessor<readonly ConnectorMessage[]>
): (message: ConnectorMessage) => ConnectorSendOrigin | undefined {
  const client = useQueryClient()
  const target = createMemo(() => sendOriginTarget(session()))
  const newestOwnMessageID = createMemo(
    () =>
      messages().findLast((m) => m.isFromSelf && m.messageId)?.messageId ?? ""
  )
  const baseKey = () =>
    [
      "connector-send-origins",
      target()?.provider ?? "",
      target()?.conversation ?? "",
    ] as const

  const query = useDittoQuery({
    queryKey: baseKey,
    url: (uid) =>
      `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(target()?.conversation ?? "")}/send-origins?provider=${encodeURIComponent(target()?.provider ?? "")}`,
    schema: ConnectorSendOriginsSchema,
    enabled: () => !!target() && !!newestOwnMessageID(),
    staleTime: ORIGINS_STALE_MS,
    retry: false,
  })

  createEffect(
    () => ({
      chat: `${target()?.provider ?? ""}\u0000${target()?.conversation ?? ""}`,
      newest: newestOwnMessageID(),
      queryKey: baseKey(),
    }),
    (now, before) => {
      // Opening a chat already fetched; only a message sent since needs more.
      if (!before || before.chat !== now.chat) return
      if (!before.newest || !now.newest || before.newest === now.newest) return
      const timer = setTimeout(
        () => void client.invalidateQueries({ queryKey: now.queryKey }),
        ORIGINS_REFRESH_DELAY_MS
      )
      return () => clearTimeout(timer)
    }
  )

  return (message) => {
    if (!message.isFromSelf || !message.messageId) return undefined
    const origins = latestQueryData(query)?.origins
    if (!origins) return undefined
    const prefix = target()?.messagePrefix ?? ""
    const id = message.messageId.startsWith(prefix)
      ? message.messageId.slice(prefix.length)
      : message.messageId
    return Object.hasOwn(origins, id) ? origins[id] : undefined
  }
}
