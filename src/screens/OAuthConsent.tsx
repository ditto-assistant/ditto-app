import { useNavigate, useSearchParams } from "@solidjs/router"
import { useQuery } from "@tanstack/solid-query"
import { CheckCircle, ShieldCheck, ShieldX, TriangleAlert } from "lucide-solid"
import {
  offeredOptInScopes,
  offersChatApps,
  optInConsentFields,
} from "@/lib/oauthOptInScopes"
import { CHAT_SELECTION_CHANGED, picksFor } from "@/api/mcpChatApps"
import { ChatAppPicker } from "@/components/chatApps/ChatAppPicker"
import {
  isPartnerGuideScope,
  isRetiredPartnerRequest,
} from "@/lib/partnerOAuth"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  untrack,
} from "solid-js"
import { ChatAgentsResponseSchema } from "@/api/chatAgents"
import {
  approveAccountLink,
  classifyRedirectOrigin,
  consentAPIURL,
  createOAuthAuthorize,
  denyOAuthAuthorize,
  getConsentContext,
  getConsentProfile,
  isNavigableOAuthRedirect,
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
  defaultAgentConnectionValue,
  MAIN_AGENT_ID,
  NEW_AGENT_ID,
} from "@/components/agents/AgentConnectionForm"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import { isAttachableAgent } from "@/lib/agentConnectionValue"
import { queryData } from "@/lib/queryData"
import { getAPIBaseURL, trustedLinkAPIBaseURL } from "@/lib/apiBase"
import { getMCPURLForAPIBaseURL } from "@/lib/mcpUrls"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import {
  type DittoAccountSession,
  restoreAccountSessionUser,
} from "@/lib/firebase"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  DEFAULT_DAILY_SPEND_TOKENS,
  spendingConsentFields,
  TOKENS_PER_USD,
} from "@/lib/oauthSpendingConsent"
import { getErrorCode, getErrorMessage } from "@/types/errors"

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

