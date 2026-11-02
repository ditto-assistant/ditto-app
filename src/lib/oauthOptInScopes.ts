/**
 * Scopes a connection gets only when the person ticks them on the consent
 * screen (backend userConfirmedScopes in pkg/oauth/scopes.go). Authorize drops
 * one that is not also listed in confirmed_scopes, so a client that asks for
 * every advertised scope never gets them by default.
 */
export const OPT_IN_SCOPES = ["partner:crm:read", "partner:crm:write"] as const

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
    (s) => requested.includes(s) || (available && asksForMemory)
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
  const kept = requested.filter((s) => !isOptIn(s))
  if (!kept.some((s) => s !== "offline_access") && ticked.length === 0)
    return null
  const next = [...kept, ...ticked].join(" ")
  return ticked.length > 0
    ? { scope: next, confirmed_scopes: [...ticked] }
    : { scope: next }
}
