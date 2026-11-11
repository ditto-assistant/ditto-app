import { msg } from "solid-translate"
import type { TranslateFn } from "@/i18n"
import { CAPABILITY_OAUTH_CONNECTIONS_UNTIL_REVOKED } from "@/api/features"
import type { OAuthAuthorizeRequest } from "@/api/oauth"
import {
  type ConnectionDuration,
  connectionDurationSeconds,
} from "./connectionDuration"
import {
  type AgentConnectionValue,
  agentConnectionValueValid,
  agentTargetFor,
  MAIN_AGENT_ID,
  NEW_AGENT_ID,
} from "./agentConnectionValue"
import { OPT_IN_SCOPES, optInConsentFields } from "./oauthOptInScopes"
import { isPartnerGuideScope } from "./partnerOAuth"
import {
  DEFAULT_DAILY_SPEND_TOKENS,
  requestsSpending,
  spendingConsentFields,
} from "./oauthSpendingConsent"

/** Connection management opens a web page, never a script or native app. */
export function connectionManagementURL(value?: string): string | undefined {
  if (!value || !/^https?:\/\//i.test(value)) return undefined
  try {
    const url = new URL(value)
    if (url.username || url.password) return undefined
    return url.href
  } catch {
    return undefined
  }
}

/**
 * A connection approved on the consent screen lasts until it is revoked, in
 * Ditto Settings or by the client (DITTO-2489). There is no picker: the
 * authorization has no end date, while each access token still lasts an hour
 * and is checked against the connection on every request.
 */
export const CONSENT_DURATION: ConnectionDuration = "never"

/**
 * Whether a connection approved now really lasts until it is disconnected.
 * The consent asks for that every time, but the backend stores 30 days until
 * its rollout is on, and an older backend knows nothing of it; only an
 * explicit `true` lets the screen promise "until you disconnect it".
 */
export function connectionLastsUntilRevoked(
  features: Record<string, boolean> | null | undefined
): boolean {
  return features?.[CAPABILITY_OAUTH_CONNECTIONS_UNTIL_REVOKED] === true
}

/**
 * A member of an organization that trusts the app skips consent, but only for
 * a plain sign-in: anything that writes into an agent or spends credits still
 * needs the person's choices, so it always shows the screen.
 */
export function skipsConsent(
  context:
    | {
        isApp?: boolean
        allowed: boolean
        trusted: boolean
        member: boolean
        external: boolean
      }
    | null
    | undefined,
  scope: string
): boolean {
  return (
    !!context &&
    context.isApp === true &&
    context.allowed &&
    context.trusted &&
    context.member &&
    !context.external &&
    !consentScopes(scope).includes("partner:guide") &&
    !consentScopes(scope).some((value) => value.startsWith("connection:")) &&
    !consentScopes(scope).some((value) => value.startsWith("partner:crm:")) &&
    !usesAgentConnection(scope) &&
    !requestsSpending(scope)
  )
}

/** A loopback redirect (a native app's local listener) names a port on this machine, not the app. */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "")
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "[::1]" ||
    /^127\./.test(host)
  )
}

/**
 * For a client identified by a metadata URL, whoever hosts that document sets
 * the client and its redirect, so the consent screen names both hosts.
 */