import {
  buildConsentRequest,
  connectionLastsUntilRevoked,
  CONSENT_DURATION,
  consentCanLinkAccounts,
  consentScopeLine,
  grantedConsentScopes,
  hasMemoryReadWriteScopes,
  isAccountAgentID,
  MAX_LINKED_ACCOUNTS,
  oauthClientDisplayName,
  orgScopeNarrowedTo,
  skipsConsent,
  urlClientHosts,
  usesAgentConnection,
} from "@/lib/oauthConsent"
export {
  CONSENT_DURATION,
  skipsConsent,
  urlClientHosts,
  oauthClientDisplayName,
  consentScopeLabel,
  consentScopeLine,
  grantedConsentScopes,
  orgScopeNarrowedTo,
  consentScopes,
  isAccountAgentID,
  usesAgentConnection,
  MAX_LINKED_ACCOUNTS,
  consentCanLinkAccounts,
  buildConsentRequest,
} from "@/lib/oauthConsent"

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
    required_connectors?: string
    optional_connectors?: string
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
  // that is not a registered app (a client-metadata URL, DCR) has only the
  // name it registered or publishes in its metadata document.
  const profileQuery = useQuery(() => ({
    queryKey: ["consent-profile", clientId(), apiBase() ?? ""],
    queryFn: () => getConsentProfile(clientId(), apiBase()),
    enabled: !!clientId(),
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
  const retiredPartner = () => isRetiredPartnerRequest(scope(), resource())

  // Direct links can contain repeated providers. One provider means one
  // decision. Required always wins over optional.
  const requestedProviders = (field?: string | string[]) => [
    ...new Set(
      (Array.isArray(field) ? field : [field ?? ""])
        .flatMap((value) => value.split(","))
        .map((provider) => provider.trim())
        .filter(Boolean)
    ),
  ]
  const required = createMemo(() =>
    requestedProviders(searchParams.required_connectors)
  )
  const optional = createMemo(() =>
    requestedProviders(searchParams.optional_connectors).filter(
      (provider) => !required().includes(provider)
    )
  )
  const providers = createMemo(() => [...required(), ...optional()])
  const connectorRequest = () => ({
    required_connectors: required().join(",") || undefined,
    optional_connectors: optional().join(",") || undefined,
  })
  const hasConnectorRequest = () => providers().length > 0
  const sharing = () =>
    hasConnectorRequest() &&
    signInOnly() &&
    !partnerConsent() &&
    scope().split(/\s+/).includes("openid") &&
    providers().every(
      (provider) =>
        provider === "google_analytics" || provider === "google_search_console"
    )
  // Agent and partner grants are a separate audience. Never silently
  // downgrade a required report to a normal sign-in.
  const incompatibleReportRequest = () => required().length > 0 && !sharing()
  // Whether this account may sign in to the app at all, is signing in from
  // outside the organization that owns it, or skips consent because that
  // organization trusts the app. Re-keyed on the account so a switch asks again.
  const contextQuery = useQuery(() => ({
    queryKey: [
      "oauth-consent-context",
      clientId(),
      user()?.uid ?? "",
      apiBase() ?? "",
      connectorRequest(),
    ],
    queryFn: () =>
      sharing()
        ? getConsentContext(clientId(), apiBase(), connectorRequest())
        : getConsentContext(clientId(), apiBase()),
    // Asked for a client-metadata URL too, but only for its chat apps: such a
    // client is never an app, so everything else it says is ignored below.
    enabled: !!user()?.uid && !!clientId(),
    staleTime: 0,
    retry: false,
  }))
  const consentContext = () =>
    contextQuery.isSuccess && !/^https?:\/\//i.test(clientId())
      ? contextQuery.data
      : null
  // Connected chats (DITTO-2804): whether chats:read may be offered, and the
  // person's chat apps, for any MCP connector including a metadata URL.
  const chatContext = () => (contextQuery.isSuccess ? contextQuery.data : null)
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
  const trustedSkip = () =>
    !hasConnectorRequest() && skipsConsent(consentContext(), scope())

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
      {
        id: MAIN_AGENT_ID,
        name: mainAgentVisibleName(main?.name, t(msg("Ditto"))),
      },
      ...rows.filter(
        (agent) => agent.id !== MAIN_AGENT_ID && isAttachableAgent(agent)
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
  // Chat apps ticked under chats:read: nothing until the person chooses.
  const [pickedChatApps, setPickedChatApps] = createSignal<string[]>([])
  const [chatAppsChanged, setChatAppsChanged] = createSignal(false)
  // Optional access is one account holder's consent: switching the acting
  // account starts over rather than carrying a tick or a cap to the next one.
  createEffect(
    () => user()?.uid,
    () => {
      setConfirmedOptIns([])
      setPickedChatApps([])
      setChatAppsChanged(false)
      setSpendingEnabled(false)
      setDailySpendTokens(DEFAULT_DAILY_SPEND_TOKENS)
    },
    { defer: true }
  )

  // Connection fields: name defaults to the client. A connection lasts until
  // it is revoked (DITTO-2489); a plain sign-in keeps its 30-day grant.
  const [connection, setConnection] = createSignal<AgentConnectionValue>(
    defaultAgentConnectionValue({
      duration: usesAgentConnection(searchParams.scope ?? "")
        ? CONSENT_DURATION
        : "1mo",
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
    // Partner guidance reads it too, for its lifetime copy (it offers no
    // CRM boxes: offeredOptIns is empty for partner consent).
    enabled: () => usesAgentConnection(scope()) || partnerConsent(),
    retry: 1,
    // Read once: a failed refetch on focus would drop isSuccess and silently
    // retract a CRM box the person already ticked.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })
  // The same answer says whether a connection approved now lasts until it is
  // disconnected (oauth_connections_until_revoked); until the backend says
  // so, the screen promises no more than 30 days.
  const partnerProgram = () =>
    consentFeatures.isSuccess &&
    queryData(consentFeatures)?.features?.partner_program === true
  const offeredOptIns = () =>
    partnerConsent() ? [] : offeredOptInScopes(scope(), partnerProgram())
  const chatAppsOffered = () =>
    !partnerConsent() &&
    offersChatApps(scope(), chatContext()?.chatsEnabled === true)
  const chatApps = () => chatContext()?.chatApps ?? []
  // Only apps still offered and available are sent, each with the binding
  // the screen showed; with none, chats:read is not asked for at all.
  const chatPicks = () =>
    chatAppsOffered() ? picksFor(chatApps(), pickedChatApps()) : []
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
  const [checkedAccounts, setCheckedAccounts] = createSignal<string[]>([])
  // A different request or acting user needs a fresh decision.
  createEffect(
    () => [
      clientId(),
      user()?.uid,
      codeChallenge(),
      redirectUri(),
      state(),
      nonce(),
      scope(),
      apiBase(),
      providers(),
    ],
    () => {
      setCheckedAccounts([])
    },
    { defer: true }
  )
  // The server binds each choice to a provider and account. A repeated
  // handle is ambiguous, so do not offer either copy.
  const uniqueChoices = createMemo(() => {
    const choices = consentContext()?.connectorChoices ?? []
    const counts = new Map<string, number>()
    for (const { choice } of choices)
      counts.set(choice, (counts.get(choice) ?? 0) + 1)
    return choices.filter((c) => c.choice && counts.get(c.choice) === 1)
  })
  const offeredAccounts = (provider: string) =>
    sharing() && consentContext()?.allowed && consentContext()?.isApp
      ? uniqueChoices().filter((c) => c.provider === provider)
      : []
  const selectedAccounts = () =>
    providers()
      .flatMap((provider) => offeredAccounts(provider).map((c) => c.choice))
      .filter((choice) => checkedAccounts().includes(choice))
  const missingProvider = () =>
    sharing() &&
    !contextLoading() &&
    required().some((provider) => offeredAccounts(provider).length === 0)
  const connectorReady = () =>
    !incompatibleReportRequest() &&
    required().every((provider) =>
      offeredAccounts(provider).some((account) =>
        checkedAccounts().includes(account.choice)
      )
    )
  const selectionReady = () => connectorReady() && agentReady()
  const agentReady = () =>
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
      // The duration is fixed here, whatever the form last held, so a scope
      // change while mounted cannot submit a stale one: a sign-in renews its
      // own tokens on the 30-day grant, and a connection (or partner
      // guidance) lasts until it is revoked (DITTO-2489).
      signInOnly() && !partnerConsent()
        ? { ...connection(), duration: "1mo" }
        : { ...connection(), duration: CONSENT_DURATION },
      spendingEnabled(),
      dailySpendTokens(),
      creatingAgent() ? undefined : selectedAgentIds(),
      automaticRouting(),
      confirmedOptIns().filter((s) => offeredOptIns().includes(s)),
      chatPicks()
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
    const original = request()
    const body =
      original && sharing()
        ? {
            ...original,
            ...connectorRequest(),
            connector_choices: selectedAccounts(),
          }
        : original
    const actingUser = user()
    if (
      retiredPartner() ||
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
      // Keep valid choices on transient failures. A changed identity
      // produces a different opaque handle and will no longer be submitted.
      if (sharing()) void contextQuery.refetch()
      // A chat app was disconnected or reconnected as another account since
      // the screen showed it: reload the list and let the person pick again.
      if (getErrorCode(result.err) === CHAT_SELECTION_CHANGED) {
        setPickedChatApps([])
        setChatAppsChanged(true)
        setConsentState("idle")
        void contextQuery.refetch()
        return
      }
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
      skip: !retiredPartner() && trustedSkip(),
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
    !retiredPartner() &&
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
              when={retiredPartner()}
              fallback={
                <Show
                  when={profile() || signInOnly()}
                  fallback={<T>Authorize application</T>}
                >
                  <T>
                    Sign in to <Var>{appName()}</Var> with Ditto
                  </T>
                </Show>
              }
            >
              <T>Ditto Partners has moved</T>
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
          <Show when={retiredPartner()}>
            <p class="mt-2 text-sm text-muted-foreground" role="status">
              <T>
                Reconnect the regular Ditto connector in your AI app using the
                server URL below, then review and approve a new connection.
                Existing partner permissions cannot be transferred
                automatically.
              </T>
            </p>
            <code class="mt-2 block break-all text-sm">
              {getMCPURLForAPIBaseURL(apiBase() ?? getAPIBaseURL())}
            </code>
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
          <Show when={profile()?.verified === true}>
            <div
              class="mt-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300"
              data-testid="oauth-app-verified-badge"
            >
              <ShieldCheck class="h-3.5 w-3.5" aria-hidden="true" />
              <T>Verified by Ditto</T>
            </div>
          </Show>
          <Show
            when={
              !retiredPartner() &&
              hasValidParams() &&
              profile()?.verified !== true
            }
          >
            <div
              class="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-left text-xs text-amber-900 dark:text-amber-200"
              data-testid="oauth-app-unverified-notice"
              role="note"
            >
              <TriangleAlert
                class="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              <div>
                <p class="font-medium">
                  <T>Unverified app</T>
                </p>
                <p class="mt-0.5 text-amber-800/90 dark:text-amber-200/80 [overflow-wrap:anywhere]">
                  <T>
                    Ditto has not verified this developer app. Access will be
                    delivered to{" "}
                    <Var>
                      {classifyRedirectOrigin(redirectUri())?.origin ??
                        redirectUri()}
                    </Var>
                    .
                  </T>
                </p>
              </div>
            </div>
          </Show>
          <Show when={classifyRedirectOrigin(redirectUri())?.isDeviceCallback}>
            <div
              class="mt-2 flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-2.5 text-left text-xs text-muted-foreground"
              data-testid="oauth-device-callback-notice"
              role="note"
            >
              <TriangleAlert
                class="mt-0.5 h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              <p class="[overflow-wrap:anywhere]">
                <T>
                  This connection returns to an app on your device (
                  <Var>
                    {classifyRedirectOrigin(redirectUri())?.origin ??
                      redirectUri()}
                  </Var>
                  ). Only continue if you launched this app yourself.
                </T>
              </p>
            </div>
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
                  <Show
                    when={
                      !retiredPartner() && canLinkAccounts() && !accessDenied()
                    }
                  >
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
                        !retiredPartner() &&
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
                        !retiredPartner() &&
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
                    <Show
                      when={!retiredPartner() && offeredOptIns().length > 0}
                    >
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
                      when={!retiredPartner() && incompatibleReportRequest()}
                    >
                      <p role="alert" class="text-sm text-destructive">
                        <T>
                          This request cannot share reports. Cancel and ask the
                          app to request access separately through Sign in with
                          Ditto.
                        </T>
                      </p>
                    </Show>
                    <Show
                      when={!retiredPartner() && sharing() && !contextLoading()}
                    >
                      <section class="space-y-3 rounded-lg border border-border p-4">
                        <h3 class="text-sm font-medium">
                          <T>Share reports from your accounts</T>
                        </h3>
                        <p class="text-sm text-muted-foreground">
                          <T>
                            For up to 30 days this app can read reports across
                            all sites and properties available to the accounts
                            you select. It can share reports with agents you
                            authorize in the app. It can't change data or see
                            your Google credentials. Each report request the app
                            sends to Google uses your personal Ditto credits,
                            even if the report fails. Revoke access any time in
                            Settings → Agents.
                          </T>
                        </p>
                        <For each={providers()}>
                          {(provider) => (
                            <fieldset disabled={busy()} class="space-y-1">
                              <legend class="flex flex-wrap items-center gap-2 text-sm font-medium">
                                <Show
                                  when={provider === "google_analytics"}
                                  fallback={
                                    <T>Search Console · daily performance</T>
                                  }
                                >
                                  <T>Google Analytics · event counts</T>
                                </Show>
                                <span class="text-xs text-muted-foreground">
                                  <Show
                                    when={required().includes(provider)}
                                    fallback={<T>Optional</T>}
                                  >
                                    <T>Required</T>
                                  </Show>
                                </span>
                              </legend>
                              <For
                                each={offeredAccounts(provider)}
                                fallback={
                                  <p class="text-xs text-muted-foreground">
                                    <T>
                                      No eligible accounts available for this
                                      app.
                                    </T>
                                  </p>
                                }
                              >
                                {(account) => (
                                  <label class="flex min-h-11 cursor-pointer items-center gap-3 break-all text-sm">
                                    <input
                                      type="checkbox"
                                      class="h-4 w-4 shrink-0 accent-primary"
                                      checked={checkedAccounts().includes(
                                        account.choice
                                      )}
                                      onChange={(e) =>
                                        setCheckedAccounts((prev) =>
                                          e.currentTarget.checked
                                            ? [...prev, account.choice]
                                            : prev.filter(
                                                (choice) =>
                                                  choice !== account.choice
                                              )
                                        )
                                      }
                                    />
                                    <bdi>{account.label}</bdi>
                                  </label>
                                )}
                              </For>
                            </fieldset>
                          )}
                        </For>
                        <Show when={missingProvider()}>
                          <p role="alert" class="text-sm text-destructive">
                            <T>
                              A required service is unavailable. Check that your
                              account is connected and the app has approval.
                              Retry or cancel this sign-in.
                            </T>
                          </p>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy() || contextQuery.isFetching}
                            onClick={() => void contextQuery.refetch()}
                          >
                            <T>Retry accounts</T>
                          </Button>
                        </Show>
                        <Show when={!missingProvider() && !connectorReady()}>
                          <p class="text-xs">
                            <T>
                              Select at least one account for each required
                              service to continue.
                            </T>
                          </p>
                        </Show>
                      </section>
                    </Show>
                    <Show when={!retiredPartner() && chatAppsOffered()}>
                      <fieldset
                        class="space-y-2 rounded-lg border border-border p-3"
                        disabled={busy()}
                        aria-describedby="oauth-chat-apps-description"
                        data-testid="oauth-chat-apps-group"
                      >
                        <legend class="px-1 text-sm font-medium">
                          <T>Chat apps</T>
                        </legend>
                        <p class="text-sm">
                          {consentScopeLine("chats:read", t)}
                        </p>
                        <p
                          id="oauth-chat-apps-description"
                          class="text-xs leading-relaxed text-muted-foreground"
                        >
                          <T>
                            Off unless you choose apps. This app can read
                            messages only in the apps you tick and can't send
                            them. Apps you connect later are not added; change
                            this any time in Settings → Agents.
                          </T>
                        </p>
                        <Show when={chatAppsChanged()}>
                          <p role="alert" class="text-xs text-destructive">
                            <T>
                              Your chat apps changed since this page loaded.
                              Choose them again.
                            </T>
                          </p>
                        </Show>
                        <ChatAppPicker
                          idPrefix="oauth"
                          choices={chatApps()}
                          selected={pickedChatApps()}
                          onChange={(ids) => {
                            setChatAppsChanged(false)
                            setPickedChatApps(ids)
                          }}
                          disabled={busy()}
                        />
                      </fieldset>
                    </Show>
                    <Show
                      when={
                        !retiredPartner() &&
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
                      when={
                        !retiredPartner() &&
                        usesAgentConnection(scope()) &&
                        !automaticRouting()
                      }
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
                    <Show
                      when={
                        !retiredPartner() && (!signInOnly() || partnerConsent())
                      }
                    >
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
                          hideDuration
                          namePlaceholder={appName()}
                          disabled={busy()}
                          class="[&_button]:min-h-11 [&_input]:min-h-11"
                        />
                      </fieldset>
                    </Show>
                    <Show when={!retiredPartner() && !sharing()}>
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
                              {/* Partner guidance asks for no expiry too
                                (DITTO-2489); say what the backend stores. */}
                              <Show
                                when={
                                  consentFeatures.isSuccess &&
                                  connectionLastsUntilRevoked(
                                    queryData(consentFeatures)?.features
                                  )
                                }
                                fallback={
                                  <T>
                                    This access lasts up to 30 days unless you
                                    revoke it sooner; connect again after that.
                                    Ditto uses access tokens that last an hour
                                    and renews them meanwhile. You can revoke it
                                    any time from Settings → Agents.
                                  </T>
                                }
                              >
                                <T>
                                  This access stays until you revoke it. Ditto
                                  uses access tokens that last an hour and
                                  renews them meanwhile. You can revoke it any
                                  time from Settings → Agents.
                                </T>
                              </Show>
                            </Show>
                          }
                        >
                          <Show
                            when={
                              consentFeatures.isSuccess &&
                              connectionLastsUntilRevoked(
                                queryData(consentFeatures)?.features
                              )
                            }
                            fallback={
                              <T>
                                This connection lasts up to 30 days unless you
                                disconnect it sooner; reconnect it after that.
                                Ditto uses access tokens that last an hour and
                                renews them while it stays connected. You can
                                rename, move or revoke it any time from Settings
                                → Agents.
                              </T>
                            }
                          >
                            <T>
                              This connection stays until you disconnect it.
                              Ditto uses access tokens that last an hour and
                              renews them while it stays connected. You can
                              rename, move or revoke it any time from Settings →
                              Agents.
                            </T>
                          </Show>
                        </Show>
                      </p>
                    </Show>
                    <div class="flex gap-3">
                      <Show when={!incompatibleReportRequest()}>
                        <Button
                          class="flex-1 min-h-11"
                          onClick={handleAllow}
                          disabled={
                            retiredPartner() ||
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
                      </Show>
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
