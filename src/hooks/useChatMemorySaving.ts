import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createSignal } from "solid-js"
import type { User } from "firebase/auth"
import { setConnectorThreadMemorySaving } from "@/api/connectors"
import type { Session } from "@/api/sessions"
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
 *
 * Every write is bound to the account and graph that started the toggle
 * (`captureThreadWriteScope`). Connector session ids carry no user, so the
 * same chat can be loaded under two accounts; a late success or rollback
 * from account A must never repaint account B's privacy indicator.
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
  const queryClient = useQueryClient()
  const { captureThreadWriteScope } = useThreads()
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
    if (!current || !isConnectedChatSession(current)) return
    if (busy) return
    const scope = captureThreadWriteScope()
    const principal = user()
    if (!scope || !principal || principal.uid !== scope.uid) return
    busy = true
    setInFlight(true)
    const sessionId = current.id
    const previous = current.memorySaving
    const sessionsKey = ["sessions", scope.kgID, scope.uid] as const
    let sent = false
    try {
      // Any session read in flight (recent, pinned, unread, search or the
      // selected row) could land the old value over the optimistic one.
      await queryClient.cancelQueries({ queryKey: sessionsKey })
      // The account or graph changed while reads were cancelled: abandon.
      // Nothing was written or sent, and the view now belongs to another
      // scope.
      if (!scope.inScope()) return
      const saved = await optimisticMutate(
        () => {
          scope.patch(sessionId, { memorySaving: enabled })
          return () => {
            scope.patch(sessionId, { memorySaving: previous })
          }
        },
        () => {
          sent = true
          return mutation.mutate({ sessionId, enabled, principal })
        }
      )
      // Out of scope now: the change is saved for the account that made it
      // (its cache is invalidated below), but this view must not show it.
      if (!scope.patch(sessionId, { memorySaving: saved.memorySaving })) return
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
      if (scope.inScope()) {
        notifyError(error, t, {
          operation: t(msg("Couldn’t change memory saving for this chat")),
          where: "Chat details › Save to Ditto memories",
        })
      }
    } finally {
      busy = false
      setInFlight(false)
      if (sent) {
        // Mark the initiating scope stale; an abandoned scope must not
        // refetch under a key a newer account generation may now own.
        void queryClient.invalidateQueries({
          queryKey: sessionsKey,
          refetchType: scope.inScope() ? "active" : "none",
        })
      }
    }
  }

  return {
    available: () => isConnectedChatSession(session()),
    enabled: () => session()?.memorySaving ?? true,
    setEnabled,
    isPending: () => inFlight() || mutation.isPending,
  }
}