export function urlClientHosts(
  id: string,
  redirectUri?: string
): { client: string; redirect: string } | null {
  if (!/^https?:\/\//i.test(id)) return null
  // Only a web URL has a host worth naming: cursor://cb is a native handoff,
  // and a loopback listener is this machine.
  const host = (value?: string) => {
    try {
      const url = new URL(value ?? "")
      return (url.protocol === "https:" || url.protocol === "http:") &&
        !isLoopbackHost(url.hostname)
        ? url.host
        : ""
    } catch {
      return ""
    }
  }
  const client = host(id)
  return client ? { client, redirect: host(redirectUri) } : null
}

/** Returns a friendly display name for known client metadata URLs (e.g. Claude). */
export function oauthClientDisplayName(
  id: string,
  redirectUri?: string
): string {
  // ChatGPT's URL client IDs identify the app, not a person. Match the
  // canonical metadata route without mistaking lookalike origins for ChatGPT.
  try {
    const client = new URL(id)
    if (
      client.origin === "https://chatgpt.com" &&
      !client.username &&
      !client.password &&
      !client.search &&
      !client.hash &&
      /^\/oauth\/codex\/[A-Za-z0-9_-]+\/client\.json$/.test(client.pathname)
    ) {
      return "ChatGPT (Codex)"
    }
  } catch {
    // Opaque registered client IDs retain the existing fallback.
  }
  // Claude's client metadata URL, matched exactly: a substring match let any
  // https client_id that mentioned claude.ai appear as "Claude" (DITTO-896).
  try {
    const client = new URL(id)
    if (
      client.origin === "https://claude.ai" &&
      !client.username &&
      !client.password &&
      !client.search &&
      !client.hash &&
      client.pathname === "/oauth/mcp-oauth-client-metadata"
    ) {
      return "Claude"
    }
  } catch {
    // Not a URL client ID.
  }
  // A generated client_id ("ditto-<hex>") means nothing to the person
  // consenting; the site they will be sent back to does. Only reached when
  // the client has no registered client_name.
  try {
    const url = new URL(redirectUri ?? "")
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !isLoopbackHost(url.hostname)
    ) {
      return url.hostname.toLowerCase().replace(/\.$/, "")
    }
  } catch {
    // Not a URL: fall through to the id.
  }
  return id
}

/**
 * Plain-language label for every scope the backend can grant (its
 * grantableScopes, mirrored in consent-scopes.json and checked by the consent
 * tests). The app's own rationale (from its consent profile) is shown under it
 * when present.
 */
const CONSENT_SCOPE_LABELS: Record<string, string> = {
  "partner:crm:read": msg(
    "Read the partner leads, pipeline and commission you have access to"
  ),
  "partner:crm:write": msg(
    "Create and update partner deals using your program permissions"
  ),
  "partner:guide": msg(
    "Use your Ditto account to access partner guides and workflows"
  ),
  openid: msg("Confirm who you are (your Ditto account id)"),
  email: msg("See your email address"),
  profile: msg("See your name and profile picture"),
  "credits:spend": msg(
    "Spend your Ditto credits (up to a daily limit you set)"
  ),
  "memory:read": msg("Read your memories"),
  "mcp:read": msg("Read your memories"),
  "memory:write": msg("Save and edit memories"),
  "mcp:write": msg("Save and edit memories"),
  "memory:delete": msg("Delete memories"),
  "memory:publish": msg("Publish memories"),
  offline_access: msg("Stay connected while you're away"),
  operator: msg("Act as you in Ditto's admin tools, with your own permissions"),
  // The did_orgs claim: each active organization's name, id and your role.
  org: msg("See which Ditto organizations you're in and your role in each"),
}

/**
 * The label for a requested scope, or null when the screen has none. Callers
 * must never show the bare id in its place (see `consentScopeLine`).
 */
export function consentScopeLabel(scope: string): string | null {
  if (/^connection:[a-z0-9][a-z0-9_-]{0,79}:read$/.test(scope))
    return msg(
      "Check a required app connection and its public account identity"
    )
  return Object.hasOwn(CONSENT_SCOPE_LABELS, scope)
    ? CONSENT_SCOPE_LABELS[scope]
    : null
}

/**
 * The consent line for one scope. A scope without a label is shown as
 * unrecognized access, never as a bare id that reads like a permission, and
 * is logged so the gap is noticed.
 */
export function consentScopeLine(scope: string, t: TranslateFn): string {
  const label = consentScopeLabel(scope)
  if (label) return t(label)
  console.warn("[oauth consent] no label for requested scope", scope)
  return t(msg("Other access this app asked for ({{scope}})"), { scope })
}

