import { useNavigate, useSearchParams } from "@solidjs/router"
import { useQuery } from "@tanstack/solid-query"
import { CheckCircle, ShieldCheck } from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import {
  type ConnectionDuration,
  connectionDurationSeconds,
} from "@/api/chatAgents"
import {
  createOAuthAuthorize,
  getConsentProfile,
  type OAuthAuthorizeRequest,
} from "@/api/oauth"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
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
import { useAuth } from "@/hooks/useAuth"
import { useChatAgents } from "@/hooks/useChatAgents"
import { msg, T, useT, Var } from "@/i18n"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import {
  DEFAULT_DAILY_SPEND_TOKENS,
  requestsSpending,
  spendingConsentFields,
  TOKENS_PER_USD,
} from "@/lib/oauthSpendingConsent"
import { getErrorMessage } from "@/types/errors"

type ConsentState = "idle" | "authorizing" | "success" | "error"

/** The backend caps an authorization at 30 days, so `never` is not offered. */
export const CONSENT_DURATIONS: readonly ConnectionDuration[] = [
  "1h",
  "8h",
  "1d",
  "1w",
  "1mo",
]

/**
 * A redirect_uri whose scheme is not http(s) (e.g. cursor://, vscode://) hands off
 * to a native app without unloading this tab, so the page stays put. We must render
 * an explicit success screen for those; http(s) targets navigate away on their own.
 */
function isAppRedirect(redirectUri: string): boolean {
  return !/^https?:\/\//i.test(redirectUri.trim())
}

/** Returns a friendly display name for known client metadata URLs (e.g. Claude). */
export function oauthClientDisplayName(id: string): string {
  if (id.endsWith("mcp-oauth-client-metadata") || id.includes("claude.ai")) {
    return "Claude"
  }
  return id
}

/**
 * Plain-language label for a requested scope on the consent screen. The app's
 * own rationale (from its consent profile) is shown under it when present.
 */
export function consentScopeLabel(scope: string): string {
  switch (scope) {
    case "openid":
      return msg("Confirm who you are (your Ditto account id)")
    case "email":
      return msg("See your email address")
    case "profile":
      return msg("See your name and profile picture")
    case "credits:spend":
      return msg("Spend your Ditto credits (up to a daily limit you set)")
    case "memory:read":
    case "mcp:read":
      return msg("Read your memories")
    case "memory:write":
    case "mcp:write":
      return msg("Save and edit memories")
    case "memory:delete":
      return msg("Delete memories")
    case "memory:publish":
      return msg("Publish memories")
    case "offline_access":
      return msg("Stay connected while you're away")
    default:
      return scope
  }
}

