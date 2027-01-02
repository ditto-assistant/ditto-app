import { z } from "zod"
import type { User } from "firebase/auth"
import {
  ChatAppChoiceSchema,
  type ChatAppPick,
  ChatAppSelectedSchema,
} from "@/api/mcpChatApps"
import { trustedLinkAPIBaseURL } from "@/lib/apiBase"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

export const OAuthAuthorizeResponseSchema = z.object({
  redirect_url: z.string(),
  /** One pending link per extra account the consent asked to connect. */
  account_links: z.array(z.object({ user_code: z.string() })).optional(),
})

type OAuthAuthorizeResponse = z.infer<typeof OAuthAuthorizeResponseSchema>

export type ConnectorRequest = {
  required_connectors?: string
  optional_connectors?: string
}

export type OAuthAuthorizeRequest = ConnectorRequest & {
  connector_choices?: string[]
  /** A bounded authorization (1 hour to 30 days). Never sent with never_expires. */
  authorization_duration_seconds?: number
  /**
   * The authorization lasts until it is revoked (DITTO-2489). Access tokens
   * still last an hour; only the refresh authorization has no end date.
   */
  authorization_never_expires?: boolean
  client_id: string
  redirect_uri: string
  code_challenge: string
  code_challenge_method: string
  response_type: string
  scope?: string
  /**
   * RFC 8707 resource indicator from the authorize request. Bound to the code
   * at consent; the token exchange must name the same resource, so dropping
   * it here makes every non-MCP client fail with invalid_grant.
   */
  resource?: string
  state: string
  /** Daily spending cap in Ditto tokens; required when credits:spend is approved. */
  spend_limit_tokens?: number
  /** Opt-in scopes (partner CRM) the person ticked; any other is dropped. */
  confirmed_scopes?: string[]
  /** OIDC nonce — bound to the auth code and echoed into the id_token. */
  nonce?: string
  /** Display name for this connection (stateful MCP OAuth grant). */
  connection_name?: string
  /** Chat agent the connection writes into; mutually exclusive with new_agent_name. */
  agent_id?: string
  /** Selected agents; must include agent_id, the sole destination for new activity. */
  agent_ids?: string[]
  /** Create a new agent with this name and attach the connection to it. */
  new_agent_name?: string
  /** Implicit-session cooldown for tool activity, in seconds. */
  session_cooldown_seconds?: number
  /**
   * How many of the person's other signed-in accounts this MCP connection
   * should also reach. The response carries one link code per account, which
   * the consent page approves as that account (approveAccountLink).
   */
  link_accounts?: number
  /**
   * The chat apps ticked under chats:read, each with the account_binding the
   * screen showed. chats:read is granted only with at least one; a pick whose
   * app changed meanwhile fails with mcp_chat_selection_changed.
   */
  chat_connections?: ChatAppPick[]
}

/** One inbound MCP OAuth grant (a Claude Desktop / Cursor connection). */
export const OAuthGrantSchema = z.object({
  connectorAccounts: z
    .array(z.object({ provider: z.string(), id: z.string() }))
    .optional(),
  id: z.string(),
  clientId: z.string().default(""),
  name: z.string().default(""),
  agentId: z.string().nullable().default(null),
  agentIds: z.array(z.string()).default([]),
  scope: z.string().default(""),
  spendLimitTokens: z.number().optional(),
  spentTokens: z.number().optional(),
  spendPeriod: z.literal("daily").optional(),
  authorizationExpiresAt: z.coerce.date().nullable().default(null),
  createdAt: z.coerce.date(),
  lastUsedAt: z.coerce.date().nullable().default(null),
  revokedAt: z.coerce.date().nullable().default(null),
  /** Chat apps this connection may read (needs chats:read). */
  chatConnections: z
    .array(ChatAppSelectedSchema)
    .nullish()
    .transform((value) => value ?? []),
})
export type OAuthGrant = z.infer<typeof OAuthGrantSchema>

