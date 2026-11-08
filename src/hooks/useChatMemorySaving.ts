import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createSignal } from "solid-js"
import type { User } from "firebase/auth"
import { setConnectorThreadMemorySaving } from "@/api/connectors"
import type { Session } from "@/api/sessions"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { optimisticMutate } from "@/lib/optimisticMutate"
import { toast } from "@/lib/toast"

/** A chat synced from a connector (Slack, Telegram, ...), not a Ditto thread. */
export const isConnectedChatSession = (
  session: Pick<Session, "type" | "metadata"> | null | undefined
): boolean =>
  session?.type === "external" && Boolean(session.metadata?.provider?.trim())

type MemorySavingVariables = {
  sessionId: string
  enabled: boolean
  principal: User
}

/**
 * Reads and toggles whether a connected chat saves to Ditto memories. The
 * switch paints immediately: every loaded copy of the row is patched before
 * the request, restored if it fails, and re-read once it settles. An absent
 * `memorySaving` (older backends) reads as on.
 */
export function useChatMemorySaving(
  session: Accessor<Session | null | undefined>
): {
  available: Accessor<boolean>
  enabled: Accessor<boolean>
  setEnabled: (enabled: boolean) => Promise<void>
  isPending: Accessor<boolean>
} {
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const queryClient = useQueryClient()
  const { applyThreadMemorySaving } = useThreads()
  const t = useT()

  const mutation = useMutation(() => ({
    scope: { id: "chat-memory-saving" },
    mutationFn: async ({
      sessionId,
      enabled,
      principal,
    }: MemorySavingVariables) => {
      const result = await setConnectorThreadMemorySaving(
        sessionId,
        enabled,
        principal
      )
      if (result.err) throw result.err
      return result.ok
    },
  }))

  // Held from the click until the server answers, including the await on
  // query cancellation: a second toggle in that window would capture the same
  // `previous` and could roll back over the first one's success. The guard is
  // a plain variable because a Solid 2 signal write is not visible to reads
  // until the next flush, so a second click in the same tick would pass it;
  // the signal only disables the switch.
  let busy = false
  const [inFlight, setInFlight] = createSignal(false)

  const setEnabled = async (enabled: boolean): Promise<void> => {
    const current = session()
    const principal = user()
    const kgID = activeKgID()
    if (!current || !isConnectedChatSession(current) || !principal) return
    if (kgID === undefined) return
    if (busy) return
    busy = true
    setInFlight(true)
    const sessionId = current.id
    const previous = current.memorySaving
    const scope = ["sessions", kgID, principal.uid] as const
    try {
      // Any session read in flight (recent, pinned, unread, search or the
      // selected row) could land the old value over the optimistic one.
      await queryClient.cancelQueries({ queryKey: scope })
      const saved = await optimisticMutate(
        () => {
          applyThreadMemorySaving(sessionId, enabled)
          return () => applyThreadMemorySaving(sessionId, previous)
        },
        () => mutation.mutate({ sessionId, enabled, principal })
      )
      applyThreadMemorySaving(sessionId, saved.memorySaving)
      if (!saved.memorySaving) {
        toast.success(
          t(
            msg(
              "This chat is no longer saving to Ditto memories. Nothing was deleted."
            )
          )
        )
      } else if (saved.catchUpQueued) {
        toast.success(
          t(
            msg(
              "Memory saving is back on. Ditto is catching up on messages from while it was off."
            )
          )
        )
      } else {
        toast.success(t(msg("Memory saving is back on.")))
      }
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn’t change memory saving for this chat")),
        where: "Chat details › Save to Ditto memories",
      })
    } finally {
      busy = false
      setInFlight(false)
      void queryClient.invalidateQueries({ queryKey: scope })
    }
  }

  return {
    available: () => isConnectedChatSession(session()),
    enabled: () => session()?.memorySaving ?? true,
    setEnabled,
    isPending: () => inFlight() || mutation.isPending,
  }
}