/** Requested scopes in a stable, user-meaningful order. */
export function consentScopes(scope?: string): string[] {
  const order = [
    "openid",
    "email",
    "profile",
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

/** Identity and spending grants do not write into an agent. Empty scopes retain legacy MCP behavior. */
export function usesAgentConnection(scope?: string): boolean {
  const scopes = scope?.trim().split(/\s+/).filter(Boolean) ?? []
  return (
    scopes.length === 0 ||
    scopes.some(
      (value) =>
        !["openid", "profile", "email", "credits:spend"].includes(value)
    )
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
    state: string
    nonce?: string
  },
  connection: AgentConnectionValue,
  spendingEnabled = false,
  dailySpendTokens = DEFAULT_DAILY_SPEND_TOKENS
): OAuthAuthorizeRequest | null {
  const seconds = connectionDurationSeconds(connection.duration)
  const withAgent = usesAgentConnection(params.scope)
  if (seconds === null || (withAgent && !agentConnectionValueValid(connection)))
    return null
  const spending = spendingConsentFields(
    params.scope,
    spendingEnabled,
    dailySpendTokens
  )
  if (!spending) return null
  const target = withAgent ? agentTargetFor(connection) : undefined
  return {
    ...params,
    ...spending,
    authorization_duration_seconds: seconds,
    connection_name: connection.name.trim() || undefined,
    ...(target
      ? {
          agent_id: target.agentId,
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
    _api_base?: string
  }>()
  const { user, isLoading } = useAuth()
  const [consentState, setConsentState] = createSignal<ConsentState>("idle")
  const [errorMessage, setErrorMessage] = createSignal("")
  const agentsQuery = useChatAgents()
  const agents = () =>
    agentsQuery.isSuccess ? agentsQuery.data?.agents : undefined

  const clientId = () => searchParams.client_id ?? ""
  // Branding for registered apps (name, icon, per-scope rationale). A client
  // that is not a registered app (a client-metadata URL, DCR) simply has none.
  const profileQuery = useQuery(() => ({
    queryKey: ["consent-profile", clientId()],
    queryFn: () => getConsentProfile(clientId()),
    enabled: !!clientId() && !/^https?:\/\//i.test(clientId()),
    staleTime: 60_000,
    retry: false,
  }))
  const profile = () => (profileQuery.isSuccess ? profileQuery.data : null)
  const appName = () => profile()?.name || oauthClientDisplayName(clientId())
  const redirectUri = () => searchParams.redirect_uri ?? ""
  const state = () => searchParams.state ?? ""
  const nonce = () => searchParams.nonce ?? ""
  const codeChallenge = () => searchParams.code_challenge ?? ""
  const codeChallengeMethod = () => searchParams.code_challenge_method ?? ""
  const responseType = () => searchParams.response_type ?? ""
  const scope = () => searchParams.scope ?? ""

  const [spendingEnabled, setSpendingEnabled] = createSignal(false)
  const [dailySpendTokens, setDailySpendTokens] = createSignal(
    DEFAULT_DAILY_SPEND_TOKENS
  )

  // Connection fields: name defaults to the client, 7 days recommended.
  const [connection, setConnection] = createSignal<AgentConnectionValue>(
    defaultAgentConnectionValue({
      duration: "1w",
      name: oauthClientDisplayName(searchParams.client_id ?? ""),
    })
  )
  const request = createMemo(() =>
    buildConsentRequest(
      {
        client_id: clientId(),
        redirect_uri: redirectUri(),
        code_challenge: codeChallenge(),
        code_challenge_method: codeChallengeMethod(),
        response_type: responseType(),
        scope: scope() || undefined,
        state: state(),
        nonce: nonce() || undefined,
      },
      connection(),
      spendingEnabled(),
      dailySpendTokens()
    )
  )

  // Redirect to login if not authenticated, preserving OAuth params for return.
  // Use the shared canAccessAuthenticatedRoutes gate — the same one Login uses
  // to decide where to send a signed-in user. A raw !emailVerified check here
  // disagreed with it for non-password providers (social logins are allowed in
  // without email verification), causing an infinite /oauth/consent <-> /login
  // redirect loop ("Too many redirects").
  createEffect(() => {
    if (isLoading()) return
    const currentUser = user()
    if (!canAccessAuthenticatedRoutes(currentUser)) {
      const current = new URLSearchParams(window.location.search)
      const redirectPath = `/oauth/consent?${current.toString()}`
      navigate(`/login?redirect=${encodeURIComponent(redirectPath)}`, {
        replace: true,
      })
    }
  })

  const hasValidParams = () =>
    clientId() &&
    redirectUri() &&
    state() &&
    codeChallenge() &&
    codeChallengeMethod() === "S256" &&
    responseType() === "code"

  const handleAllow = async () => {
    const body = request()
    if (!hasValidParams() || !body) return
    setConsentState("authorizing")
    setErrorMessage("")

    const result = await createOAuthAuthorize(body, searchParams._api_base)

    if (result.err) {
      setConsentState("error")
      setErrorMessage(getErrorMessage(result.err))
      return
    }
    if (result.ok?.redirect_url) {
      // Trigger the redirect, then show success. For native-app schemes
      // (cursor://, vscode://) the browser hands off to the app but leaves this
      // tab on the consent page, so the success screen tells the user they can
      // close it. For http(s) targets the tab navigates away before it renders.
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

  const handleDeny = () => {
    if (!redirectUri()) return
    const sep = redirectUri().includes("?") ? "&" : "?"
    const errorRedirect = `${redirectUri()}${sep}error=access_denied&state=${encodeURIComponent(state())}`
    window.location.href = errorRedirect
  }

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
          <CardTitle class="text-2xl">
            <Show when={profile()} fallback={<T>Authorize Application</T>}>
              <T>
                Sign in to <Var>{appName()}</Var> with Ditto
              </T>
            </Show>
          </CardTitle>
          <p class="text-sm text-muted-foreground mt-2">
            <Show
              when={hasValidParams()}
              fallback={<T>Invalid or missing OAuth parameters.</T>}
            >
              <T>Allow</T> <strong>{appName()}</strong>{" "}
              <T>to connect to your Ditto account?</T>
            </Show>
          </p>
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
              when={consentState() === "success"}
              fallback={
                <>
                  {/* Which Ditto account the app is connecting to. Agents are
                      per account, so a switch drops the previous account's
                      agent choice and the list re-keys on the new user. */}
                  <ActingAccountChooser
                    id="oauth-consent"
                    heading={<T>Connecting as</T>}
                    disabled={consentState() === "authorizing"}
                    onBeforeSwitch={() => {
                      setConsentState("idle")
                      setErrorMessage("")
                    }}
                    onSwitched={() =>
                      setConnection((current) =>
                        isAccountAgentID(current.agentId)
                          ? { ...current, agentId: MAIN_AGENT_ID }
                          : current
                      )
                    }
                  />
                  <Show when={consentState() === "error"}>
                    <p class="text-sm text-destructive">{errorMessage()}</p>
                  </Show>
                  <Show
                    when={
                      profile() !== null && consentScopes(scope()).length > 0
                    }
                  >
                    <ul
                      class="space-y-2 rounded-lg border border-border p-3 text-sm"
                      aria-label={t(msg("Requested permissions"))}
                    >
                      <For each={consentScopes(scope())}>
                        {(s) => (
                          <li>
                            <p class="font-medium">{t(consentScopeLabel(s))}</p>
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
                  <Show when={profile() !== null && requestsSpending(scope())}>
                    <fieldset
                      class="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-4"
                      disabled={consentState() === "authorizing"}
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
                          Optional. Let this app pay for AI requests using your
                          balance. Leave this off to continue signing in without
                          spending permission.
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
                  {/* The connection is stateful: it writes into one agent, is
                      named, and expires. Same fields as an MCP API key. */}
                  <AgentConnectionForm
                    idPrefix="oauth-consent"
                    value={connection()}
                    onChange={setConnection}
                    agents={agents()}
                    showAgent={usesAgentConnection(scope())}
                    showCooldown={usesAgentConnection(scope())}
                    durations={CONSENT_DURATIONS}
                    namePlaceholder={appName()}
                  />
                  <p class="text-xs leading-relaxed text-muted-foreground">
                    <Show
                      when={usesAgentConnection(scope())}
                      fallback={
                        <T>
                          You can review and revoke this connection any time
                          from Settings → Apps.
                        </T>
                      }
                    >
                      <T>
                        Ditto uses short-lived access tokens and can renew them
                        during this period. You can rename, move or revoke this
                        connection any time from Settings → Agents.
                      </T>
                    </Show>
                  </p>
                  <div class="flex gap-3">
                    <Button
                      class="flex-1"
                      onClick={handleAllow}
                      disabled={consentState() === "authorizing" || !request()}
                    >
                      {consentState() === "authorizing" ? (
                        <T>Authorizing...</T>
                      ) : (
                        <T>Continue</T>
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      class="flex-1"
                      onClick={handleDeny}
                      disabled={consentState() === "authorizing"}
                    >
                      <T>Deny</T>
                    </Button>
                  </div>
                </>
              }
            >
              <div class="flex flex-col items-center gap-3 py-2 text-center">
                <CheckCircle class="h-16 w-16 text-green-500" />
                <h3 class="text-lg font-semibold">
                  <T>Authorization complete</T>
                </h3>
                <p class="text-sm text-muted-foreground">
                  <T>You've authorized</T> <strong>{appName()}</strong>.{" "}
                  <Show
                    when={isAppRedirect(redirectUri())}
                    fallback={<T>Redirecting you back…</T>}
                  >
                    <T>
                      You can close this window and return to the application.
                    </T>
                  </Show>
                </p>
              </div>
            </Show>
          </Show>
        </CardContent>
      </Card>
    </main>
  )
}
