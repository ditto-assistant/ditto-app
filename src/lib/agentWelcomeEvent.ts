/**
 * The greeting a new agent opens its main thread with (backend
 * `core.WelcomeNewChatAgent`, behind `agent_welcome`). Its prompt is an app
 * event, not something the person typed, so the feed draws its first line
 * ("Created Marathon training") as a small marker above the agent's greeting
 * instead of a user bubble.
 *
 * Same contract as `appConnectedEvent`: history rows carry the server-owned
 * `messageOrigin`; a turn still streaming in from the queue is recognised by
 * the prompt's fixed second paragraph, and ChatFeed applies that text
 * fallback only to the viewer's own turns.
 */
export const AGENT_WELCOME_ORIGIN = "agent_welcome"

const APP_EVENT_PREFIX =
  "(App event from Ditto, not a message the person typed: they just created you"

const MAX_MARKER_LENGTH = 160

/** The marker text for a new agent's greeting turn, or null for any other. */
export function agentWelcomeMarker(
  prompt: string,
  messageOrigin?: string
): string | null {
  const [first = "", ...rest] = prompt.split("\n")
  const marker = first.trim()
  if (!marker.startsWith("Created ") || marker.length > MAX_MARKER_LENGTH)
    return null
  if (messageOrigin === AGENT_WELCOME_ORIGIN) return marker
  const body = rest.join("\n").trimStart()
  return body.startsWith(APP_EVENT_PREFIX) ? marker : null
}
