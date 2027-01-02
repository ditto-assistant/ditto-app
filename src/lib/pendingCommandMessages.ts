import { createSignal } from "solid-js"
import { type Memory, MemorySchema } from "@/api/memories"
import { onAccountStorageForgotten } from "@/lib/accountStorage"

// Command turns are driven by the websocket rather than the local SSE prompt
// lifecycle. Keep their confirmed outgoing rows outside ConversationProvider so
// an app-shell Suspense remount cannot erase them before the durable pair lands.
export type PendingCommandMessage = Memory & {
  isCodeTask?: boolean
  answeringStreamID?: string
  answeringTurnID?: string
  /** Ids (streamed, then saved) of the first turn known to come after this one. */
  followedBy?: string[]
}
export const PENDING_COMMAND_STORAGE_PREFIX = "ditto:confirmed-command:"
// The same bridge survives both shell remounts and reloads in this tab. Storage
// is best effort; blocked/full storage must never prevent a confirmed send.
class PendingCommandMessages extends Map<string, PendingCommandMessage[]> {
  override get(scope: string): PendingCommandMessage[] | undefined {
    const existing = super.get(scope)
    if (existing || !scope.split("\x00")[0]) return existing
    try {
      const stored = sessionStorage.getItem(
        PENDING_COMMAND_STORAGE_PREFIX + scope
      )
      if (!stored) return undefined
      const values: unknown = JSON.parse(stored)
      if (!Array.isArray(values)) return undefined
      const messages = values.flatMap((value) => {
        const parsed = MemorySchema.safeParse(value)
        if (!parsed.success) return []
        return [
          {
            ...parsed.data,
            isCodeTask: value.isCodeTask === true,
            answeringStreamID:
              typeof value.answeringStreamID === "string"
                ? value.answeringStreamID
                : undefined,
            answeringTurnID:
              typeof value.answeringTurnID === "string"
                ? value.answeringTurnID
                : undefined,
            followedBy: Array.isArray(value.followedBy)
              ? value.followedBy.filter(
                  (id: unknown): id is string => typeof id === "string"
                )
              : undefined,
          },
        ]
      })
      if (messages.length) super.set(scope, messages)
      return messages
    } catch {
      return undefined
    }
  }

  override set(scope: string, messages: PendingCommandMessage[]): this {
    super.set(scope, messages)
    if (scope.split("\x00")[0]) {
      try {
        sessionStorage.setItem(
          PENDING_COMMAND_STORAGE_PREFIX + scope,
          JSON.stringify(messages)
        )
      } catch {
        /* Retain the in-memory bridge if storage is unavailable. */
      }
    }
    return this
  }

  override delete(scope: string): boolean {
    try {
      sessionStorage.removeItem(PENDING_COMMAND_STORAGE_PREFIX + scope)
    } catch {
      /* Storage is best effort. */
    }
    return super.delete(scope)
  }
}
export const pendingCommandMessages = new PendingCommandMessages()
export const [pendingCommandRevision, setPendingCommandRevision] =
  createSignal(0)

export const pendingCommandScopeKey = (
  uid: string,
  graphID: string,
  sessionID: string
): string => `${uid}\x00${graphID}\x00${sessionID}`

// Its stored rows are gone; a later change to one in memory would store the
// rest again.
onAccountStorageForgotten((uid) => {
  for (const scope of [...pendingCommandMessages.keys()])
    if (scope.startsWith(`${uid}\x00`)) pendingCommandMessages.delete(scope)
  setPendingCommandRevision((revision) => revision + 1)
})