export const OAuthGrantsResponseSchema = z.object({
  grants: z.array(OAuthGrantSchema).default([]),
})

export interface UpdateOAuthGrantInput {
  name?: string
  agentId?: string | null
  /** Replaces the chat apps this connection may read; [] removes them all. */
  chatConnections?: ChatAppPick[]
}

/**
 * What the consent screen may show about a registered app: its name, icon,
 * links, the app's own reason per requested scope, and the Router endpoints
 * it exposes. Public (no auth); GET /api/v5/consent-profile/{app_id}.
 */
export const ConsentProfileSchema = z.object({
  appID: z.string(),
  name: z.string().default(""),
  iconUrl: z.string().optional(),
  description: z.string().optional(),
  landingURL: z.string().optional(),
  appURL: z.string().optional(),
  ownerName: z.string().optional(),
  appTrustTier: z.string().optional(),
  verified: z.boolean().optional(),
  enabled: z.boolean().default(true),
  rationale: z.record(z.string(), z.string()).default({}),
  endpoints: z
    .array(
      z.object({
        slug: z.string(),
        name: z.string(),
        model: z.string().optional(),
        billing: z.string().optional(),
      })
    )
    .default([]),
})
export type ConsentProfile = z.infer<typeof ConsentProfileSchema>

export interface RedirectOriginInfo {
  origin: string
  isDeviceCallback: boolean
}

/**
 * Classifies an OAuth redirect_uri for consent UI disclosure:
 * - Loopback HTTP(S) (`localhost`, `127.0.0.1`, `[::1]`) and custom native
 *   schemes (e.g. `omnisynth://callback`) are marked `isDeviceCallback: true`
 *   so the consent screen always shows a device-callback caution notice.
 */
export function classifyRedirectOrigin(
  redirectUri: string
): RedirectOriginInfo | null {
  const trimmed = redirectUri.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    const scheme = parsed.protocol.toLowerCase()
    if (scheme === "http:" || scheme === "https:") {
      const host = parsed.hostname.toLowerCase()
      const isLoopback =
        host === "localhost" ||
        host === "::1" ||
        host === "[::1]" ||
        host.startsWith("127.")
      return {
        origin: parsed.origin,
        isDeviceCallback: isLoopback,
      }
    }
    return {
      origin: parsed.host
        ? `${parsed.protocol}//${parsed.host}${parsed.pathname}`
        : `${parsed.protocol}${parsed.pathname}`,
      isDeviceCallback: true,
    }
  } catch {
    return null
  }
}

export async function getConsentProfile(
  clientId: string,
  apiBaseOverride?: string
): Promise<ConsentProfile | null> {
  const res = await fetchDittoAPI(
    consentAPIURL(
      `/api/v5/consent-profile/${encodeURIComponent(clientId)}`,
      apiBaseOverride
    ),
    ConsentProfileSchema
  )
  if (res.err) return null
  return res.ok ?? null
}

/**
 * How the consent screen should treat the signed-in account for a client:
 * outside the app's audience (`allowed` false), signing in from outside the
 * owning organization (`external`), or a member of an organization that
 * trusts the app (`trusted`), who skips consent. Advisory: the authorize call
 * re-checks all of it.
 */
export const ConsentContextSchema = z.object({
  connectorChoices: z
    .array(
      z.object({
        provider: z.string(),
        choice: z.string(),
        label: z.string(),
      })
    )
    .optional(),
  isApp: z.boolean().default(false),
  allowed: z.boolean().default(true),
  member: z.boolean().default(false),
  external: z.boolean().default(false),
  trusted: z.boolean().default(false),
  visibility: z.string().optional(),
  ownerName: z.string().optional(),
  // Whether the client may also connect other accounts: false for an app
  // signing someone in or an app id used as the client. Absent on older
  // backends, which still refuse those links themselves.
  canLinkAccounts: z.boolean().optional(),
  // Whether chats:read may be offered: an MCP connector on an account the
  // connected-chats rollout reaches. Absent on older backends: never offered.
  chatsEnabled: z.boolean().optional(),
  /** The person's chat apps for the "Chat apps" group under chats:read. */
  chatApps: z.array(ChatAppChoiceSchema).optional(),
})

