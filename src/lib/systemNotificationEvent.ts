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

/**
 * A system notification's card part (backend `sysnotify.Card`): content type
 * `ditto_card`, its content the JSON `{kind, data?}`. A kind the app does not
 * know draws nothing; the text part before it carries the message.
 */
const MESSAGING_APPS_CARD = "messaging_apps"
const ENCRYPTION_SETUP_CARD = "encryption_setup"
const CONNECTOR_ID = /^[a-z0-9_]{1,40}$/
const MAX_MESSAGING_APPS = 5

/**
 * Whether a `ditto_card` content payload is the optional memory encryption
 * setup card (DITTO-2779).
 */
export function isEncryptionSetupCard(content: string): boolean {
  let card: unknown
  try {
    card = JSON.parse(content)
  } catch {
    return false
  }
  return (
    !!card &&
    typeof card === "object" &&
    (card as { kind?: unknown }).kind === ENCRYPTION_SETUP_CARD
  )
}

/**
 * The chat apps of a `messaging_apps` card (inbox-first setup, DITTO-2777),
 * in the order offered, or null for any other card or a malformed one. Only
 * connector ids pass; the account's own catalog decides which are shown.
 */
export function messagingAppsCardApps(content: string): string[] | null {
  let card: unknown
  try {
    card = JSON.parse(content)
  } catch {
    return null
  }
  if (
    !card ||
    typeof card !== "object" ||
    (card as { kind?: unknown }).kind !== MESSAGING_APPS_CARD
  )
    return null
  const apps = (card as { data?: { apps?: unknown } }).data?.apps
  if (!Array.isArray(apps)) return null
  const ids = [
    ...new Set(
      apps.filter(
        (app): app is string =>
          typeof app === "string" && CONNECTOR_ID.test(app)
      )
    ),
  ].slice(0, MAX_MESSAGING_APPS)
  return ids.length > 0 ? ids : null
}
