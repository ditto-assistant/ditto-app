/**
 * Ditto speaking first from account state (backend `pkg/services/sysnotify`,
 * DITTO-2784, behind `conversational_onboarding`): a skipped onboarding step,
 * a declined connection. Its input is a server event, not something the
 * person typed, so the feed draws its first line ("Skipped connecting an
 * inbox") as a small marker above Ditto's message instead of a user bubble.
 *
 * Only the server-owned `messageOrigin` selects it (history rows and the live
 * socket frame both carry it), so no message text can pass itself off as one.
 * A card part in Ditto's message always follows a text part, so an app that
 * does not know the card still shows the message.
 */
export const SYSTEM_NOTIFICATION_ORIGIN = "system_notification"

const MAX_MARKER_LENGTH = 160

/**
 * The marker for a system notification's input, "" when it carries none, or
 * null for any other message. Callers hide the user bubble for any non-null
 * value.
 */
export function systemNotificationMarker(
  prompt: string,
  messageOrigin?: string
): string | null {
  if (messageOrigin !== SYSTEM_NOTIFICATION_ORIGIN) return null
  const marker = (prompt.split("\n", 1)[0] ?? "").trim()
  if (marker.length <= MAX_MARKER_LENGTH) return marker
  // Cut by UTF-16 unit, then drop a high surrogate whose pair the cut split.
  const cut = marker
    .slice(0, MAX_MARKER_LENGTH - 1)
    .replace(/[\uD800-\uDBFF]$/, "")
  return `${cut}…`
}
