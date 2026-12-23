import { createEffect } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { endAllTemporaryChatSessions } from "@/lib/temporaryChatUploads"
import {
  hydrateTemporaryChats,
  temporaryChatsScope,
} from "@/lib/temporaryChats"

/**
 * Keeps the temporary-chat store loaded for the signed-in user.
 *
 * Idempotent: the store ignores a hydrate for the scope it already holds, so
 * every consumer (the rail, the surface) can call this without coordinating.
 * Signing out hydrates "" and drops the loaded set, so one account's chats
 * never linger on screen for the next. Loading a user's chats also ends any
 * temporary session an earlier page left behind (see temporaryChatUploads).
 */
export function useTemporaryChatsStore(): void {
  const { user } = useAuth()
  createEffect(
    () => user()?.uid ?? "",
    (uid) => {
      const freshLoad = uid !== "" && temporaryChatsScope() !== uid
      hydrateTemporaryChats(uid)
      // Uploads a chat still holds at load belong to a page that has since
      // closed or reloaded, so that session is over (DITTO-2661). This also
      // retries deletes an earlier page could not finish.
      if (freshLoad) void endAllTemporaryChatSessions()
    }
  )
}
