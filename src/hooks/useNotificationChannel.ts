import { useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createSignal } from "solid-js"
import { setConnectorThreadNotificationChannel } from "@/api/connectors"
import type { Session } from "@/api/sessions"
import { useAuth } from "@/hooks/useAuth"
import { isConnectedChatSession } from "@/hooks/useChatMemorySaving"
import { useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { optimisticMutate } from "@/lib/optimisticMutate"

/**
 * Reads and toggles whether a connected chat is a notification channel (bots
 * and alerts, not people). Every write is bound to the account and graph that
 * started it, like `useChatMemorySaving`.
 */
export function useNotificationChannel(
  session: Accessor<Session | null | undefined>
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { captureThreadWriteScope } = useThreads()
  const t = useT()
  // Plain, so a second click in the same tick sees it.
  let busy = false
  const [isPending, setIsPending] = createSignal(false)

  const setEnabled = async (enabled: boolean): Promise<void> => {
    const current = session()
    if (busy || !current || !isConnectedChatSession(current)) return
    const scope = captureThreadWriteScope()
    const principal = user()
    if (!scope || !principal || principal.uid !== scope.uid) return
    busy = true
    setIsPending(true)
    const sessionId = current.id
    const previous = current.notificationChannel
    const queryKey = ["sessions", scope.kgID, scope.uid] as const
    try {
      // A read in flight could land the old value over the new one.
      await queryClient.cancelQueries({ queryKey })
      if (!scope.inScope()) return
      await optimisticMutate(
        () => {
          scope.patch(sessionId, { notificationChannel: enabled })
          return () => {
            scope.patch(sessionId, { notificationChannel: previous })
          }
        },
        async () => {
          const result = await setConnectorThreadNotificationChannel(
            sessionId,
            enabled,
            principal
          )
          if (result.err) throw result.err
        }
      )
    } catch (error) {
      if (scope.inScope()) {
        notifyError(error, t, {
          operation: t(msg("Could not change this notification channel")),
          where: "Chat details › Notification channel",
        })
      }
    } finally {
      busy = false
      setIsPending(false)
      void queryClient.invalidateQueries({
        queryKey,
        refetchType: scope.inScope() ? "active" : "none",
      })
    }
  }

  return {
    enabled: () => session()?.notificationChannel ?? false,
    setEnabled,
    isPending,
  }
}
