import { useNavigate, useSearchParams } from "@solidjs/router"
import { useQuery } from "@tanstack/solid-query"
import { CheckCircle, ShieldCheck, ShieldX, TriangleAlert } from "lucide-solid"
import {
  offeredOptInScopes,
  OPT_IN_SCOPES,
  optInConsentFields,
} from "@/lib/oauthOptInScopes"
import { isPartnerGuideScope } from "@/lib/partnerOAuth"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  untrack,
} from "solid-js"
import {
  ChatAgentsResponseSchema,
  type ConnectionDuration,
  connectionDurationSeconds,
} from "@/api/chatAgents"
import {
  approveAccountLink,
  consentAPIURL,
  createOAuthAuthorize,
  denyOAuthAuthorize,
  getConsentContext,
  getConsentProfile,
  isNavigableOAuthRedirect,
  type OAuthAuthorizeRequest,
} from "@/api/oauth"
import { FeaturesResponseSchema } from "@/api/features"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import {
  AccountAvatar,
  accountDetail,
  accountLabel,
} from "@/components/AccountIdentity"
import {
  AgentConnectionForm,
  type AgentConnectionValue,
  agentConnectionValueValid,
  agentTargetFor,
  defaultAgentConnectionValue,
  MAIN_AGENT_ID,
  NEW_AGENT_ID,
} from "@/components/agents/AgentConnectionForm"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, type TranslateFn, useT, Var } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { trustedLinkAPIBaseURL } from "@/lib/apiBase"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import {
  type DittoAccountSession,
  restoreAccountSessionUser,
} from "@/lib/firebase"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  DEFAULT_DAILY_SPEND_TOKENS,
  requestsSpending,
  spendingConsentFields,
  TOKENS_PER_USD,
} from "@/lib/oauthSpendingConsent"
import { getErrorMessage } from "@/types/errors"

type ConsentState =
  | "idle"
  | "authorizing"
  | "denying"
  | "success"
  | "denied"
  | "error"
  // Consent went through but some ticked accounts could not be added; the
  // redirect waits for the person to read which.
  | "linkIncomplete"

/**
 * The backend takes up to 30 days, or until revoked. `never` keeps a
 * connection that is in use from ever asking to reconnect; one left unused for
 * 90 days still lapses.
 */
export const CONSENT_DURATIONS: readonly ConnectionDuration[] = [
  "1h",
  "8h",
  "1d",
  "1w",
  "1mo",
  "never",
]

/**
 * A redirect_uri whose scheme is not http(s) (e.g. cursor://, vscode://) hands off
 * to a native app without unloading this tab, so the page stays put. We must render
 * an explicit success screen for those; http(s) targets navigate away on their own.
 */
function isAppRedirect(redirectUri: string): boolean {
  return !/^https?:\/\//i.test(redirectUri.trim())
}

