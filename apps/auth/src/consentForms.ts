import type { OAuthAuthorizeRequest } from "@/api/oauth"
import {
  defaultAgentConnectionValue,
  isAttachableAgent,
  MAIN_AGENT_ID,
  NEW_AGENT_ID,
} from "@/lib/agentConnectionValue"
import {
  SESSION_COOLDOWNS,
  type SessionCooldown,
} from "@/lib/connectionDuration"
import {
  buildConsentRequest,
  CONSENT_DURATION,
  consentCanLinkAccounts,
  hasMemoryReadWriteScopes,
  MAX_LINKED_ACCOUNTS,
  usesAgentConnection,
} from "@/lib/oauthConsent"
import { offeredOptInScopes, offersChatApps } from "@/lib/oauthOptInScopes"
import type { ChatAppPick } from "@/api/mcpChatApps"
import {
  DEFAULT_DAILY_SPEND_TOKENS,
  MAX_DAILY_SPEND_TOKENS,
  requestsSpending,
  TOKENS_PER_USD,
} from "@/lib/oauthSpendingConsent"
import {
  isPartnerGuideScope,
  isRetiredPartnerRequest,
} from "@/lib/partnerOAuth"
import type { AuthPageData } from "./contracts"

/** These decisions depend on server-loaded data, never hidden form fields. */
export function oauthFormCapabilities(page: AuthPageData) {
  const oauth = page.oauth
  const params = oauth?.params ?? {}
  const scope = params.scope ?? ""
  const urlClient = /^https?:\/\//i.test(params.client_id ?? "")
  const bareClient = urlClient || oauth?.context?.isApp === false
  const contextReady =
    !!oauth && !oauth.contextFailed && (urlClient || oauth.context !== null)
  const automaticRouting =
    contextReady &&
    bareClient &&
    hasMemoryReadWriteScopes(scope) &&
    usesAgentConnection(scope)
  const partnerConsent = isPartnerGuideScope(scope)
  const required = params.required_connectors?.split(",") ?? []
  const providers = [
    ...required,
    ...(params.optional_connectors?.split(",") ?? []),
  ]
  const accountOptions = oauth?.context?.connectorChoices ?? []
  const canShare =
    !partnerConsent &&
    !usesAgentConnection(scope) &&
    scope.split(/\s+/).includes("openid") &&
    oauth?.context?.allowed &&
    oauth.context.isApp &&
    !urlClient
  const reports = providers.map((provider) => ({
    provider,
    required: required.includes(provider),
    accounts: canShare
      ? accountOptions.filter(
          (option) =>
            option.provider === provider &&
            !!option.choice &&
            accountOptions.filter((other) => other.choice === option.choice)
              .length === 1
        )
      : [],
  }))
  // Match the authorization endpoint. Duplicate providers are invalid
  // even across required and optional fields. Never repair a malformed
  // authorization request into a broader or weaker one.
  const invalidReports =
    (required.length > 0 && !canShare) ||
    new Set(providers).size !== providers.length ||
    providers.some(
      (p) => p !== "google_analytics" && p !== "google_search_console"
    )
  return {
    reports,
    canShare,
    invalidReports,
    scope,
    bareClient,
    contextReady,
    automaticRouting,
    partnerConsent,
    retiredPartner: isRetiredPartnerRequest(scope, params.resource),
    usesAgents: usesAgentConnection(scope),
    accessDenied:
      oauth?.context?.isApp === true && oauth.context.allowed === false,
    offeredOptIns: partnerConsent
      ? []
      : offeredOptInScopes(
          scope,
          oauth?.features?.features?.partner_program === true
        ),
    chatAppsOffered:
      !partnerConsent &&
      offersChatApps(scope, oauth?.chatContext?.chatsEnabled === true),
    chatApps: oauth?.chatContext?.chatApps ?? [],
  }
}

/** A chat app as the form carries it: its id and the binding shown. */
export function chatAppFormValue(pick: ChatAppPick): string {
  return `${pick.connection_id}:${pick.account_binding}`
}

/**
 * The chat apps the person ticked, each with the binding the page showed.
 * "Select all" (`chat_all`) means every app the page listed as available
 * (`chat_shown`), not whatever is connected by the time the form is posted.
 * Only apps this account still has are accepted; the backend re-checks every
 * binding and refuses one that changed. Null for a malformed form.
 */
export function parseChatAppPicks(
  form: FormData,
  page: AuthPageData
): ChatAppPick[] | null {
  const capability = oauthFormCapabilities(page)
  const ticked = strings(form, "chat_connection")
  const shown = strings(form, "chat_shown")
  const all = scalar(form, "chat_all")
  if (!ticked || !shown || all === null || (all !== "" && all !== "yes"))
    return null
  if (!capability.chatAppsOffered) return []
  const values = all === "yes" ? shown : ticked
  const picks: ChatAppPick[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const [id, binding, ...rest] = value.split(":")
    if (
      rest.length > 0 ||
      !id ||
      !/^[0-9a-f]{64}$/.test(binding ?? "") ||
      seen.has(id) ||
      !capability.chatApps.some((c) => c.connection_id === id)
    )
      return null
    seen.add(id)
    picks.push({ connection_id: id, account_binding: binding })
  }
  return picks
}

