import { For, Show } from "solid-js"
import { ShieldCheck, ShieldX, TriangleAlert } from "lucide-solid"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { msg, T, useT, Var } from "@/i18n"
import { isAttachableAgent, MAIN_AGENT_ID } from "@/lib/agentConnectionValue"
import { SESSION_COOLDOWNS } from "@/lib/connectionDuration"
import {
  connectionLastsUntilRevoked,
  consentCanLinkAccounts,
  consentScopeLine,
  grantedConsentScopes,
  MAX_LINKED_ACCOUNTS,
  oauthClientDisplayName,
  orgScopeNarrowedTo,
  skipsConsent,
  urlClientHosts,
} from "@/lib/oauthConsent"
import { getAPIBaseURL } from "@/lib/apiBase"
import { getMCPURLForAPIBaseURL } from "@/lib/mcpUrls"
import { requestsSpending } from "@/lib/oauthSpendingConsent"
import type { AuthPageData } from "./contracts"
import {
  chatAppFormValue,
  oauthFormCapabilities,
  validOAuthFormParams,
} from "./consentForms"
import {
  ConsentAccountLinks,
  ConsentPublicError,
  ConsentRequestFields,
  consentSelectClass,
} from "./consentElements"

/**
 * A real server-rendered HTML form. The same parser builds the existing
 * consent request on POST, including when the browser never runs JavaScript.
 */
