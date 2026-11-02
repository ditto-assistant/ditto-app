import { createEffect } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { hydrateTemporaryChats } from "@/lib/temporaryChats"

/**
 * Keeps the temporary-chat store loaded for the signed-in user.
 *
 * Idempotent: the store ignores a hydrate for the scope it already holds, so
 * every consumer (the rail, the surface) can call this without coordinating.
 * Signing out hydrates "" and drops the loaded set, so one account's chats
 * never linger on screen for the next.
 */
export function useTemporaryChatsStore(): void {
  const { user } = useAuth()
  createEffect(
    () => user()?.uid ?? "",
    (uid) => {
      hydrateTemporaryChats(uid)
    }
  )
}
