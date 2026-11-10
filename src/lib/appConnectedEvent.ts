/**
 * The turn Ditto runs in Main right after an app is connected (backend
 * `core.ReplyToAppConnection`, behind `chat_onboarding`). Its prompt is an app
 * event, not something the person typed, so the feed draws its first line
 * ("Connected Gmail · me@example.com") as a small marker above Ditto's reply
 * instead of a user bubble.
 *
 * History rows carry the server-owned `messageOrigin`. A turn still streaming
 * in from the queue does not, so the prompt's fixed second paragraph — the
 * contract with `appConnectedPrompt` in the backend — identifies it too.
 * Callers apply that text fallback only to the viewer's own turns (ChatFeed
 * checks the author), so in a shared feed nobody can dress a message up as a
 * marker; at worst a person redraws one of their own messages.
 */
export const APP_CONNECTED_ORIGIN = "app_connected"

const APP_EVENT_PREFIX =
  "(App event from Ditto, not a message the person typed:"

const MAX_MARKER_LENGTH = 160

/** The marker text for an app-connected turn's prompt, or null for any other. */
export function appConnectedMarker(
  prompt: string,
  messageOrigin?: string
): string | null {
  const [first = "", ...rest] = prompt.split("\n")
  const marker = first.trim()
  if (!marker.startsWith("Connected ") || marker.length > MAX_MARKER_LENGTH)
    return null
  if (messageOrigin === APP_CONNECTED_ORIGIN) return marker
  const body = rest.join("\n").trimStart()
  return body.startsWith(APP_EVENT_PREFIX) ? marker : null
}