function scalar(form: FormData, name: string, fallback = ""): string | null {
  const values = form.getAll(name)
  if (values.length === 0) return fallback
  return values.length === 1 && typeof values[0] === "string" ? values[0] : null
}

function strings(form: FormData, name: string): string[] | null {
  const values = form.getAll(name)
  if (values.some((value) => typeof value !== "string")) return null
  return values as string[]
}

/** Parse decimal USD into integer tokens without floating-point rounding. */
export function consentSpendTokens(value: string): number | null {
  const match = /^(0|[1-9]\d{0,3})(?:\.(\d{1,9}))?$/.exec(value.trim())
  if (!match) return null
  const tokens =
    Number(match[1]) * TOKENS_PER_USD + Number((match[2] ?? "").padEnd(9, "0"))
  return Number.isSafeInteger(tokens) &&
    tokens > 0 &&
    tokens <= MAX_DAILY_SPEND_TOKENS
    ? tokens
    : null
}

export function validOAuthFormParams(page: AuthPageData): boolean {
  const params = page.oauth?.params
  return (
    !!params?.client_id &&
    !!params.redirect_uri &&
    !!params.state &&
    !!params.code_challenge &&
    params.code_challenge_method === "S256" &&
    params.response_type === "code"
  )
}

/** Accounts remain independently authorized by the server before linking. */
export function selectedLinkAccountIDs(
  form: FormData,
  page: AuthPageData,
  approvedScope: string
): string[] | null {
  const selected = strings(form, "link_account")
  if (
    !selected ||
    new Set(selected).size !== selected.length ||
    selected.length > MAX_LINKED_ACCOUNTS
  )
    return null
  if (selected.length === 0) return []
  const capability = oauthFormCapabilities(page)
  if (
    !consentCanLinkAccounts(
      approvedScope,
      capability.bareClient && page.oauth?.context?.canLinkAccounts !== false
    )
  )
    return null
  const accounts = page.session?.accounts ?? []
  return selected.every(
    (id) =>
      id !== page.session?.userID &&
      accounts.some((account) => account.userID === id)
  )
    ? selected
    : null
}

/**
 * Form choices only narrow the server-loaded request. The Go endpoint still
 * checks the client, scope, audience, account, redirect and PKCE binding.
 */
