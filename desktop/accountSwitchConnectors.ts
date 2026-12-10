/**
 * What an account switch or a sign-out does to local chat connector sessions.
 *
 * Legacy (flag off): Google Messages is logged out, its vault cleared and its
 * sidecar stopped, because its session was treated as the active account's.
 * Discord and Telegram were never touched here; they kept running for
 * whichever account was active next.
 *
 * Machine mode (`desktop_machine_chat_connectors` on): connector sessions
 * belong to the computer, so nothing is signed out. Which Ditto accounts may
 * use them is decided by grants (see machineConnectorGrants.ts).
 */
export interface ChatConnectorTeardownDeps {
  machineMode: boolean
  /** Read again after each await: the app can start quitting meanwhile. */
  isQuitting(): boolean
  runtime?: {
    call(method: string, service: unknown, ...args: unknown[]): Promise<unknown>
    stopGoogleMessagesSidecar?: () => Promise<void>
  }
  clearGoogleMessagesVault(): void
  log(message: string, error?: unknown): void
}

export type ChatConnectorTeardownResult = "kept" | "signed-out"

export async function teardownChatConnectorsForAccountChange(
  deps: ChatConnectorTeardownDeps,
  reason: "switch" | "sign-out"
): Promise<ChatConnectorTeardownResult> {
  if (deps.machineMode) return "kept"
  const label = reason === "switch" ? "on account switch" : "on sign-out"
  if (deps.isQuitting() || !deps.runtime) {
    // Clear the persisted session without lazily starting the channel
    // runtime during an account change.
    deps.clearGoogleMessagesVault()
    return "signed-out"
  }
  const runtime = deps.runtime
  try {
    await runtime.call("logout", "googlemessages")
  } catch (error) {
    deps.log(`Failed to log out of Google Messages ${label}`, error)
    deps.clearGoogleMessagesVault()
  }
  if (!deps.isQuitting()) {
    try {
      await runtime.stopGoogleMessagesSidecar?.()
    } catch (error) {
      deps.log(`Failed to stop Google Messages sidecar ${label}`, error)
    }
  }
  return "signed-out"
}