export type ConsentContext = z.infer<typeof ConsentContextSchema>

export async function getConsentContext(
  clientId: string,
  apiBaseOverride?: string,
  connectors?: ConnectorRequest
): Promise<ConsentContext | null> {
  const query = new URLSearchParams()
  if (connectors?.required_connectors)
    query.set("required_connectors", connectors.required_connectors)
  if (connectors?.optional_connectors)
    query.set("optional_connectors", connectors.optional_connectors)
  const encoded = query.toString()
  const suffix = encoded ? "&" + encoded : ""
  const res = await fetchDittoAPI(
    consentAPIURL(
      `/api/v2/oauth/consent-context?client_id=${encodeURIComponent(clientId)}${suffix}`,
      apiBaseOverride
    ),
    ConsentContextSchema
  )
  // An older backend has no such route: behave as before rather than block.
  if (res.err) return null
  return res.ok ?? null
}

/**
 * Keep consent metadata, agent choices and authorization on the same backend.
 * The override comes from the consent link, so only a Ditto-operated API host
 * is honoured; anything else falls back to the app's own API.
 */
export function consentAPIURL(path: string, apiBaseOverride?: string): string {
  const base = trustedLinkAPIBaseURL(apiBaseOverride)
  return base ? `${base}${path}` : path
}

export { isNavigableOAuthRedirect } from "@/lib/oauthRedirect"

export function updateOAuthGrant(
  grantId: string,
  input: UpdateOAuthGrantInput
): Promise<Result<OAuthGrant>> {
  return fetchDittoAPI(
    `/api/v2/oauth/grants/${encodeURIComponent(grantId)}`,
    OAuthGrantSchema,
    { method: "PATCH", body: input }
  )
}

export function revokeConnectorAccount(
  accountId: string
): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `/api/v2/oauth/connector-accounts/${encodeURIComponent(accountId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export function revokeOAuthGrant(grantId: string): Promise<Result<unknown>> {
  return fetchDittoAPI(
    `/api/v2/oauth/grants/${encodeURIComponent(grantId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export function createOAuthAuthorize(
  req: OAuthAuthorizeRequest,
  /** Override API base URL (e.g. https://staging-api.heyditto.ai for staging consent) */
  apiBaseOverride?: string,
  actingUser?: User
): Promise<Result<OAuthAuthorizeResponse>> {
  const url = consentAPIURL("/api/v2/oauth/authorize", apiBaseOverride)
  return fetchDittoAPI(url, OAuthAuthorizeResponseSchema, {
    method: "POST",
    body: req,
    user: actingUser,
  })
}

/**
 * Approves one account link the consent opened, as the account to add: the
 * same approval the /device page sends for a link_account code.
 */
export function approveAccountLink(
  userCode: string,
  account: User,
  apiBaseOverride?: string
): Promise<Result<{ success: boolean }>> {
  return fetchDittoAPI(
    consentAPIURL("/api/v2/mcp/device-verify", apiBaseOverride),
    z.object({ success: z.boolean() }),
    {
      method: "POST",
      // The person ticked this account to link on the consent page.
      body: { user_code: userCode, confirmed_intent: "mcp_link" },
      user: account,
    }
  )
}

type OAuthDenyRequest = {
  client_id: string
  redirect_uri: string
  state: string
}

/**
 * Declines a consent request. The backend returns the access_denied redirect
 * only for a redirect_uri registered to the client; the page never builds it
 * from its own query string.
 */
export function denyOAuthAuthorize(
  req: OAuthDenyRequest,
  apiBaseOverride?: string
): Promise<Result<OAuthAuthorizeResponse>> {
  return fetchDittoAPI(
    consentAPIURL("/api/v2/oauth/deny", apiBaseOverride),
    OAuthAuthorizeResponseSchema,
    { method: "POST", body: req }
  )
}