export default function OAuthConsent(props: { page: AuthPageData }) {
  const t = useT()
  const data = () => props.page.oauth
  const params = () => data()?.params ?? {}
  const capability = () => oauthFormCapabilities(props.page)
  const profile = () => data()?.profile
  const context = () => data()?.context
  const appName = () =>
    profile()?.name ||
    oauthClientDisplayName(params().client_id ?? "", params().redirect_uri)
  const listedScopes = () =>
    grantedConsentScopes(capability().scope, capability().bareClient)
  const valid = () => validOAuthFormParams(props.page)
  const canApprove = () =>
    !capability().retiredPartner &&
    !capability().invalidReports &&
    !capability().reports.some(
      (group) => group.required && !group.accounts.length
    ) &&
    valid() &&
    props.page.session?.canAccess &&
    capability().contextReady &&
    !capability().accessDenied
  const agents = () => [
    {
      id: MAIN_AGENT_ID,
      name:
        data()?.agents.find((agent) => agent.id === MAIN_AGENT_ID)?.name ||
        t(msg("Main Agent")),
    },
    ...(data()?.agents ?? []).filter(
      (agent) => agent.id !== MAIN_AGENT_ID && isAttachableAgent(agent)
    ),
  ]

  return (
    <Card class="mx-auto w-full max-w-lg" data-testid="auth-oauth-consent">
      <CardHeader class="text-center">
        <div class="mb-3 flex justify-center">
          <Show
            when={profile()?.iconUrl}
            fallback={<ShieldCheck class="h-12 w-12 text-primary" />}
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
        <CardTitle>
          <h1 class="auth-title [overflow-wrap:anywhere]">
            <Show
              when={!capability().retiredPartner}
              fallback={<T>Ditto Partners has moved</T>}
            >
              <Show
                when={capability().partnerConsent}
                fallback={
                  <T>
                    Connect <Var>{appName()}</Var> with Ditto
                  </T>
                }
              >
                <T>Connect to Ditto Partners</T>
              </Show>
            </Show>
          </h1>
        </CardTitle>
        <p class="mt-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          <T>
            <Var>{appName()}</Var> is asking to access your Ditto account.
          </T>
        </p>
        <Show when={profile()?.ownerName}>
          <p class="text-xs text-muted-foreground">
            <T>
              by <Var>{profile()!.ownerName}</Var>
            </T>
          </p>
        </Show>
        <Show when={profile()?.description}>
          <p class="text-sm text-muted-foreground">{profile()?.description}</p>
        </Show>
        <Show
          when={urlClientHosts(params().client_id ?? "", params().redirect_uri)}
        >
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
      </CardHeader>
      <CardContent class="space-y-4">
        <ConsentPublicError page={props.page} />
        <Show
          when={!capability().retiredPartner}
          fallback={
            <div role="status" class="space-y-2 text-sm">
              <p>
                <T>
                  Reconnect the regular Ditto connector in your AI app using the
                  server URL below, then review and approve a new connection.
                  Existing partner permissions cannot be transferred
                  automatically.
                </T>
              </p>
              <code class="block break-all">
                {getMCPURLForAPIBaseURL(props.page.apiURL ?? getAPIBaseURL())}
              </code>
            </div>
          }
        >
          <Show
            when={valid()}
            fallback={
              <p role="alert" class="text-sm text-destructive">
                <T>
                  This authorization request is missing required parameters.
                  Start again from the application you came from.
                </T>
              </p>
            }
          >
            <Show
              when={capability().contextReady}
              fallback={
                <p role="alert" class="text-sm text-destructive">
                  <T>
                    The application's access could not be checked. Please reload
                    this page to try again.
                  </T>
                </p>
              }
            >
              <Show when={capability().accessDenied}>
                <div
                  role="alert"
                  class="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
                >
                  <p class="flex items-center gap-2 font-medium">
                    <ShieldX class="h-4 w-4 shrink-0" />
                    <T>
                      You don't have access to <Var>{appName()}</Var>
                    </T>
                  </p>
                  <p>
                    <T>
                      Ask the organization that owns this app for access, or
                      switch to an account that has it.
                    </T>
                  </p>
                </div>
              </Show>
              <Show when={context()?.allowed && context()?.external}>
                <p
                  role="note"
                  class="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
                >
                  <TriangleAlert class="h-4 w-4 shrink-0" />
                  <T>
                    This app was shared by an organization you're not part of.
                    It receives only the permissions listed below.
                  </T>
                </p>
              </Show>
            </Show>

            <form
              method="post"
              action="/auth/oauth/approve"
              class="space-y-4"
              data-auth-auto-continue={
                canApprove() &&
                !props.page.error &&
                !props.page.result &&
                capability().reports.length === 0 &&
                skipsConsent(context(), capability().scope)
                  ? "true"
                  : undefined
              }
            >
              <ConsentRequestFields page={props.page} />
              <Show when={listedScopes().length > 0}>
                <ul
                  class="space-y-3 rounded-lg border border-border p-3 text-sm"
                  aria-label={t(msg("Requested permissions"))}
                >
                  <For each={listedScopes()}>
                    {(scope) => (
                      <li>
                        <p class="font-medium">
                          {scope === "org" &&
                          orgScopeNarrowedTo(context() ?? null) !== null
                            ? t(
                                msg(
                                  "See whether you're in {{org}} and your role there"
                                ),
                                {
                                  org:
                                    orgScopeNarrowedTo(context() ?? null) ||
                                    t(
                                      msg("the organization that owns this app")
                                    ),
                                }
                              )
                            : consentScopeLine(scope, t)}
                        </p>
                        <Show
                          when={
                            scope === "org" &&
                            context()?.visibility === "internal"
                          }
                        >
                          <p class="text-xs text-muted-foreground">
                            <T>
                              See the member attributes maintained by this
                              organization for access to its internal apps
                            </T>
                          </p>
                        </Show>
                        <Show when={profile()?.rationale?.[scope]}>
                          <p class="text-xs text-muted-foreground">
                            <T>
                              Why <Var>{appName()}</Var> asks:
                            </T>{" "}
                            {profile()!.rationale[scope]}
                          </p>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
              <Show when={capability().partnerConsent}>
                <p class="text-sm text-muted-foreground">
                  <T>
                    This gives access to partner guides and workflows. It does
                    not grant access to memories, spend credits or enroll you as
                    an approved partner.
                  </T>
                </p>
              </Show>

              <fieldset disabled={!canApprove()} class="space-y-4">
                <Show
                  when={
                    requestsSpending(capability().scope) &&
                    listedScopes().includes("credits:spend")
                  }
                >
                  <fieldset class="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
                    <legend class="px-1 text-sm font-medium">
                      <T>Credit spending</T>
                    </legend>
                    <label class="flex min-h-11 cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        name="spending_enabled"
                        value="yes"
                        class="mt-1 h-4 w-4 accent-primary"
                      />
                      <span class="text-sm">
                        <T>
                          Allow this app to spend my Ditto credits, up to the
                          daily limit below.
                        </T>
                      </span>
                    </label>
                    <label
                      class="block space-y-2 text-sm"
                      for="oauth-daily-spend"
                    >
                      <span>
                        <T>Daily limit (USD)</T>
                      </span>
                      <Input
                        id="oauth-daily-spend"
                        name="daily_spend_usd"
                        type="text"
                        inputmode="decimal"
                        value="1"
                        maxlength={14}
                        class="min-h-11"
                      />
                    </label>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Spending stays off unless you check the box. The daily
                        limit applies only when you allow spending.
                      </T>
                    </p>
                  </fieldset>
                </Show>

                <Show when={capability().offeredOptIns.length > 0}>
                  <fieldset class="space-y-2 rounded-lg border border-border p-3">
                    <legend class="px-1 text-sm font-medium">
                      <T>Optional access</T>
                    </legend>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Off unless you turn it on. If this is the only access
                        requested, choose what you want to allow before
                        continuing.
                      </T>
                    </p>
                    <For each={capability().offeredOptIns}>
                      {(scope) => (
                        <label class="flex min-h-11 cursor-pointer items-start gap-3">
                          <input
                            type="checkbox"
                            name="confirmed_scope"
                            value={scope}
                            class="mt-1 h-4 w-4 accent-primary"
                          />
                          <span class="text-sm">
                            {consentScopeLine(scope, t)}
                          </span>
                        </label>
                      )}
                    </For>
                  </fieldset>
                </Show>

                <Show when={capability().reports.length > 0}>
                  <section class="space-y-3 rounded-lg border border-border p-4">
                    <h3 class="text-sm font-medium">
                      <T>Share reports from your accounts</T>
                    </h3>
                    <p class="text-sm text-muted-foreground">
                      <T>
                        For up to 30 days this app can read reports across all
                        sites and properties available to the accounts you
                        select. It can share reports with agents you authorize
                        in the app. It can't change data or see your Google
                        credentials. Each report request the app sends to Google
                        uses your personal Ditto credits, even if the report
                        fails. Revoke access any time in Settings → Agents.
                      </T>
                    </p>
                    <Show
                      when={!capability().invalidReports}
                      fallback={
                        <p role="alert">
                          <T>
                            Unsupported report request. Deny and try again from
                            the app.
                          </T>
                        </p>
                      }
                    >
                      <For each={capability().reports}>
                        {(group) => (
                          <fieldset class="space-y-1">
                            <legend class="text-sm font-medium">
                              <Show
                                when={group.provider === "google_analytics"}
                                fallback={
                                  <T>Search Console · daily performance</T>
                                }
                              >
                                <T>Google Analytics · event counts</T>
                              </Show>
                              {" · "}
                              <Show
                                when={group.required}
                                fallback={<T>Optional</T>}
                              >
                                <T>Required</T>
                              </Show>
                            </legend>
                            <Show
                              when={group.required && group.accounts.length > 0}
                            >
                              <p class="text-xs">
                                <T>Select at least one account.</T>
                              </p>
                            </Show>
                            <For
                              each={group.accounts}
                              fallback={
                                <p class="text-sm text-muted-foreground">
                                  <T>
                                    No eligible accounts available for this app.
                                  </T>
                                </p>
                              }
                            >
                              {(option) => (
                                <label class="flex min-h-11 items-center gap-3 break-all text-sm">
                                  <input
                                    type="checkbox"
                                    name="connector_choice"
                                    value={option.choice}
                                    class="h-4 w-4 shrink-0 accent-primary"
                                  />
                                  <bdi>{option.label}</bdi>
                                </label>
                              )}
                            </For>
                          </fieldset>
                        )}
                      </For>
                    </Show>
                  </section>
                </Show>
                <Show when={capability().chatAppsOffered}>
                  <fieldset
                    class="space-y-2 rounded-lg border border-border p-3"
                    data-testid="oauth-chat-apps-group"
                  >
                    <legend class="px-1 text-sm font-medium">
                      <T>Chat apps</T>
                    </legend>
                    <p class="text-sm">{consentScopeLine("chats:read", t)}</p>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Off unless you choose apps. This app can read messages
                        only in the apps you tick and can't send any. Apps you
                        connect later are not added; change this any time in
                        Settings → Agents.
                      </T>
                    </p>
                    <Show
                      when={capability().chatApps.length > 0}
                      fallback={
                        <p class="text-xs text-muted-foreground">
                          <T>
                            You have no connected Telegram or Slack accounts.
                            Connect one in Chat apps, then choose it here.
                          </T>
                        </p>
                      }
                    >
                      <label class="flex min-h-11 cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          name="chat_all"
                          value="yes"
                          class="h-4 w-4 accent-primary"
                          disabled={
                            !capability().chatApps.some((c) => c.available)
                          }
                        />
                        <span class="text-sm font-medium">
                          <T>Select all</T>
                        </span>
                      </label>
                      <For each={capability().chatApps}>
                        {(app) => (
                          <label
                            class={`flex min-h-11 items-start gap-3 pl-4 ${app.available ? "cursor-pointer" : "opacity-60"}`}
                          >
                            <Show when={app.available && app.account_binding}>
                              <input
                                type="hidden"
                                name="chat_shown"
                                value={chatAppFormValue({
                                  connection_id: app.connection_id,
                                  account_binding: app.account_binding ?? "",
                                })}
                              />
                            </Show>
                            <input
                              type="checkbox"
                              name="chat_connection"
                              value={chatAppFormValue({
                                connection_id: app.connection_id,
                                account_binding: app.account_binding ?? "",
                              })}
                              class="mt-1 h-4 w-4 accent-primary"
                              disabled={!app.available || !app.account_binding}
                            />
                            <span class="min-w-0 text-sm">
                              <span class="block truncate">
                                {app.label && app.label !== app.platform_name
                                  ? `${app.platform_name || app.platform} · ${app.label}`
                                  : app.platform_name || app.platform}
                              </span>
                              <Show when={!app.available}>
                                <span class="block text-xs text-muted-foreground">
                                  {app.unavailable_reason === "platform_off"
                                    ? t(
                                        msg(
                                          "Not available for your account yet"
                                        )
                                      )
                                    : t(
                                        msg(
                                          "Disconnected. Reconnect it in Chat apps to choose it."
                                        )
                                      )}
                                </span>
                              </Show>
                            </span>
                          </label>
                        )}
                      </For>
                    </Show>
                  </fieldset>
                </Show>

                <Show when={capability().usesAgents}>
                  <Show
                    when={capability().automaticRouting}
                    fallback={
                      <fieldset class="space-y-3 rounded-lg border border-border p-3">
                        <legend class="px-1 text-sm font-medium">
                          <T>Connect agents</T>
                        </legend>
                        <p class="text-xs text-muted-foreground">
                          <T>
                            The connection appears on each selected agent. New
                            sessions go to one agent, within the permissions
                            listed above.
                          </T>
                        </p>
                        <label
                          class="block space-y-2 text-sm"
                          for="oauth-agent-mode"
                        >
                          <span>
                            <T>Connect to</T>
                          </span>
                          <select
                            id="oauth-agent-mode"
                            name="agent_mode"
                            class={consentSelectClass}
                          >
                            <option value="existing">
                              {t(msg("Existing agents"))}
                            </option>
                            <option value="new">{t(msg("New agent…"))}</option>
                          </select>
                        </label>
                        <Show when={data()?.agentsFailed}>
                          <p role="alert" class="text-sm text-destructive">
                            <T>
                              Agents could not be loaded. Reload this page
                              before choosing existing agents, or create a new
                              agent below.
                            </T>
                          </p>
                        </Show>
                        <fieldset class="space-y-2">
                          <legend class="text-sm font-medium">
                            <T>Existing agents</T>
                          </legend>
                          <div class="max-h-60 overflow-y-auto rounded-md border border-border">
                            <For each={agents()}>
                              {(agent) => (
                                <label class="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                                  <input
                                    type="checkbox"
                                    name="agent_ids"
                                    value={agent.id}
                                    checked={agent.id === MAIN_AGENT_ID}
                                    class="h-4 w-4 shrink-0 accent-primary"
                                  />
                                  <span class="min-w-0 break-words">
                                    {agent.name || t(msg("Untitled agent"))}
                                  </span>
                                </label>
                              )}
                            </For>
                          </div>
                          <p class="text-xs text-muted-foreground">
                            <T>
                              Select at least one existing agent, up to 200.
                              These choices apply when connecting existing
                              agents.
                            </T>
                          </p>
                        </fieldset>
                        <label
                          class="block space-y-2 text-sm"
                          for="oauth-write-agent"
                        >
                          <span>
                            <T>Agent for new sessions</T>
                          </span>
                          <select
                            id="oauth-write-agent"
                            name="agent_id"
                            class={consentSelectClass}
                          >
                            <For each={agents()}>
                              {(agent) => (
                                <option value={agent.id}>
                                  {agent.name || t(msg("Untitled agent"))}
                                </option>
                              )}
                            </For>
                          </select>
                          <span class="block text-xs text-muted-foreground">
                            <T>
                              When selecting several agents, choose one of them
                              for new sessions. With one agent, it is chosen
                              automatically.
                            </T>
                          </span>
                        </label>
                        <label
                          class="block space-y-2 text-sm"
                          for="oauth-new-agent"
                        >
                          <span>
                            <T>New agent name</T>
                          </span>
                          <Input
                            id="oauth-new-agent"
                            name="new_agent_name"
                            maxlength={120}
                            class="min-h-11"
                          />
                          <span class="block text-xs text-muted-foreground">
                            <T>Used only when you choose New agent above.</T>
                          </span>
                        </label>
                        <label
                          class="block space-y-2 text-sm"
                          for="oauth-cooldown"
                        >
                          <span>
                            <T>Start a new session after</T>
                          </span>
                          <select
                            id="oauth-cooldown"
                            name="session_cooldown_seconds"
                            class={consentSelectClass}
                          >
                            <For each={SESSION_COOLDOWNS}>
                              {(seconds) => (
                                <option
                                  value={seconds}
                                  selected={seconds === 600}
                                >
                                  {t(
                                    msg("{{minutes}} minutes without activity"),
                                    { minutes: seconds / 60 }
                                  )}
                                </option>
                              )}
                            </For>
                          </select>
                        </label>
                      </fieldset>
                    }
                  >
                    <p class="rounded-lg border border-border p-3 text-sm">
                      <T>
                        Memories are organized automatically. Ditto chooses the
                        right agent and session within the permissions listed
                        above.
                      </T>
                    </p>
                  </Show>
                </Show>

                <Show
                  when={capability().usesAgents || capability().partnerConsent}
                >
                  <label
                    class="block space-y-2 text-sm"
                    for="oauth-connection-name"
                  >
                    <span>
                      <T>Connection name</T>
                    </span>
                    <Input
                      id="oauth-connection-name"
                      name="connection_name"
                      value={appName()}
                      maxlength={200}
                      aria-describedby="oauth-connection-name-hint"
                      class="min-h-11"
                    />
                    <span
                      id="oauth-connection-name-hint"
                      class="block text-xs leading-relaxed text-muted-foreground"
                    >
                      <T>
                        Memories saved through this connection are filed under
                        this name. Connecting a second account of the same app?
                        Give each its own name, such as the account's email.
                        Ditto is not told which account is connecting.
                      </T>
                    </span>
                  </label>
                </Show>

                <Show
                  when={consentCanLinkAccounts(
                    capability().scope,
                    capability().bareClient &&
                      data()?.context?.canLinkAccounts !== false
                  )}
                >
                  <ConsentAccountLinks
                    page={props.page}
                    maxAccounts={MAX_LINKED_ACCOUNTS}
                  />
                </Show>
                <p class="text-xs leading-relaxed text-muted-foreground">
                  <Show
                    when={
                      capability().usesAgents || capability().partnerConsent
                    }
                    fallback={
                      <T>
                        You can revoke access any time in Ditto Settings. Ditto
                        uses short-lived access tokens and can renew them for 30
                        days.
                      </T>
                    }
                  >
                    <Show
                      when={connectionLastsUntilRevoked(
                        data()?.features?.features
                      )}
                      fallback={
                        <T>
                          This connection lasts up to 30 days unless you
                          disconnect it sooner, in Ditto Settings or in the app;
                          reconnect it after that. The app gets access tokens
                          that last an hour and are renewed while it stays
                          connected.
                        </T>
                      }
                    >
                      <T>
                        This connection stays until you disconnect it, in Ditto
                        Settings or in the app. The app gets access tokens that
                        last an hour and are renewed while it stays connected.
                      </T>
                    </Show>
                  </Show>
                </p>
              </fieldset>

              <div class="flex gap-3">
                <Button
                  type="submit"
                  class="min-h-11 flex-1"
                  disabled={!canApprove()}
                >
                  <T>Continue</T>
                </Button>
                <Button
                  type="submit"
                  formaction="/auth/oauth/deny"
                  formnovalidate
                  variant="outline"
                  class="min-h-11 flex-1"
                >
                  <T>Deny</T>
                </Button>
              </div>
            </form>
          </Show>
        </Show>
      </CardContent>
    </Card>
  )
}