/** What happens next once the page has handed the user back to the client. */
function ReturnHint(props: { redirectUri: string }) {
  return (
    <Show
      when={isAppRedirect(props.redirectUri)}
      fallback={<T>Redirecting you back…</T>}
    >
      <T>You can close this window and return to the application.</T>
    </Show>
  )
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
 * nothing else is refused by the backend; its request is shown unfiltered.
 * Opt-in scopes are never listed here: they are checkboxes the person ticks.
 */
export function grantedConsentScopes(
  scope: string | undefined,
  bareClient: boolean
): string[] {
  const requested = consentScopes(scope)
  const kept = bareClient
    ? requested.filter((s) => !NOT_FOR_BARE_CLIENTS.includes(s))
    : requested
  const granted = (
    kept.some((s) => s !== "offline_access") ? kept : requested
  ).filter((s) => !(OPT_IN_SCOPES as readonly string[]).includes(s))
  const labels = new Set<string>()
  return granted.filter((s) => {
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

/**
 * Approves each link the consent opened as the account it is for, using that
 * account's own session on this browser, and returns the accounts it could not
 * add. Their links stay pending and expire; the connection works with the
 * others.
 */
async function approveAccountLinks(
  accounts: readonly DittoAccountSession[],
  codes: readonly { user_code: string }[],
  actingUID: string,
  apiBase: string | undefined
): Promise<DittoAccountSession[]> {
  const results = await Promise.allSettled(
    accounts.map(async (account, i): Promise<boolean> => {
      const code = codes[i]?.user_code
      if (!code) return false
      const linked = await restoreAccountSessionUser(account.id)
      // Another tab can sign a different account into the same slot: approve
      // only as the account that was ticked.
      if (!linked || linked.uid !== account.uid || linked.uid === actingUID) {
        console.warn("[oauth consent] account link skipped: session ended")
        return false
      }
      const result = await approveAccountLink(code, linked, apiBase)
      if (result.err || result.ok?.success !== true) {
        console.warn("[oauth consent] account link not approved", result.err)
        return false
      }
      return true
    })
  )
  return accounts.filter((_, i) => {
    const result = results[i]
    return result.status !== "fulfilled" || !result.value
  })
}

/** Match backend oauth.ScopeSatisfied without changing the requested scopes. */
function hasMemoryReadWriteScopes(scope: string): boolean {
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
 * stateful connection: named, bound to an agent (existing or new) and expiring
 * with the chosen duration.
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
  const untilRevoked = connection.duration === "never"
  const seconds = connectionDurationSeconds(connection.duration)
  const withAgent = usesAgentConnection(params.scope) && !automaticRouting
  if (
    !CONSENT_DURATIONS.includes(connection.duration) ||
    (seconds === null && !untilRevoked) ||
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
    ...(untilRevoked
      ? { authorization_until_revoked: true as const }
      : { authorization_duration_seconds: seconds ?? undefined }),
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

export default function OAuthConsent() {
  const t = useT()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams<{
    client_id?: string
    redirect_uri?: string
    response_type?: string
    state?: string
    nonce?: string
    code_challenge?: string
    code_challenge_method?: string
    scope?: string
    resource?: string
    _api_base?: string
  }>()
  const { user, isLoading, accountSessions } = useAuth()
  const [consentState, setConsentState] = createSignal<ConsentState>("idle")
  const [errorMessage, setErrorMessage] = createSignal("")
  const clientId = () => searchParams.client_id ?? ""
  // The link names the backend for staging and preview lanes; anything but a
  // Ditto-operated API host is ignored so the user's token never leaves Ditto.
  const apiBase = () =>
    trustedLinkAPIBaseURL(searchParams._api_base) ?? undefined
  // Branding for registered apps (name, icon, per-scope rationale). A client
  // that is not a registered app (a client-metadata URL, DCR) simply has none.
  const profileQuery = useQuery(() => ({
    queryKey: ["consent-profile", clientId(), apiBase() ?? ""],
    queryFn: () => getConsentProfile(clientId(), apiBase()),
    enabled: !!clientId() && !/^https?:\/\//i.test(clientId()),
    staleTime: 60_000,
    retry: false,
  }))
  const profile = () => (profileQuery.isSuccess ? profileQuery.data : null)
  const appName = () =>
    profile()?.name || oauthClientDisplayName(clientId(), redirectUri())
  const redirectUri = () => searchParams.redirect_uri ?? ""
  const state = () => searchParams.state ?? ""
  const nonce = () => searchParams.nonce ?? ""
  const codeChallenge = () => searchParams.code_challenge ?? ""
  const codeChallengeMethod = () => searchParams.code_challenge_method ?? ""
  const responseType = () => searchParams.response_type ?? ""
  const scope = () => searchParams.scope ?? ""
  // RFC 8707 allows one resource per request here; a repeated parameter
  // arrives as an array, so forward only the first value.
  const resource = () => {
    const value: string | string[] | undefined = searchParams.resource
    return (Array.isArray(value) ? value[0] : value) || undefined
  }
  // A request with only identity/spending scopes is a sign-in, not an agent
  // connection: the screen shows exactly what the client asked for and
  // nothing else, so the client decides what its users see by the scopes it
  // requests.
  const signInOnly = () => !usesAgentConnection(scope())
  const partnerConsent = () => isPartnerGuideScope(scope())

  // Whether this account may sign in to the app at all, is signing in from
  // outside the organization that owns it, or skips consent because that
  // organization trusts the app. Re-keyed on the account so a switch asks again.
  const contextQuery = useQuery(() => ({
    queryKey: [
      "oauth-consent-context",
      clientId(),
      user()?.uid ?? "",
      apiBase() ?? "",
    ],
    queryFn: () => getConsentContext(clientId(), apiBase()),
    enabled: !!user()?.uid && !!clientId() && !/^https?:\/\//i.test(clientId()),
    staleTime: 0,
    retry: false,
  }))
  const consentContext = () =>
    contextQuery.isSuccess ? contextQuery.data : null
  // Not a registered app: a client-metadata URL never is, and the context
  // says so for anything else. Unknown (still loading, or an older backend)
  // keeps every requested scope on screen.
  const bareClient = () =>
    /^https?:\/\//i.test(clientId()) || consentContext()?.isApp === false
  const listedScopes = () => grantedConsentScopes(scope(), bareClient())
  // A registered app's audience is unknown until this answers: never let the
  // person authorize before they can see whether they are inside it.
  const contextLoading = () =>
    !!user()?.uid &&
    !!clientId() &&
    !/^https?:\/\//i.test(clientId()) &&
    contextQuery.isPending
  const accessDenied = () =>
    consentContext()?.isApp === true && consentContext()?.allowed === false
  const externalSignIn = () =>
    consentContext()?.allowed === true && consentContext()?.external === true
  const ownerName = () =>
    consentContext()?.ownerName || profile()?.ownerName || ""
  const trustedSkip = () => skipsConsent(consentContext(), scope())

  // Consent selects owned agents, independently of the app's active graph.
  // The backend override must match POST authorization, including on staging.
  const automaticRoutingAvailable = () =>
    !contextQuery.isError &&
    (contextQuery.isSuccess
      ? consentContext()?.isApp !== true
      : /^https?:\/\//i.test(clientId())) &&
    hasMemoryReadWriteScopes(scope())
  const automaticRouting = () =>
    automaticRoutingAvailable() && usesAgentConnection(scope())
  const agentsQuery = useDittoQuery({
    queryKey: () => ["oauth-consent-agents", apiBase() ?? ""],
    url: () => consentAPIURL("/api/v5/chat-agents?status=active", apiBase()),
    schema: ChatAgentsResponseSchema,
    enabled: () =>
      usesAgentConnection(scope()) && !contextLoading() && !automaticRouting(),
    staleTime: 60_000,
    retry: false,
  })
  const agents = () => queryData(agentsQuery)?.agents
  const agentOptions = createMemo(() => {
    const rows = agents() ?? []
    const main = rows.find((agent) => agent.id === MAIN_AGENT_ID)
    // The backend provisions Main at consent time for a fresh account.
    return [
      { id: MAIN_AGENT_ID, name: main?.name || t(msg("Main Agent")) },
      ...rows.filter(
        (agent) => agent.status === "active" && agent.id !== MAIN_AGENT_ID
      ),
    ]
  })
  const [selectedAgentIds, setSelectedAgentIds] = createSignal<string[]>([
    MAIN_AGENT_ID,
  ])

  const [spendingEnabled, setSpendingEnabled] = createSignal(false)
  // Opt-in scopes (partner CRM) start unticked, whatever the client asked for.
  const [confirmedOptIns, setConfirmedOptIns] = createSignal<string[]>([])
  const setOptInConfirmed = (scope: string, checked: boolean) =>
    setConfirmedOptIns((current) =>
      checked
        ? [...new Set([...current, scope])]
        : current.filter((s) => s !== scope)
    )
  const [dailySpendTokens, setDailySpendTokens] = createSignal(
    DEFAULT_DAILY_SPEND_TOKENS
  )
  // Optional access is one account holder's consent: switching the acting
  // account starts over rather than carrying a tick or a cap to the next one.
  createEffect(
    () => user()?.uid,
    () => {
      setConfirmedOptIns([])
      setSpendingEnabled(false)
      setDailySpendTokens(DEFAULT_DAILY_SPEND_TOKENS)
    },
    { defer: true }
  )

  // Connection fields: name defaults to the client, 7 days recommended.
  const [connection, setConnection] = createSignal<AgentConnectionValue>(
    defaultAgentConnectionValue({
      // A sign-in renews its own tokens, so it takes the longest grant rather
      // than asking the user to choose; a connection recommends a week.
      duration: usesAgentConnection(searchParams.scope ?? "") ? "1w" : "1mo",
      name: oauthClientDisplayName(
        searchParams.client_id ?? "",
        searchParams.redirect_uri
      ),
    })
  )
  // A dynamically registered client's name comes from its consent profile,
  // which loads after the form is built; until then the name above is the
  // generated client id. Adopt the registered name unless the person has
  // already typed their own (DITTO-1057).
  const fallbackConnectionName = untrack(() => connection().name)
  createEffect(
    () => profile()?.name?.trim(),
    (registered) => {
      if (!registered) return
      setConnection((current) =>
        current.name === fallbackConnectionName
          ? { ...current, name: registered }
          : current
      )
    }
  )
  // Partner program members may add CRM access to a memory connection that
  // did not ask for it; anyone sees the boxes for CRM scopes a client asked for.
  // The query cache is persisted, so the key names this visit: a never-stale
  // answer restored from an earlier one would hide every flag turned on since.
  // (Not crypto.randomUUID: it is missing on plain-HTTP origins.)
  const featuresVisit = `${Date.now()}-${Math.random()}`
  const consentFeatures = useDittoQuery({
    queryKey: () => ["oauth-consent-features", apiBase() ?? "", featuresVisit],
    url: () => consentAPIURL("/api/v5/features", apiBase()),
    schema: FeaturesResponseSchema,
    enabled: () => usesAgentConnection(scope()),
    retry: 1,
    // Read once: a failed refetch on focus would drop isSuccess and silently
    // retract a CRM box the person already ticked.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })
  const partnerProgram = () =>
    consentFeatures.isSuccess &&
    queryData(consentFeatures)?.features?.partner_program === true
  const offeredOptIns = () =>
    partnerConsent() ? [] : offeredOptInScopes(scope(), partnerProgram())
  const creatingAgent = () => connection().agentId === NEW_AGENT_ID
  const selectedOptions = () =>
    agentOptions().filter((agent) => selectedAgentIds().includes(agent.id))
  const hasUnavailableSelection = () =>
    agents() !== undefined &&
    selectedAgentIds().some(
      (id) => !agentOptions().some((agent) => agent.id === id)
    )
  const setAgentSelected = (id: string, checked: boolean) => {
    const next = checked
      ? [...selectedAgentIds(), id]
      : selectedAgentIds().filter((selected) => selected !== id)
    setSelectedAgentIds(next)
    setConnection((current) => ({
      ...current,
      agentId:
        next.length === 1
          ? next[0]
          : next.includes(current.agentId)
            ? current.agentId
            : "",
    }))
  }
  const selectionReady = () =>
    !usesAgentConnection(scope()) ||
    automaticRouting() ||
    creatingAgent() ||
    (agents() !== undefined && !hasUnavailableSelection())
  const request = createMemo(() =>
    buildConsentRequest(
      {
        client_id: clientId(),
        redirect_uri: redirectUri(),
        code_challenge: codeChallenge(),
        code_challenge_method: codeChallengeMethod(),
        response_type: responseType(),
        scope: scope() || undefined,
        resource: resource(),
        state: state(),
        nonce: nonce() || undefined,
      },
      // A sign-in renews its own tokens: it always takes the longest grant,
      // whatever the connection form last held, so a scope change while
      // mounted cannot submit a stale duration.
      signInOnly() && !partnerConsent()
        ? { ...connection(), duration: "1mo" }
        : connection(),
      spendingEnabled(),
      dailySpendTokens(),
      creatingAgent() ? undefined : selectedAgentIds(),
      automaticRouting(),
      confirmedOptIns().filter((s) => offeredOptIns().includes(s))
    )
  )

  // Redirect to login if not authenticated, preserving OAuth params for return.
  // Use the shared canAccessAuthenticatedRoutes gate — the same one Login uses
  // to decide where to send a signed-in user. A raw !emailVerified check here
  // disagreed with it for non-password providers (social logins are allowed in
  // without email verification), causing an infinite /oauth/consent <-> /login
  // redirect loop ("Too many redirects").
  createEffect(
    () => ({
      loading: isLoading(),
      allowed: canAccessAuthenticatedRoutes(user()),
    }),
    ({ loading, allowed }) => {
      if (loading) return
      if (!allowed) {
        const current = new URLSearchParams(window.location.search)
        const redirectPath = `/oauth/consent?${current.toString()}`
        navigate(`/login?redirect=${encodeURIComponent(redirectPath)}`, {
          replace: true,
        })
      }
    }
  )

  const hasValidParams = () =>
    clientId() &&
    redirectUri() &&
    state() &&
    codeChallenge() &&
    codeChallengeMethod() === "S256" &&
    responseType() === "code"

  const [accountChanging, setAccountChanging] = createSignal(false)
  const busy = () =>
    accountChanging() ||
    consentState() === "authorizing" ||
    consentState() === "denying" ||
    consentState() === "linkIncomplete"

  // Other accounts signed in on this browser that the connection may also
  // reach. Ticked ones get a link each, approved as that account on Allow.
  const [linkAccountIDs, setLinkAccountIDs] = createSignal<string[]>([])
  const otherAccounts = createMemo(() =>
    accountSessions().filter((account) => account.uid !== user()?.uid)
  )
  const canLinkAccounts = () =>
    // Judged on the scope sent: ticking CRM on an empty request sends CRM
    // alone, which is not the default scope.
    consentCanLinkAccounts(
      optInConsentFields(
        scope() || undefined,
        confirmedOptIns().filter((s) => offeredOptIns().includes(s))
      )?.scope ?? scope(),
      bareClient() && consentContext()?.canLinkAccounts !== false
    ) && otherAccounts().length > 0
  const accountsToLink = () =>
    canLinkAccounts()
      ? otherAccounts().filter((account) =>
          linkAccountIDs().includes(account.id)
        )
      : []
  const setLinkAccount = (id: string, checked: boolean) =>
    setLinkAccountIDs((current) =>
      checked
        ? [...current.filter((selected) => selected !== id), id]
        : current.filter((selected) => selected !== id)
    )

  const [linkFailures, setLinkFailures] = createSignal<DittoAccountSession[]>(
    []
  )
  const [pendingRedirect, setPendingRedirect] = createSignal("")
  const continueWithoutFailedLinks = () => {
    const target = pendingRedirect()
    if (!target) return
    window.location.href = target
    setConsentState("success")
  }

  let cancelRequested = false
  // Set while approvals run: the grant already exists by then, so Deny must
  // not race them (its buttons are disabled too, through busy()).
  let approvingLinks = false
  const handleAllow = async () => {
    const body = request()
    const actingUser = user()
    if (
      !hasValidParams() ||
      !actingUser ||
      !body ||
      !selectionReady() ||
      busy() ||
      contextLoading()
    )
      return
    cancelRequested = false
    setConsentState("authorizing")
    setErrorMessage("")

    const linking = accountsToLink()
    const result = await createOAuthAuthorize(
      linking.length > 0 ? { ...body, link_accounts: linking.length } : body,
      apiBase(),
      actingUser
    )
    // Cancel was pressed while this was in flight: the decline wins.
    if (cancelRequested) return

    if (result.err) {
      setConsentState("error")
      setErrorMessage(getErrorMessage(result.err))
      return
    }
    if (
      result.ok?.redirect_url &&
      isNavigableOAuthRedirect(result.ok.redirect_url, body.redirect_uri)
    ) {
      // Trigger the redirect, then show success. For native-app schemes
      // (cursor://) the browser hands off to the app but leaves this
      // tab on the consent page, so the success screen tells the user they can
      // close it. For http(s) targets the tab navigates away before it renders.
      // Linked accounts are approved first: navigating away would end the
      // requests.
      if (linking.length > 0) {
        approvingLinks = true
        const failed = await approveAccountLinks(
          linking,
          result.ok.account_links ?? [],
          actingUser.uid,
          apiBase()
        ).finally(() => {
          approvingLinks = false
        })
        if (cancelRequested) return
        if (failed.length > 0) {
          setLinkFailures(failed)
          setPendingRedirect(result.ok.redirect_url)
          setConsentState("linkIncomplete")
          return
        }
      }
      window.location.href = result.ok.redirect_url
      setConsentState("success")
      return
    }
    // A 2xx with no redirect_url should not happen, but never strand the user on
    // a spinner: surface it as an error instead of an indefinite "Authorizing…".
    setConsentState("error")
    setErrorMessage(
      t(msg("Authorization did not return a redirect. Please try again."))
    )
  }

  // Decline through the backend: it returns the access_denied redirect only for
  // a redirect_uri registered to this client, so a crafted link cannot turn
  // Deny into an open redirect or a javascript: navigation.
  const handleDeny = async () => {
    if (!hasValidParams() || consentState() === "denying" || approvingLinks)
      return
    cancelRequested = true
    setConsentState("denying")
    setErrorMessage("")
    const result = await denyOAuthAuthorize(
      { client_id: clientId(), redirect_uri: redirectUri(), state: state() },
      apiBase()
    )
    const target = result.ok?.redirect_url
    if (target && isNavigableOAuthRedirect(target, redirectUri())) {
      // A native-app scheme hands off without unloading this tab, so leave it
      // on a final "declined" screen rather than a disabled, busy form.
      window.location.href = target
      setConsentState("denied")
      return
    }
    setConsentState("error")
    setErrorMessage(
      t(
        msg(
          "We couldn't send you back to this app. Close this window and return to the app you came from."
        )
      )
    )
  }

  // A trusted sign-in continues on its own, once per account: if it fails the
  // ordinary screen comes back with the error rather than retrying in a loop.
  // Switching to another account forgets the latch, so coming back to one
  // whose attempt failed gets one fresh try rather than a stuck screen.
  let autoContinuedFor = ""
  let lastAccountKey = ""
  createEffect(
    () => ({
      key: `${user()?.uid ?? ""}|${clientId()}`,
      skip: trustedSkip(),
      valid: hasValidParams(),
      state: consentState(),
      changing: accountChanging(),
    }),
    ({ key, skip, valid, state, changing }) => {
      if (key !== lastAccountKey) {
        lastAccountKey = key
        autoContinuedFor = ""
      }
      if (changing || !skip || !valid || state !== "idle") return
      if (autoContinuedFor === key) return
      autoContinuedFor = key
      untrack(() => void handleAllow())
    }
  )
  const autoSigningIn = () =>
    trustedSkip() &&
    (consentState() === "idle" || consentState() === "authorizing")

  return (
    <main
      class="flex h-dvh w-full flex-col overflow-y-auto overscroll-contain px-4 py-4 sm:py-8"
      data-testid="oauth-consent-scroll"
    >
      <Card class="m-auto w-full max-w-md">
        <CardHeader class="text-center">
          <div class="flex justify-center mb-4">
            <Show
              when={profile()?.iconUrl}
              fallback={
                <div class="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
                  <ShieldCheck class="h-8 w-8 text-primary" />
                </div>
              }
            >
              {(icon) => (
                <img
                  src={icon()}
                  alt=""
                  class="h-16 w-16 rounded-2xl border border-border object-cover"
                />
              )}
            </Show>
          </div>
          <CardTitle class="text-2xl [overflow-wrap:anywhere]">
            <Show
              when={partnerConsent()}
              fallback={
                <Show
                  when={profile() || signInOnly()}
                  fallback={<T>Authorize Application</T>}
                >
                  <T>
                    Sign in to <Var>{appName()}</Var> with Ditto
                  </T>
                </Show>
              }
            >
              <T>Connect to Ditto Partners</T>
            </Show>
          </CardTitle>
          <p class="text-sm text-muted-foreground mt-2 [overflow-wrap:anywhere]">
            <Show
              when={hasValidParams()}
              fallback={<T>Invalid or missing OAuth parameters.</T>}
            >
              <Show
                when={signInOnly()}
                fallback={
                  <>
                    <T>Allow</T> <strong>{appName()}</strong>{" "}
                    <T>to connect to your Ditto account?</T>
                  </>
                }
              >
                <T>
                  <Var>{appName()}</Var> will receive the details below.
                </T>
              </Show>
            </Show>
          </p>
          <Show when={urlClientHosts(clientId(), redirectUri())}>
            {(hosts) => (
              <p
                class="mt-2 text-xs text-muted-foreground [overflow-wrap:anywhere]"
                data-testid="oauth-client-hosts"
              >
                <T>Client hosted at</T> <strong>{hosts().client}</strong>
                <Show when={hosts().redirect}>
                  {" · "}
                  <T>returns you to</T> <strong>{hosts().redirect}</strong>
                </Show>
              </p>
            )}
          </Show>
          <Show when={partnerConsent()}>
            <p class="mt-2 text-sm text-muted-foreground">
              <T>
                Access the partner playbook and guided sales flows. This does
                not grant access to your memories, spend credits or enroll you
                as an approved partner.
              </T>
            </p>
          </Show>
          <Show when={profile()?.ownerName || profile()?.description}>
            <p class="mt-1 text-xs text-muted-foreground">
              <Show when={profile()?.ownerName}>
                <T>
                  by <Var>{profile()!.ownerName}</Var>
                </T>
                <Show when={profile()?.description}>{" · "}</Show>
              </Show>
              {profile()?.description}
            </p>
          </Show>
        </CardHeader>
        <CardContent class="space-y-4">
          <Show when={!hasValidParams()}>
            <p class="text-sm text-destructive">
              <T>
                This authorization request is missing required parameters.
                Please try again from the application that initiated the
                request.
              </T>
            </p>
            <Button
              variant="outline"
              class="w-full"
              onClick={() => navigate("/")}
            >
              <T>Return to Ditto</T>
            </Button>
          </Show>
          <Show when={hasValidParams()}>
            <Show
              when={consentState() === "success" || consentState() === "denied"}
              fallback={
                <>
                  {/* Which Ditto account the app is connecting to. Agents are
                      per account, so a switch drops the previous account's
                      agents (selection and writer) and the list re-keys on
                      the new user. */}
                  <ActingAccountChooser
                    id="oauth-consent"
                    heading={
                      signInOnly() ? <T>Signing in as</T> : <T>Connecting as</T>
                    }
                    disabled={busy()}
                    onPendingChange={setAccountChanging}
                    onBeforeSwitch={() => {
                      setConsentState("idle")
                      setErrorMessage("")
                    }}
                    onSwitched={() => {
                      setLinkAccountIDs([])
                      const kept = selectedAgentIds().filter(
                        (id) => !isAccountAgentID(id)
                      )
                      setSelectedAgentIds(
                        kept.length > 0 ? kept : [MAIN_AGENT_ID]
                      )
                      setConnection((current) =>
                        isAccountAgentID(current.agentId)
                          ? { ...current, agentId: MAIN_AGENT_ID }
                          : current
                      )
                    }}
                  />
                  <Show when={canLinkAccounts() && !accessDenied()}>
                    <fieldset
                      class="space-y-1 border-b border-border pb-3"
                      data-testid="oauth-link-accounts"
                    >
                      <legend class="mb-1 px-2 text-xs text-muted-foreground">
                        <T>Also connect</T>
                      </legend>
                      <For each={otherAccounts()}>
                        {(account) => {
                          const checked = () =>
                            linkAccountIDs().includes(account.id)
                          return (
                            <label
                              class="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-accent"
                              for={`oauth-link-${account.id}`}
                            >
                              <input
                                id={`oauth-link-${account.id}`}
                                type="checkbox"
                                class="h-4 w-4 shrink-0 accent-primary"
                                checked={checked()}
                                disabled={
                                  busy() ||
                                  (!checked() &&
                                    linkAccountIDs().length >=
                                      MAX_LINKED_ACCOUNTS)
                                }
                                onChange={(event) =>
                                  setLinkAccount(
                                    account.id,
                                    event.currentTarget.checked
                                  )
                                }
                              />
                              <AccountAvatar
                                account={account}
                                class="h-8 w-8"
                              />
                              <span class="min-w-0 flex-1">
                                <span class="block truncate text-sm font-medium text-foreground">
                                  {t(accountLabel(account))}
                                </span>
                                <Show when={accountDetail(account)}>
                                  {(detail) => (
                                    <span class="block truncate text-xs text-muted-foreground">
                                      {detail()}
                                    </span>
                                  )}
                                </Show>
                              </span>
                            </label>
                          )
                        }}
                      </For>
                      <p class="px-2 text-xs text-muted-foreground">
                        <T>
                          <Var>{appName()}</Var> can also use the accounts you
                          tick, with the same permissions. Each one approves
                          with its own sign-in on this browser.
                        </T>
                      </p>
                    </fieldset>
                  </Show>
                  <Show when={consentState() === "linkIncomplete"}>
                    <div
                      role="alert"
                      class="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
                    >
                      <p class="font-medium">
                        <T>Connected, but these accounts could not be added:</T>
                      </p>
                      <ul class="list-disc space-y-1 pl-5">
                        <For each={linkFailures()}>
                          {(account) => (
                            <li class="break-words">
                              {account.email || t(accountLabel(account))}
                            </li>
                          )}
                        </For>
                      </ul>
                      <p class="text-muted-foreground">
                        <T>
                          Sign in to them again on this browser and ask your
                          agent to link an account, or continue without them.
                        </T>
                      </p>
                      <Button
                        class="w-full min-h-11"
                        onClick={continueWithoutFailedLinks}
                      >
                        <T>Continue without them</T>
                      </Button>
                    </div>
                  </Show>
                  <Show when={consentState() === "error"}>
                    <p class="text-sm text-destructive">{errorMessage()}</p>
                  </Show>
                  <Show
                    when={!accessDenied() && !autoSigningIn()}
                    fallback={
                      <Show
                        when={accessDenied()}
                        fallback={
                          <div class="space-y-3">
                            <p
                              role="status"
                              class="text-center text-sm text-muted-foreground"
                            >
                              <T>
                                Signing you in to <Var>{appName()}</Var>…
                              </T>
                            </p>
                            <Button
                              variant="outline"
                              class="w-full min-h-11"
                              onClick={handleDeny}
                              disabled={consentState() === "denying"}
                            >
                              <T>Cancel</T>
                            </Button>
                          </div>
                        }
                      >
                        <div
                          role="alert"
                          class="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
                        >
                          <p class="flex items-center gap-2 font-medium">
                            <ShieldX
                              class="h-4 w-4 shrink-0 text-destructive"
                              aria-hidden="true"
                            />
                            <T>
                              You don't have access to <Var>{appName()}</Var>
                            </T>
                          </p>
                          <p class="text-muted-foreground">
                            <Show
                              when={ownerName()}
                              fallback={
                                <T>
                                  Its organization hasn't shared it with this
                                  account. Ask them for access, or switch to an
                                  account that has it.
                                </T>
                              }
                            >
                              <T>
                                <Var>{ownerName()}</Var> hasn't shared it with
                                this account. Ask them for access, or switch to
                                an account that has it.
                              </T>
                            </Show>
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          class="w-full min-h-11"
                          onClick={handleDeny}
                          disabled={busy()}
                        >
                          <T>Go back</T>
                        </Button>
                      </Show>
                    }
                  >
                    <Show when={externalSignIn()}>
                      <div
                        role="note"
                        class="flex gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
                      >
                        <TriangleAlert
                          class="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                          aria-hidden="true"
                        />
                        <p>
                          <Show
                            when={ownerName()}
                            fallback={
                              <T>
                                This app was shared with you by an organization
                                you're not part of. It receives only what's
                                listed below.
                              </T>
                            }
                          >
                            <T>
                              <Var>{ownerName()}</Var> shared this app with you.
                              You're not part of <Var>{ownerName()}</Var>; the
                              app receives only what's listed below.
                            </T>
                          </Show>
                        </p>
                      </div>
                    </Show>
                    <Show
                      when={
                        (profile() !== null || signInOnly()) &&
                        listedScopes().length > 0
                      }
                    >
                      <ul
                        class="space-y-2 rounded-lg border border-border p-3 text-sm"
                        aria-label={t(msg("Requested permissions"))}
                      >
                        <For each={listedScopes()}>
                          {(s) => (
                            <li>
                              <p class="font-medium">
                                {s === "org" &&
                                orgScopeNarrowedTo(consentContext()) !== null
                                  ? t(
                                      msg(
                                        "See whether you're in {{org}} and your role there"
                                      ),
                                      {
                                        org:
                                          orgScopeNarrowedTo(
                                            consentContext()
                                          ) ||
                                          t(
                                            msg(
                                              "the organization that owns this app"
                                            )
                                          ),
                                      }
                                    )
                                  : consentScopeLine(s, t)}
                              </p>
                              <Show
                                when={
                                  s === "org" &&
                                  consentContext()?.visibility === "internal"
                                }
                              >
                                <p class="text-xs text-muted-foreground">
                                  {t(
                                    msg(
                                      "See the member attributes maintained by this organization for access to its internal apps"
                                    )
                                  )}
                                </p>
                              </Show>
                              <Show when={profile()?.rationale?.[s]}>
                                <p class="text-xs text-muted-foreground">
                                  <T>
                                    Why <Var>{appName()}</Var> asks:
                                  </T>{" "}
                                  {profile()!.rationale[s]}
                                </p>
                              </Show>
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                    <Show
                      when={
                        (profile() !== null || signInOnly()) &&
                        listedScopes().includes("credits:spend")
                      }
                    >
                      <fieldset
                        class="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-4"
                        disabled={busy()}
                      >
                        <label
                          class="flex min-h-11 cursor-pointer items-start gap-3"
                          for="oauth-spending-consent"
                        >
                          <input
                            id="oauth-spending-consent"
                            type="checkbox"
                            class="mt-1 h-4 w-4 accent-primary"
                            checked={spendingEnabled()}
                            onChange={(event) =>
                              setSpendingEnabled(event.currentTarget.checked)
                            }
                            aria-describedby="oauth-spending-description"
                          />
                          <span class="text-sm font-medium">
                            <T>Spend your Ditto credits</T>
                          </span>
                        </label>
                        <p
                          id="oauth-spending-description"
                          class="text-xs leading-relaxed text-muted-foreground"
                        >
                          <T>
                            Optional. Let this app pay for AI requests using
                            your balance. Leave this off to continue signing in
                            without spending permission.
                          </T>
                        </p>
                        <Show when={spendingEnabled()}>
                          <label
                            class="block space-y-2 text-sm"
                            for="oauth-spending-cap"
                          >
                            <span>
                              <T>Daily spending limit (USD)</T>
                            </span>
                            <select
                              id="oauth-spending-cap"
                              class="h-11 w-full rounded-md border border-input bg-background px-3 text-foreground"
                              value={dailySpendTokens() / TOKENS_PER_USD}
                              onChange={(event) =>
                                setDailySpendTokens(
                                  Number(event.currentTarget.value) *
                                    TOKENS_PER_USD
                                )
                              }
                            >
                              <option value="1">$1.00</option>
                              <option value="5">$5.00</option>
                              <option value="10">$10.00</option>
                              <option value="25">$25.00</option>
                              <option value="100">$100.00</option>
                            </select>
                          </label>
                          <p class="text-xs text-muted-foreground">
                            <T>
                              Shared across this app's connections. Review
                              spending and revoke access in Settings → Apps.
                            </T>
                          </p>
                        </Show>
                      </fieldset>
                    </Show>
                    <Show when={offeredOptIns().length > 0}>
                      <fieldset
                        class="space-y-2 rounded-lg border border-border p-3"
                        disabled={busy()}
                        aria-describedby="oauth-optional-access-description"
                      >
                        <legend class="px-1 text-sm font-medium">
                          <T>Optional access</T>
                        </legend>
                        <p
                          id="oauth-optional-access-description"
                          class="text-xs leading-relaxed text-muted-foreground"
                        >
                          {optInConsentFields(
                            spendingConsentFields(
                              scope(),
                              spendingEnabled(),
                              dailySpendTokens()
                            )?.scope,
                            []
                          ) === null ? (
                            <T>
                              This app asked only for this access. Turn on what
                              you want to allow.
                            </T>
                          ) : (
                            <T>
                              Off unless you turn it on. You can connect without
                              it.
                            </T>
                          )}
                        </p>
                        <For each={offeredOptIns()}>
                          {(s) => (
                            <label
                              class="flex min-h-11 cursor-pointer items-start gap-3"
                              for={`oauth-opt-in-${s}`}
                            >
                              <input
                                id={`oauth-opt-in-${s}`}
                                type="checkbox"
                                class="mt-1 h-4 w-4 accent-primary"
                                checked={confirmedOptIns().includes(s)}
                                onChange={(event) =>
                                  setOptInConfirmed(
                                    s,
                                    event.currentTarget.checked
                                  )
                                }
                              />
                              <span class="text-sm">
                                {consentScopeLine(s, t)}
                              </span>
                            </label>
                          )}
                        </For>
                      </fieldset>
                    </Show>
                    <Show
                      when={
                        usesAgentConnection(scope()) &&
                        automaticRoutingAvailable()
                      }
                    >
                      <p class="rounded-lg border border-border p-3 text-sm">
                        <T>
                          Memories are organized automatically. Ditto chooses
                          the right agent and session within the permissions
                          listed above.
                        </T>
                      </p>
                    </Show>
                    <Show
                      when={usesAgentConnection(scope()) && !automaticRouting()}
                    >
                      <fieldset
                        class="space-y-3 rounded-lg border border-border p-3"
                        disabled={busy()}
                        aria-describedby="oauth-agent-description"
                      >
                        <legend class="px-1 text-sm font-medium">
                          <T>Connect agents</T>
                        </legend>
                        <p
                          id="oauth-agent-description"
                          class="text-xs text-muted-foreground"
                        >
                          <T>
                            The connection appears on each selected agent. New
                            sessions go to one agent. Permissions are listed
                            above.
                          </T>
                        </p>
                        <label
                          class="block space-y-1 text-sm"
                          for="oauth-agent-mode"
                        >
                          <span>
                            <T>Connect to</T>
                          </span>
                          <select
                            id="oauth-agent-mode"
                            class="min-h-11 w-full rounded-md border border-input bg-background px-3 text-foreground"
                            value={creatingAgent() ? "new" : "existing"}
                            disabled={busy()}
                            onChange={(event) => {
                              setConnection((current) => ({
                                ...current,
                                agentId:
                                  event.currentTarget.value === "new"
                                    ? NEW_AGENT_ID
                                    : (selectedAgentIds()[0] ?? ""),
                              }))
                            }}
                          >
                            <option value="existing">
                              {t(msg("Existing agents"))}
                            </option>
                            <option value="new">{t(msg("New agent…"))}</option>
                          </select>
                        </label>
                        <Show
                          when={creatingAgent()}
                          fallback={
                            <>
                              <Show when={agentsQuery.isPending}>
                                <p
                                  role="status"
                                  class="text-sm text-muted-foreground"
                                >
                                  <T>Loading agents…</T>
                                </p>
                              </Show>
                              <Show when={agentsQuery.isError}>
                                <div class="space-y-2">
                                  <p
                                    role="alert"
                                    class="text-sm text-destructive"
                                  >
                                    <T>
                                      Agents could not be loaded. Please retry.
                                    </T>
                                  </p>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    class="min-h-11"
                                    disabled={agentsQuery.isFetching}
                                    onClick={() => agentsQuery.refetch()}
                                  >
                                    <T>Retry loading agents</T>
                                  </Button>
                                </div>
                              </Show>
                              <div class="max-h-60 overflow-y-auto rounded-md border border-border">
                                <For each={agentOptions()}>
                                  {(agent) => (
                                    <label
                                      class="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm"
                                      for={`oauth-agent-${agent.id}`}
                                    >
                                      <input
                                        id={`oauth-agent-${agent.id}`}
                                        type="checkbox"
                                        class="h-4 w-4 shrink-0 accent-primary"
                                        checked={selectedAgentIds().includes(
                                          agent.id
                                        )}
                                        disabled={
                                          busy() ||
                                          (!selectedAgentIds().includes(
                                            agent.id
                                          ) &&
                                            selectedAgentIds().length >= 200)
                                        }
                                        onChange={(event) =>
                                          setAgentSelected(
                                            agent.id,
                                            event.currentTarget.checked
                                          )
                                        }
                                      />
                                      <span class="min-w-0 break-words">
                                        {agent.name || t(msg("Untitled agent"))}
                                      </span>
                                    </label>
                                  )}
                                </For>
                              </div>
                              <Show when={selectedAgentIds().length === 0}>
                                <p class="text-sm text-muted-foreground">
                                  <T>Select at least one agent.</T>
                                </p>
                              </Show>
                              <Show when={hasUnavailableSelection()}>
                                <div class="space-y-2">
                                  <p
                                    role="alert"
                                    class="text-sm text-destructive"
                                  >
                                    <T>
                                      A selected agent is no longer available.
                                      Choose your agents again.
                                    </T>
                                  </p>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    class="min-h-11"
                                    onClick={() => {
                                      setSelectedAgentIds([MAIN_AGENT_ID])
                                      setConnection((current) => ({
                                        ...current,
                                        agentId: MAIN_AGENT_ID,
                                      }))
                                    }}
                                  >
                                    <T>Reset agent selection</T>
                                  </Button>
                                </div>
                              </Show>
                              <Show when={selectedAgentIds().length >= 200}>
                                <p class="text-xs text-muted-foreground">
                                  <T>You can select up to 200 agents.</T>
                                </p>
                              </Show>
                              <Show
                                when={selectedAgentIds().length > 1}
                                fallback={
                                  <Show when={selectedOptions()[0]}>
                                    {(agent) => (
                                      <p class="text-xs text-muted-foreground">
                                        <T>
                                          New sessions go to{" "}
                                          <Var>{agent().name}</Var>.
                                        </T>
                                      </p>
                                    )}
                                  </Show>
                                }
                              >
                                <label
                                  class="block space-y-1 text-sm"
                                  for="oauth-write-agent"
                                >
                                  <span>
                                    <T>Agent for new sessions</T>
                                  </span>
                                  <select
                                    id="oauth-write-agent"
                                    class="min-h-11 w-full rounded-md border border-input bg-background px-3 text-foreground"
                                    value={connection().agentId}
                                    onChange={(event) =>
                                      setConnection((current) => ({
                                        ...current,
                                        agentId: event.currentTarget.value,
                                      }))
                                    }
                                  >
                                    <option value="">
                                      {t(msg("Choose an agent"))}
                                    </option>
                                    <For each={selectedOptions()}>
                                      {(agent) => (
                                        <option value={agent.id}>
                                          {agent.name ||
                                            t(msg("Untitled agent"))}
                                        </option>
                                      )}
                                    </For>
                                  </select>
                                </label>
                              </Show>
                            </>
                          }
                        >
                          <label
                            class="block space-y-1 text-sm"
                            for="oauth-new-agent"
                          >
                            <span>
                              <T>New agent name</T>
                            </span>
                            <Input
                              id="oauth-new-agent"
                              class="min-h-11"
                              maxlength={120}
                              value={connection().newAgentName}
                              onInput={(event) =>
                                setConnection((current) => ({
                                  ...current,
                                  newAgentName: event.currentTarget.value,
                                }))
                              }
                            />
                          </label>
                        </Show>
                      </fieldset>
                    </Show>
                    <Show when={!signInOnly() || partnerConsent()}>
                      <fieldset disabled={busy()}>
                        <AgentConnectionForm
                          idPrefix="oauth-consent"
                          value={connection()}
                          onChange={setConnection}
                          agents={agents()}
                          showAgent={false}
                          showCooldown={
                            usesAgentConnection(scope()) && !automaticRouting()
                          }
                          durations={CONSENT_DURATIONS}
                          namePlaceholder={appName()}
                          disabled={busy()}
                          class="[&_button]:min-h-11 [&_input]:min-h-11"
                        />
                      </fieldset>
                    </Show>
                    <p class="text-xs leading-relaxed text-muted-foreground">
                      <Show
                        when={usesAgentConnection(scope())}
                        fallback={
                          <Show
                            when={partnerConsent()}
                            fallback={
                              <T>
                                You can revoke access any time from Settings →
                                Apps.
                              </T>
                            }
                          >
                            <T>
                              You can revoke access any time from Settings →
                              Agents.
                            </T>
                          </Show>
                        }
                      >
                        <T>
                          Ditto uses short-lived access tokens and can renew
                          them during this period. You can rename, move or
                          revoke this connection any time from Settings →
                          Agents.
                        </T>
                      </Show>
                    </p>
                    <div class="flex gap-3">
                      <Button
                        class="flex-1 min-h-11"
                        onClick={handleAllow}
                        disabled={
                          busy() ||
                          !request() ||
                          !selectionReady() ||
                          contextLoading()
                        }
                      >
                        {consentState() === "authorizing" ? (
                          <T>Authorizing...</T>
                        ) : (
                          <T>Continue</T>
                        )}
                      </Button>
                      <Button
                        variant="outline"
                        class="flex-1 min-h-11"
                        onClick={handleDeny}
                        disabled={busy()}
                      >
                        <Show when={signInOnly()} fallback={<T>Deny</T>}>
                          <T>Cancel</T>
                        </Show>
                      </Button>
                    </div>
                  </Show>
                </>
              }
            >
              <Show
                when={consentState() === "denied"}
                fallback={
                  <div class="flex flex-col items-center gap-3 py-2 text-center">
                    <CheckCircle class="h-16 w-16 text-green-500" />
                    <h3 class="text-lg font-semibold">
                      <T>Authorization complete</T>
                    </h3>
                    <p class="text-sm text-muted-foreground">
                      <T>You've authorized</T> <strong>{appName()}</strong>.{" "}
                      <ReturnHint redirectUri={redirectUri()} />
                    </p>
                  </div>
                }
              >
                <div class="flex flex-col items-center gap-3 py-2 text-center">
                  <h3 class="text-lg font-semibold">
                    <T>Request declined</T>
                  </h3>
                  <p class="text-sm text-muted-foreground">
                    <T>You declined the request.</T>{" "}
                    <ReturnHint redirectUri={redirectUri()} />
                  </p>
                </div>
              </Show>
            </Show>
          </Show>
        </CardContent>
      </Card>
    </main>
  )
}
