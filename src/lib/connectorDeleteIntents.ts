/** Unresolved delete gestures contain IDs only and never expire or evict one another. */
const PREFIX = "ditto:connector-delete-intent:v1:"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export interface ConnectorDeleteScope {
  uid: string
  sessionID: string
  messageID: string
  forEveryone: boolean
}
export interface ConnectorDeleteIntent {
  key: string
  actionId: string
}
const intentKey = (scope: ConnectorDeleteScope) =>
  PREFIX +
  JSON.stringify([
    scope.uid,
    scope.sessionID,
    scope.messageID,
    scope.forEveryone,
  ])
const parseIntent = (raw: string): { actionId: string } => {
  const value: unknown = JSON.parse(raw)
  if (
    !value ||
    typeof value !== "object" ||
    !("actionId" in value) ||
    typeof value.actionId !== "string" ||
    !UUID.test(value.actionId)
  )
    throw new Error("Unresolved delete identity could not be read")
  return { actionId: value.actionId }
}

/** Persist before dispatch; an unreadable or unwritable identity must not rotate. */
export function beginConnectorDeleteIntent(
  scope: ConnectorDeleteScope
): ConnectorDeleteIntent {
  const key = intentKey(scope)
  const stored = localStorage.getItem(key)
  if (stored !== null) return { key, ...parseIntent(stored) }
  const value = { actionId: crypto.randomUUID() }
  localStorage.setItem(key, JSON.stringify(value))
  const saved = localStorage.getItem(key)
  if (saved === null || parseIntent(saved).actionId !== value.actionId)
    throw new Error("Delete identity could not be saved")
  return { key, ...value }
}

/** Only an authoritative outcome can retire this exact admitted gesture. */
export function retireConnectorDeleteIntent(
  intent: ConnectorDeleteIntent
): boolean {
  try {
    const stored = localStorage.getItem(intent.key)
    if (stored === null || parseIntent(stored).actionId !== intent.actionId)
      return false
    localStorage.removeItem(intent.key)
    return localStorage.getItem(intent.key) === null
  } catch {
    // A retained identity is safer than rotating it after a storage failure.
    return false
  }
}
