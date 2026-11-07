import { createSignal, onSettled, untrack } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { toast } from "@/lib/toast"
import type { ConnectorMessage } from "@/api/connectors"
import type {
  useConnectorMessages,
  UseConnectorMessagesResult,
} from "@/hooks/useConnectorMessages"
import { bridge, channels, localSelection } from "./local-chat-state"
import {
  localConnectorMessage,
  localError,
  localSessionID,
  sendLocalMessage,
} from "./local-chat-model"
/** The web transcript/composer owns rendering and drafts; this hook replaces only transport. */
export function useLocalConnectorMessages(
  sessionID: () => string | null,
  opts?: Parameters<typeof useConnectorMessages>[1]
): UseConnectorMessagesResult {
  const selection = untrack(localSelection)
  if (!selection?.conversation)
    throw new Error("No local conversation selected")
  const destination = {
    ...selection,
    conversation: { ...selection.conversation },
  }
  const id = localSessionID(destination.service, destination.conversation.id)
  const { user } = useAuth()
  const [messages, setMessages] = createSignal<ConnectorMessage[]>([])
  const [pending, setPending] = createSignal(true)
  const [failed, setFailed] = createSignal(false)
  const [sending, setSending] = createSignal(false)
  let disposed = false
  let inFlight: Promise<void> | null = null
  const refresh = async () => {
    if (inFlight) return inFlight
    const request = (async () => {
      try {
        const rows = await bridge().channelMessages(
          destination.service,
          destination.conversation.id,
          200
        )
        if (!disposed) {
          setMessages(
            rows.map((row) =>
              localConnectorMessage(
                destination.service,
                destination.conversation.id,
                row
              )
            )
          )
          setFailed(false)
        }
      } catch {
        if (!disposed) setFailed(true)
      } finally {
        if (!disposed) setPending(false)
      }
    })()
    inFlight = request
    try {
      await request
    } finally {
      inFlight = null
    }
  }
  let eventTimer: ReturnType<typeof setTimeout> | undefined
  // Listeners start once the owner settles so a scope disposed first leaks none.
  onSettled(() => {
    const unsubscribe = bridge().onChannelEvent((event) => {
      if (
        event.service !== destination.service ||
        !event.event.startsWith("message.") ||
        event.data?.channelId !== destination.conversation.id
      )
        return
      clearTimeout(eventTimer)
      eventTimer = setTimeout(() => void refresh(), 300)
    })
    void refresh()
    const recovery = setInterval(() => {
      if (!document.hidden) void refresh()
    }, 15000)
    return () => {
      disposed = true
      unsubscribe()
      clearInterval(recovery)
      clearTimeout(eventTimer)
    }
  })
  return {
    messages,
    refresh: async () => {
      if (!disposed) setPending(true)
      await refresh()
    },
    hasMore: () => false,
    fetchOlder: refresh,
    isFetchingOlder: () => false,
    isPending: pending,
    isError: failed,
    decision: () => "native",
    isSending: sending,
    isMutating: () => false,
    reactionOptions: () => ({ reactions: [], customAllowed: false }),
    react: () => {},
    edit: async () => undefined,
    remove: () => {},
    send: (text, options) => {
      const principal = user()
      if (!principal || sending() || sessionID() !== id) return
      setSending(true)
      const sent = {
        principal,
        text: text.trim(),
        sessionID: id,
        actionId: options?.retryActionId || crypto.randomUUID(),
        key: ["connector-messages", principal.uid, id] as const,
        files: [...(options?.files ?? [])],
        replyToMessageId: options?.replyToMessageId ?? "",
        mentions: [...(options?.mentions ?? [])],
      }
      void sendLocalMessage(bridge(), destination, text, {
        ...options,
        retryActionId: sent.actionId,
        localAccountId: channels()[destination.service]?.status?.user?.id,
      })
        .then(
          async () => {
            if (!disposed) opts?.onSendSuccess?.(sent)
            await refresh()
          },
          (error) => {
            if (!disposed) {
              opts?.onSendError?.(
                sent.text,
                id,
                sent.actionId,
                sent.files,
                error,
                options ?? {}
              )
              toast.error(localError(error))
            }
          }
        )
        .finally(() => {
          if (!disposed) setSending(false)
        })
    },
  }
}
