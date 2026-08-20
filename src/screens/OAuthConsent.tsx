import { useNavigate, useSearchParams } from "@solidjs/router"
import { CheckCircle, ShieldCheck } from "lucide-solid"
import { createEffect, createMemo, createSignal, Show } from "solid-js"
import { createOAuthAuthorize } from "@/api/oauth"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import {
  AuthorizationDurationPreset,
  AuthorizationDurationUnit,
  getAuthorizationDurationSeconds,
} from "@/lib/oauthAuthorizationDuration"
import { getErrorMessage } from "@/types/errors"

type ConsentState = "idle" | "authorizing" | "success" | "error"

/**
 * A redirect_uri whose scheme is not http(s) (e.g. cursor://, vscode://) hands off
 * to a native app without unloading this tab, so the page stays put. We must render
 * an explicit success screen for those; http(s) targets navigate away on their own.
 */
function isAppRedirect(redirectUri: string): boolean {
  return !/^https?:\/\//i.test(redirectUri.trim())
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
  const [durationPreset, setDurationPreset] =
    createSignal<AuthorizationDurationPreset>("7-days")
  const [customDuration, setCustomDuration] = createSignal(14)
  const [customDurationUnit, setCustomDurationUnit] =
    createSignal<AuthorizationDurationUnit>("days")

  const authorizationDurationSeconds = createMemo(() =>
    getAuthorizationDurationSeconds(
      durationPreset(),
      customDuration(),
      customDurationUnit()
    )
  )
  const customDurationIsInvalid = () =>
    durationPreset() === "custom" && authorizationDurationSeconds() === null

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

  const clientId = () => searchParams.client_id ?? ""
  const redirectUri = () => searchParams.redirect_uri ?? ""
  const state = () => searchParams.state ?? ""
  const nonce = () => searchParams.nonce ?? ""
  const codeChallenge = () => searchParams.code_challenge ?? ""
  const codeChallengeMethod = () => searchParams.code_challenge_method ?? ""
  const responseType = () => searchParams.response_type ?? ""
  const scope = () => searchParams.scope ?? ""

  const hasValidParams = () =>
    clientId() &&
    redirectUri() &&
    state() &&
    codeChallenge() &&
    codeChallengeMethod() === "S256" &&
    responseType() === "code"

  /** Returns a friendly display name for known client metadata URLs (e.g. Claude). */
  const clientDisplayName = (id: string): string => {
    if (id.endsWith("mcp-oauth-client-metadata") || id.includes("claude.ai")) {
      return "Claude"
    }
    return id
  }

  const handleAllow = async () => {
    const durationSeconds = authorizationDurationSeconds()
    if (!hasValidParams() || durationSeconds === null) return
    setConsentState("authorizing")
    setErrorMessage("")

    const result = await createOAuthAuthorize(
      {
        authorization_duration_seconds: durationSeconds,
        client_id: clientId(),
        redirect_uri: redirectUri(),
        code_challenge: codeChallenge(),
        code_challenge_method: codeChallengeMethod(),
        response_type: responseType(),
        scope: scope() || undefined,
        state: state(),
        nonce: nonce() || undefined,
      },
      searchParams._api_base
    )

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
    <div class="flex items-center justify-center min-h-[80vh] px-4">
      <Card class="w-full max-w-md">
        <CardHeader class="text-center">
          <div class="flex justify-center mb-4">
            <div class="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
              <ShieldCheck class="h-8 w-8 text-primary" />
            </div>
          </div>
          <CardTitle class="text-2xl">
            <T>Authorize Application</T>
          </CardTitle>
          <p class="text-sm text-muted-foreground mt-2">
            <Show
              when={hasValidParams()}
              fallback={<T>Invalid or missing OAuth parameters.</T>}
            >
              <T>Allow</T> <strong>{clientDisplayName(clientId())}</strong>{" "}
              <T>to access your Ditto memories?</T>
            </Show>
          </p>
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
                  <Show when={consentState() === "error"}>
                    <p class="text-sm text-destructive">{errorMessage()}</p>
                  </Show>
                  <fieldset class="space-y-3">
                    <legend class="text-sm font-medium text-foreground">
                      <T>Keep this connection authorized for</T>
                    </legend>
                    <div class="grid grid-cols-2 gap-2">
                      <label class="cursor-pointer">
                        <input
                          class="peer sr-only"
                          type="radio"
                          name="authorization-duration"
                          value="24-hours"
                          checked={durationPreset() === "24-hours"}
                          onChange={() => setDurationPreset("24-hours")}
                        />
                        <span class="flex min-h-16 flex-col justify-center rounded-lg border border-border bg-background px-3 py-2 transition-colors peer-checked:border-primary peer-checked:bg-primary/5 peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2">
                          <span class="text-sm font-medium">
                            <T>24 hours</T>
                          </span>
                          <span class="text-xs text-muted-foreground">
                            <T>One day</T>
                          </span>
                        </span>
                      </label>
                      <label class="cursor-pointer">
                        <input
                          class="peer sr-only"
                          type="radio"
                          name="authorization-duration"
                          value="7-days"
                          checked={durationPreset() === "7-days"}
                          onChange={() => setDurationPreset("7-days")}
                        />
                        <span class="flex min-h-16 flex-col justify-center rounded-lg border border-border bg-background px-3 py-2 transition-colors peer-checked:border-primary peer-checked:bg-primary/5 peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2">
                          <span class="text-sm font-medium">
                            <T>7 days</T>
                          </span>
                          <span class="text-xs text-primary">
                            <T>Recommended</T>
                          </span>
                        </span>
                      </label>
                    </div>
                    <div class="rounded-lg border border-border bg-background px-3 py-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                      <label class="flex cursor-pointer items-center gap-3">
                        <input
                          class="h-4 w-4 accent-primary"
                          type="radio"
                          name="authorization-duration"
                          value="custom"
                          checked={durationPreset() === "custom"}
                          onChange={() => setDurationPreset("custom")}
                        />
                        <span class="text-sm font-medium">
                          <T>Custom duration</T>
                        </span>
                      </label>
                      <div class="ml-7 mt-2 space-y-2">
                        <div class="flex gap-2">
                          <input
                            aria-label={t(msg("Custom duration"))}
                            aria-describedby={
                              customDurationIsInvalid()
                                ? "custom-duration-help"
                                : undefined
                            }
                            aria-invalid={customDurationIsInvalid()}
                            class="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            type="number"
                            min="1"
                            max={
                              customDurationUnit() === "hours" ? "720" : "30"
                            }
                            step="1"
                            value={customDuration()}
                            onFocus={() => setDurationPreset("custom")}
                            onInput={(event) =>
                              setCustomDuration(
                                event.currentTarget.valueAsNumber
                              )
                            }
                          />
                          <select
                            aria-label={t(msg("Custom duration unit"))}
                            class="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            value={customDurationUnit()}
                            onFocus={() => setDurationPreset("custom")}
                            onChange={(event) => {
                              setDurationPreset("custom")
                              setCustomDurationUnit(
                                event.currentTarget
                                  .value as AuthorizationDurationUnit
                              )
                            }}
                          >
                            <option value="hours">{t(msg("Hours"))}</option>
                            <option value="days">{t(msg("Days"))}</option>
                          </select>
                        </div>
                        <Show when={customDurationIsInvalid()}>
                          <span
                            id="custom-duration-help"
                            class="block text-xs text-destructive"
                          >
                            <T>Choose between 1 hour and 30 days.</T>
                          </span>
                        </Show>
                      </div>
                    </div>
                    <p class="text-xs leading-relaxed text-muted-foreground">
                      <T>
                        Ditto uses short-lived access tokens and can renew them
                        during this period. You can revoke access at any time.
                      </T>
                    </p>
                  </fieldset>
                  <div class="flex gap-3">
                    <Button
                      class="flex-1"
                      onClick={handleAllow}
                      disabled={
                        consentState() === "authorizing" ||
                        authorizationDurationSeconds() === null
                      }
                    >
                      {consentState() === "authorizing" ? (
                        <T>Authorizing...</T>
                      ) : (
                        <T>Allow</T>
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
                  <T>You've authorized</T>{" "}
                  <strong>{clientDisplayName(clientId())}</strong>.{" "}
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
    </div>
  )
}