export function parseOAuthConsentForm(
  form: FormData,
  page: AuthPageData
): OAuthAuthorizeRequest | null {
  if (!page.session?.canAccess || !validOAuthFormParams(page) || !page.oauth)
    return null
  const capability = oauthFormCapabilities(page)
  if (
    capability.retiredPartner ||
    !capability.contextReady ||
    capability.accessDenied
  )
    return null
  const params = page.oauth.params
  // Recompute offerings from the authenticated server context on every
  // submission, including terms acceptance. Never trust a posted provider.
  const accounts = strings(form, "connector_choice")
  const offered = new Set(
    capability.reports.flatMap((group) =>
      group.accounts.map((account) => account.choice)
    )
  )
  if (
    capability.invalidReports ||
    !accounts ||
    accounts.length > 20 ||
    new Set(accounts).size !== accounts.length ||
    accounts.some((id) => !offered.has(id)) ||
    capability.reports.some(
      (group) =>
        group.required &&
        !group.accounts.some((account) => accounts.includes(account.choice))
    )
  )
    return null
  const name = scalar(form, "connection_name")
  const cooldown = scalar(form, "session_cooldown_seconds", "600")
  const mode = scalar(form, "agent_mode", "existing")
  const newName = scalar(form, "new_agent_name")
  const selected = strings(form, "agent_ids")
  const writer = scalar(form, "agent_id", MAIN_AGENT_ID)
  const optIns = strings(form, "confirmed_scope")
  const spending = scalar(form, "spending_enabled")
  const chatPicks = parseChatAppPicks(form, page)
  if (
    name === null ||
    name.length > 200 ||
    newName === null ||
    newName.length > 120 ||
    !cooldown ||
    !(SESSION_COOLDOWNS as readonly number[]).includes(Number(cooldown)) ||
    !mode ||
    !["existing", "new"].includes(mode) ||
    !selected ||
    !writer ||
    !optIns ||
    !chatPicks ||
    new Set(optIns).size !== optIns.length ||
    optIns.some((scope) => !capability.offeredOptIns.includes(scope)) ||
    (spending !== "" && spending !== "yes")
  )
    return null

  const withAgents = capability.usesAgents && !capability.automaticRouting
  const creating = withAgents && mode === "new"
  if (withAgents && !creating) {
    if (
      page.oauth.agentsFailed ||
      selected.length === 0 ||
      selected.length > 200 ||
      new Set(selected).size !== selected.length
    )
      return null
    const available = new Set([
      MAIN_AGENT_ID,
      ...page.oauth.agents.filter(isAttachableAgent).map((agent) => agent.id),
    ])
    if (selected.some((id) => !available.has(id))) return null
  }
  let dailyTokens = DEFAULT_DAILY_SPEND_TOKENS
  if (requestsSpending(capability.scope) && spending === "yes") {
    const amount = scalar(form, "daily_spend_usd")
    const parsed = amount === null ? null : consentSpendTokens(amount)
    if (parsed === null) return null
    dailyTokens = parsed
  }
  const connection = defaultAgentConnectionValue({
    name,
    // No picker (DITTO-2489): a connection or partner guidance lasts until
    // it is revoked; a plain sign-in keeps its 30-day grant. A posted
    // connection_duration (an older cached page) is ignored, not trusted.
    duration:
      !capability.usesAgents && !capability.partnerConsent
        ? "1mo"
        : CONSENT_DURATION,
    cooldownSeconds: Number(cooldown) as SessionCooldown,
    agentId: creating
      ? NEW_AGENT_ID
      : selected.length === 1
        ? selected[0]
        : writer,
    newAgentName: newName,
  })
  const request = buildConsentRequest(
    {
      client_id: params.client_id,
      redirect_uri: params.redirect_uri,
      code_challenge: params.code_challenge,
      code_challenge_method: params.code_challenge_method,
      response_type: params.response_type,
      state: params.state,
      scope: params.scope || undefined,
      resource: params.resource || undefined,
      nonce: params.nonce || undefined,
    },
    connection,
    spending === "yes",
    dailyTokens,
    creating ? undefined : selected,
    capability.automaticRouting,
    optIns,
    chatPicks
  )
  if (!request) return null
  const links = selectedLinkAccountIDs(form, page, request.scope ?? "")
  if (links === null) return null
  if (capability.canShare && capability.reports.length) {
    if (links.length) return null
    return {
      ...request,
      required_connectors: params.required_connectors || undefined,
      optional_connectors: params.optional_connectors || undefined,
      connector_choices: accounts,
    }
  }
  return links.length > 0
    ? { ...request, link_accounts: links.length }
    : request
}

export function parseAppConsentForm(
  form: FormData,
  page: AuthPageData
): string[] | null {
  const request = page.appConsent
  if (!page.session?.canAccess || !request || request.status !== "pending")
    return null
  const selected = strings(form, "approved_scope")
  return selected &&
    new Set(selected).size === selected.length &&
    selected.every((scope) => request.requestedScopes.includes(scope))
    ? selected
    : null
}

/** Group key for a CLI device permission, falling back to its id prefix. */
export function devicePermissionGroupID(entry: {
  id: string
  group?: string
}): string {
  const explicit = entry.group?.trim().toLowerCase()
  if (explicit) return explicit
  const colon = entry.id.indexOf(":")
  return colon > 0 ? entry.id.slice(0, colon).toLowerCase() : "other"
}

/**
 * The extra permissions a CLI sign-in may carry: exactly the ticked boxes
 * (plus any group whose "Allow all" checkbox was ticked for no-JS submission),
 * each one the CLI asked for, deduplicated in catalog order (DITTO-3976,
 * DITTO-4008). The backend refuses anything else too (`device_permissions_invalid`).
 */
export function parseDevicePermissionsForm(
  form: FormData,
  page: AuthPageData
): string[] | null {
  const device = page.device?.context
  if (!page.session?.canAccess || !device || device.status !== "pending")
    return null
  const requested = new Set(device.permissions.map((entry) => entry.id))
  const requestedGroups = new Set(
    device.permissions.map((entry) => devicePermissionGroupID(entry))
  )
  const selected = strings(form, "permission")
  const allGroups = strings(form, "permission_group_all")
  if (
    !selected ||
    !allGroups ||
    new Set(selected).size !== selected.length ||
    new Set(allGroups).size !== allGroups.length ||
    selected.some((id) => !requested.has(id)) ||
    allGroups.some((group) => !requestedGroups.has(group))
  )
    return null
  const picked = new Set(selected)
  if (allGroups.length > 0) {
    const allowedGroups = new Set(allGroups)
    for (const entry of device.permissions) {
      if (allowedGroups.has(devicePermissionGroupID(entry)))
        picked.add(entry.id)
    }
  }
  return device.permissions
    .map((entry) => entry.id)
    .filter((id) => picked.has(id))
}