/**
 * Scopes a client that is not a registered app (an MCP connector's dynamic
 * registration or a client-metadata URL) is never granted. Authorize drops
 * the app-only ones (backend appOnlyScopes in pkg/oauth/scopes.go: sign-in
 * identity, organization membership, acting as the member) and refuses
 * credits:spend unless the client is an enabled registered app.
 */
const NOT_FOR_BARE_CLIENTS = [
  "openid",
  "email",
  "profile",
  "org",
  "operator",
  "credits:spend",
]

/**
 * The scopes to list on the consent screen: what the client will actually be
 * granted, one line per distinct permission (the legacy mcp:* scopes read the
 * same as memory:*). A bare client (`bareClient`) asks for everything
 * discovery advertises, but authorize grants it only memory access, so listing
 * the rest would promise access it never gets. A bare client asking for
 * nothing else is refused by the backend; its other scopes stay visible.
 * Connection metadata is never grantable to a bare client.
 * Opt-in scopes are never listed here: they are checkboxes the person ticks.
 */
export function grantedConsentScopes(
  scope: string | undefined,
  bareClient: boolean
): string[] {
  const requested = consentScopes(scope)
  const kept = bareClient
    ? requested.filter(
        (s) => !NOT_FOR_BARE_CLIENTS.includes(s) && !s.startsWith("connection:")
      )
    : requested
  const granted = (
    kept.some((s) => s !== "offline_access") ? kept : requested
  ).filter(
    (s) =>
      !(OPT_IN_SCOPES as readonly string[]).includes(s) &&
      !(bareClient && s.startsWith("connection:"))
  )
  const labels = new Set<string>()
  return granted.filter((s) => {
    if (s.startsWith("connection:")) return true
    const label = consentScopeLabel(s)
    if (label === null) return true
    if (labels.has(label)) return false
    labels.add(label)
    return true
  })
}

/**
 * The organization a non-public app's `org` scope is narrowed to: such an app
 * receives only its owning organization in `did_orgs`, so the consent line
 * must not promise it every membership. Null when the scope is unnarrowed;
 * an empty string when it is narrowed but the owner has no name (the caller
 * supplies translated wording).
 */
export function orgScopeNarrowedTo(
  context: { isApp?: boolean; visibility?: string; ownerName?: string } | null
): string | null {
  if (!context?.isApp || context.visibility === "public") return null
  return context.ownerName ?? ""
}

/** Requested scopes in a stable, user-meaningful order. */
export function consentScopes(scope?: string): string[] {
  const order = [
    "partner:guide",
    "partner:crm:read",
    "partner:crm:write",
    "openid",
    "email",
    "profile",
    "org",
    "operator",
    "credits:spend",
    "memory:read",
    "mcp:read",
    "memory:write",
    "mcp:write",
    "memory:delete",
    "memory:publish",
    "offline_access",
  ]
  const requested = new Set((scope ?? "").split(/\s+/).filter(Boolean))
  const known = order.filter((s) => requested.has(s))
  const unknown = [...requested].filter((s) => !order.includes(s))
  return [...known, ...unknown]
}

/**
 * True when the connection targets one of the signed-in account's own agents
 * rather than the "main agent" / "new agent" choices every account has, so the
 * selection cannot survive an account switch.
 */
export function isAccountAgentID(agentId: string): boolean {
  return agentId !== MAIN_AGENT_ID && agentId !== NEW_AGENT_ID
}

/**
 * Identity and spending grants do not write into an agent. `offline_access`
 * only asks for a refresh token, so it rides along with either kind without
 * deciding which one a request is. Empty scopes (or offline_access alone)
 * retain legacy MCP behavior.
 */
