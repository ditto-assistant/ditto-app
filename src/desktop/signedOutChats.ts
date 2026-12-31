import { createSignal } from "solid-js"
import type { DesktopLocalChatHistory } from "@/types/desktopCapabilities"

/**
 * Chats made in the desktop app while signed out (DesktopLocalShell). They
 * stay on this computer and join no account, so a signed-in person reads them
 * here instead of losing sight of them at sign-in.
 */
const [signedOutChatCount, setSignedOutChatCount] = createSignal(0)
const [signedOutChatsOpen, setSignedOutChatsOpen] = createSignal(false)
export { signedOutChatCount, signedOutChatsOpen, setSignedOutChatsOpen }

/** Desktop builds before this reader do not publish the call. */
export const canReadSignedOutChats = (): boolean =>
  typeof window.dittoDesktop?.capabilities?.localChatPast === "function"

/** Null when the chats could not be read. */
export async function readSignedOutChats(
  uid: string,
  sessionId?: string
): Promise<DesktopLocalChatHistory | null> {
  const result = await window.dittoDesktop?.capabilities
    ?.localChatPast?.(uid, sessionId)
    .catch(() => null)
  if (!result?.ok) return null
  setSignedOutChatCount(result.value.sessions.length)
  return result.value
}
