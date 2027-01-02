// Apart from chat-sync.tsx because opening a local chat needs only this at
// startup; the sync loop and its controls load inside the desktop app.

export type AccountSyncProvider = "discord" | "googlemessages"

/** What the running sync loop (chat-sync.tsx) shares with a touch. */
export const chatSyncLoop: {
  /** The signed-in user being synced, or "" while no loop runs. */
  uid: string
  /** Runs the next pass now. */
  kick: (() => void) | undefined
} = { uid: "", kick: undefined }

export const openedLocalChats = new Set<string>()

/**
 * Prioritizes a local Discord or Google Messages conversation for immediate
 * on-demand cloud sync (for example when the user clicks an older chat on Desktop).
 */
export function touchLocalChatForSync(
  provider: AccountSyncProvider,
  conversationId: string,
  accountId?: string,
  options?: { refreshCatalog?: boolean; force?: boolean }
): void {
  if (conversationId) {
    openedLocalChats.add(`${provider}:${accountId ?? ""}:${conversationId}`)
    openedLocalChats.add(`${provider}::${conversationId}`)
  }
  const uid = chatSyncLoop.uid
  const api = window.dittoDesktop?.channels
  if (!uid || !conversationId || typeof api?.chatSyncTouch !== "function") {
    return
  }
  void api
    .chatSyncTouch(uid, provider, conversationId, accountId, {
      ...options,
      force: options?.force ?? true,
    })
    .then(() => {
      chatSyncLoop.kick?.()
    })
    .catch(() => {})
}