export function usesAgentConnection(scope?: string): boolean {
  const scopes = (scope?.trim().split(/\s+/).filter(Boolean) ?? []).filter(
    (value) => value !== "offline_access"
  )
  return (
    scopes.length === 0 ||
    scopes.some(
      (value) =>
        !value.startsWith("connection:") &&
        ![
          "openid",
          "profile",
          "email",
          "org",
          "operator",
          "credits:spend",
          "partner:guide",
          "partner:crm:read",
          "partner:crm:write",
        ].includes(value)
    )
  )
}

/** Mirrors backend mcplink.MaxLinkedAccounts. */
export const MAX_LINKED_ACCOUNTS = 9

/**
 * Whether this consent may also connect the person's other signed-in
 * accounts: an MCP connection (not an app's sign-in or partner guidance)
 * allowed to write. The backend refuses the same cases (oauth
 * canLinkAccounts) against the scope submitted; only an empty one becomes
 * the default connector scope, which includes mcp:write.
 */
export function consentCanLinkAccounts(
  scope: string,
  bareClient: boolean
): boolean {
  if (!bareClient) return false
  if (isPartnerGuideScope(scope) || !usesAgentConnection(scope)) return false
  const scopes = scope.trim().split(/\s+/).filter(Boolean)
  return scopes.length === 0 || scopes.includes("mcp:write")
}

/** Match backend oauth.ScopeSatisfied without changing the requested scopes. */
export function hasMemoryReadWriteScopes(scope: string): boolean {
  const scopes = consentScopes(scope)
  // Legacy mcp:write includes both memory:read and memory:write.
  return (
    scopes.includes("mcp:write") ||
    ((scopes.includes("memory:read") || scopes.includes("mcp:read")) &&
      scopes.includes("memory:write"))
  )
}

/**
 * The consent request body for a connection form value. The grant is a
 * stateful connection: named, bound to an agent (existing or new), and either
 * lasting until revoked (`never`) or expiring after the chosen duration.
 */
export function buildConsentRequest(
  params: {
    client_id: string
    redirect_uri: string
    code_challenge: string
    code_challenge_method: string
    response_type: string
    scope?: string
    resource?: string
    state: string
    nonce?: string
  },
  connection: AgentConnectionValue,
  spendingEnabled = false,
  dailySpendTokens = DEFAULT_DAILY_SPEND_TOKENS,
  selectedAgentIds?: readonly string[],
  automaticRouting = false,
  confirmedOptIns: readonly string[] = []
): OAuthAuthorizeRequest | null {
  const neverExpires = connection.duration === "never"
  const seconds = neverExpires
    ? null
    : connectionDurationSeconds(connection.duration)
  const withAgent = usesAgentConnection(params.scope) && !automaticRouting
  if (
    (!neverExpires && seconds === null) ||
    (withAgent && !agentConnectionValueValid(connection))
  )
    return null
  const spending = spendingConsentFields(
    params.scope,
    spendingEnabled,
    dailySpendTokens
  )
  if (!spending) return null
  const optIns = optInConsentFields(spending.scope, confirmedOptIns)
  if (!optIns) return null
  const target = withAgent ? agentTargetFor(connection) : undefined
  const selected = selectedAgentIds?.map((id) => id.trim())
  if (
    withAgent &&
    selected &&
    (!target?.agentId ||
      selected.length === 0 ||
      selected.length > 200 ||
      selected.some((id) => !id) ||
      !selected.includes(target.agentId))
  )
    return null
  return {
    ...params,
    ...spending,
    ...optIns,
    ...(neverExpires || seconds === null
      ? { authorization_never_expires: true }
      : { authorization_duration_seconds: seconds }),
    connection_name: connection.name.trim() || undefined,
    ...(target
      ? {
          agent_id: target.agentId,
          ...(selected ? { agent_ids: [...new Set(selected)] } : {}),
          new_agent_name: target.newAgentName,
          session_cooldown_seconds: connection.cooldownSeconds,
        }
      : {}),
  }
}
