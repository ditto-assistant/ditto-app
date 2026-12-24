/**
 * Scopes a connection gets only when the person ticks them on the consent
 * screen (backend userConfirmedScopes in pkg/oauth/scopes.go). Authorize drops
 * one that is not also listed in confirmed_scopes, so a client that asks for
 * every advertised scope never gets them by default.
 *
 * chats:read is confirmed by picking chat apps rather than by its own box
 * (see oauthChatApps.ts), so `offeredOptInScopes` never lists it.
 */
export const OPT_IN_SCOPES = [
  "partner:crm:read",
  "partner:crm:write",
  "chats:read",
] as const

/**
 * What authorize grants a connector that requested no scope (backend
 * DefaultConnectorScope in pkg/oauth).
 */
const DEFAULT_CONNECTOR_SCOPE = [
  "mcp:read",
  "mcp:write",
  "offline_access",
] as const

/** The opt-in scope confirmed by picking chat apps. */
const CHATS_READ = "chats:read"

const isOptIn = (scope: string) =>
  (OPT_IN_SCOPES as readonly string[]).includes(scope)

const split = (scope?: string) => (scope ?? "").split(/\s+/).filter(Boolean)

/**
 * The opt-in boxes to show: every opt-in scope the client asked for, plus
 * all of them when the person may use them (`available`) and the client asked
 * for memory access, so a connector that requested only the default can still
 * be given more.
 */
export function offeredOptInScopes(
  scope: string | undefined,
  available: boolean
): string[] {
  const requested = split(scope)
  // No scope at all is a legacy connector, which gets the default memory scope.
  const asksForMemory =
    requested.length === 0 ||
    requested.some((s) => s.startsWith("mcp:") || s.startsWith("memory:"))
  return OPT_IN_SCOPES.filter(
    (s) =>
      s !== CHATS_READ &&
      (requested.includes(s) || (available && asksForMemory))
  )
}

/**
 * The scope and confirmed_scopes to send: requested opt-in scopes the person
 * left unticked are removed, ticked ones are added and confirmed. Null when
 * nothing would be left but staying signed in, which authorize refuses.
 */
export function optInConsentFields(
  scope: string | undefined,
  confirmed: readonly string[]
): { scope?: string; confirmed_scopes?: string[] } | null {
  const ticked = OPT_IN_SCOPES.filter((s) => confirmed.includes(s))
  const requested = split(scope)
  if (ticked.length === 0 && !requested.some(isOptIn)) return { scope }
  // A connector that asked for no scope gets the backend's default connector
  // scope. Sending only the ticked opt-ins would replace that default, so the
  // grant would lose memory access and its refresh token: keep it explicitly.
  const kept =
    requested.length === 0
      ? [...DEFAULT_CONNECTOR_SCOPE]
      : requested.filter((s) => !isOptIn(s))
  if (!kept.some((s) => s !== "offline_access") && ticked.length === 0)
    return null
  const next = [...kept, ...ticked].join(" ")
  return ticked.length > 0
    ? { scope: next, confirmed_scopes: [...ticked] }
    : { scope: next }
}

/**
 * Whether the consent screen shows the "Chat apps" group: the account may be
 * offered connected chats (`chatsEnabled`, from the consent context) and the
 * client asked for chats:read or for memory access. MCP connectors usually
 * ask for the memory scope the 401 challenge suggests, so, as with partner
 * CRM, they are offered chats without having asked. A client asking for
 * neither sees no chat section.
 */
export function offersChatApps(
  scope: string | undefined,
  chatsEnabled: boolean
): boolean {
  if (!chatsEnabled) return false
  const requested = split(scope)
  return (
    requested.includes(CHATS_READ) ||
    requested.length === 0 ||
    requested.some((s) => s.startsWith("mcp:") || s.startsWith("memory:"))
  )
}
