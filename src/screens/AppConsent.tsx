import { useNavigate, useParams } from "@solidjs/router"
import { useQueryClient } from "@tanstack/solid-query"
import {
  AlertTriangle,
  CheckCircle,
  Loader2,
  ShieldCheck,
  XCircle,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  approveConsentRequest,
  type ConsentRequest,
  ConsentRequestResponseSchema,
  declineConsentRequest,
} from "@/api/appGrants"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { DittoLoader } from "@/components/brand"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import {
  isMainScope,
  scopeDescription,
  scopeIcon,
  scopeLabel,
} from "@/hooks/useAppGrants"
import { msg, T, useT, Var } from "@/i18n"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { queryData } from "@/lib/queryData"
import { getErrorMessage } from "@/types/errors"

type ActionState = "idle" | "approving" | "declining" | "done"

// AppConsent is the Ditto OAuth consent screen (/apps/consent/:id). An app
// backend mints a single-use consent request and pushes the URL to its user; the
// user lands here, reviews the EXACT scopes the app asked for, and approves only
// the subset they check. Main-KG scopes carry a prominent warning and are never
// pre-checked. The request is fetched server-side so the checkbox set is driven
// by the backend, never hard-coded here, and the approve POST only sends the
// user-checked subset (the server independently re-validates approved ⊆
// requested). "Create a new app graph" is a capability, not a grantable scope,
// so it never appears here. After a decision the screen shows a "return to the
// app" message — the app reconciles the outcome via its own callback/poll.
export default function AppConsent() {
  const t = useT()
  const params = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user, isLoading: authLoading } = useAuth()
  const consentId = () => params.id ?? ""

  // Redirect to login if not authenticated, preserving the consent id so the
  // user lands back here after signing in. Uses the same gate Login uses so
  // social logins (no email verification) don't bounce in a redirect loop.
  createEffect(
    () => ({
      loading: authLoading(),
      allowed: canAccessAuthenticatedRoutes(user()),
      id: consentId(),
    }),
    ({ loading, allowed, id }) => {
      if (loading) return
      if (!allowed) {
        const redirectPath = `/apps/consent/${id}`
        navigate(`/login?redirect=${encodeURIComponent(redirectPath)}`, {
          replace: true,
        })
      }
    }
  )

  // Server-driven consent request. Public-read so it can load regardless of
  // auth, but we only render the approve/decline UI once the user is allowed in.
  // The function-form url is safe while signed out: with requiresAuth: false,
  // useDittoQuery resolves it to a plain string before the fetch layer, so it
  // never hits fetchWithDittoHeaders' signed-in-only user-ID-builder path
  // (which would synthesize a 401). The function form keeps the request and
  // cache key reactive to consentId().
  const consentQuery = useDittoQuery({
    queryKey: () => ["consentRequest", consentId()],
    url: () => `/api/v5/consent-requests/${encodeURIComponent(consentId())}`,
    schema: ConsentRequestResponseSchema,
    requiresAuth: false,
    enabled: () => consentId().length > 0,
    staleTime: 0,
  })

  const request = createMemo<ConsentRequest | undefined>(
    () => queryData(consentQuery)?.consentRequest
  )

  // The set of scopes the user has checked. Main-KG scopes start unchecked and
  // must be explicitly opted into; everything else starts checked.
  const [checked, setChecked] = createSignal<Record<string, boolean>>({})
  const [initialized, setInitialized] = createSignal(false)

  createEffect(
    () => ({ req: request(), initialized: initialized() }),
    ({ req, initialized }) => {
      if (!req || initialized) return
      const next: Record<string, boolean> = {}
      for (const scope of req.requestedScopes) {
        next[scope] = !isMainScope(scope)
      }
      setChecked(next)
      setInitialized(true)
    }
  )

  const [actionState, setActionState] = createSignal<ActionState>("idle")
  const [decision, setDecision] = createSignal<"approved" | "declined" | null>(
    null
  )
  const [errorMessage, setErrorMessage] = createSignal("")

  const toggle = (scope: string) =>
    setChecked((prev) => ({ ...prev, [scope]: !prev[scope] }))

  const selectedScopes = () =>
    (request()?.requestedScopes ?? []).filter((s) => checked()[s])

  // A request the user can still act on: pending and not past its TTL.
  const isActionable = createMemo(() => request()?.status === "pending")

  const handleApprove = async () => {
    const id = consentId()
    if (!id) return
    setActionState("approving")
    setErrorMessage("")
    const result = await approveConsentRequest(id, selectedScopes())
    if (result.err) {
      setActionState("idle")
      setErrorMessage(getErrorMessage(result.err))
      return
    }
    setDecision("approved")
    setActionState("done")
    // Refresh the user's connected-apps view so the newly granted app appears
    // without a hard refresh (the approve only flipped local state before — the
    // Apps tab kept stale cached data, which is half of why approving "did
    // nothing"). Prefix match also covers the userId-suffixed key.
    queryClient.invalidateQueries({ queryKey: ["appGrants"] })
  }

  const handleDecline = async () => {
    const id = consentId()
    if (!id) return
    setActionState("declining")
    setErrorMessage("")
    const result = await declineConsentRequest(id)
    if (result.err) {
      setActionState("idle")
      setErrorMessage(getErrorMessage(result.err))
      return
    }
    setDecision("declined")
    setActionState("done")
  }

  const appName = () => request()?.appName || t(msg("this app"))
  const busy = () =>
    actionState() === "approving" || actionState() === "declining"

  return (
    <div class="flex min-h-[80vh] items-center justify-center px-4">
      <Card class="w-full max-w-md">
        <CardHeader class="text-center">
          <div class="mb-4 flex justify-center">
            <div class="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
              <ShieldCheck class="h-8 w-8 text-primary" />
            </div>
          </div>
          <CardTitle class="text-2xl">
            <T>Authorize app access</T>
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <Switch>
            {/* Loading */}
            <Match when={consentQuery.isPending}>
              <div class="flex flex-col items-center gap-3 py-6 text-center">
                <DittoLoader
                  size={48}
                  label={t(msg("Loading the request…"))}
                  delayedLabel
                />
              </div>
            </Match>

            {/* Fetch / not-found error */}
            <Match when={consentQuery.isError || !request()}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <XCircle class="h-10 w-10 text-destructive" />
                <p class="text-sm text-muted-foreground">
                  <T>
                    This authorization request could not be found. It may have
                    expired or already been used. Please start again from the
                    app.
                  </T>
                </p>
                <Button variant="outline" onClick={() => navigate("/")}>
                  <T>Return to Ditto</T>
                </Button>
              </div>
            </Match>

            {/* Action complete: tell the user to return to the app */}
            <Match when={actionState() === "done"}>
              <div class="flex flex-col items-center gap-3 py-2 text-center">
                <Show
                  when={decision() === "approved"}
                  fallback={<XCircle class="h-16 w-16 text-muted-foreground" />}
                >
                  <CheckCircle class="h-16 w-16 text-green-500" />
                </Show>
                <h3 class="text-lg font-semibold">
                  {decision() === "approved" ? (
                    <T>Access approved</T>
                  ) : (
                    <T>Request declined</T>
                  )}
                </h3>
                <p class="text-sm text-muted-foreground">
                  <T>You can close this window and return to</T>{" "}
                  <strong>{appName()}</strong>
                  <T>. It will pick up your decision automatically.</T>
                </p>
                <Button onClick={() => navigate("/")}>
                  <T>Go to Ditto</T>
                </Button>
              </div>
            </Match>

            {/* Already consumed / declined / expired before the user acted */}
            <Match when={!isActionable()}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <XCircle class="h-10 w-10 text-muted-foreground" />
                <p class="text-sm text-muted-foreground">
                  <T>
                    This authorization request is no longer pending (
                    <Var>{request()?.status}</Var>). You can close this window
                    and return to
                  </T>{" "}
                  <strong>{appName()}</strong>.
                </p>
                <Button variant="outline" onClick={() => navigate("/")}>
                  <T>Return to Ditto</T>
                </Button>
              </div>
            </Match>

            {/* The consent prompt */}
            <Match when={isActionable()}>
              <ActingAccountChooser
                id="app-consent"
                heading={<T>Approving for</T>}
                disabled={busy()}
                onBeforeSwitch={() => setErrorMessage("")}
              />
              <div class="space-y-1 text-center">
                <p class="text-sm text-muted-foreground">
                  <strong>{appName()}</strong>{" "}
                  <T>is asking to access your Ditto account.</T>
                </p>
                <Show when={request()?.adminEmail}>
                  <p class="text-xs text-muted-foreground">
                    <T>
                      Requested by <Var>{request()?.adminEmail}</Var>
                    </T>
                  </p>
                </Show>
              </div>

              <Show
                when={(request()?.requestedScopes.length ?? 0) > 0}
                fallback={
                  <p class="text-sm text-muted-foreground">
                    <T>This app isn't requesting any permissions.</T>
                  </p>
                }
              >
                <p class="text-xs text-muted-foreground">
                  <T>
                    Choose what to share. You can approve only some of these.
                  </T>
                </p>
                <ul class="space-y-2">
                  <For each={request()?.requestedScopes ?? []}>
                    {(scope) => {
                      const Icon = scopeIcon(scope)
                      const main = isMainScope(scope)
                      const inputId = `consent-scope-${scope}`
                      return (
                        <li>
                          <label
                            for={inputId}
                            class={[
                              "flex cursor-pointer items-start gap-3 rounded-lg border p-3",
                              {
                                "border-amber-500/60 bg-amber-500/5": main,
                                "border-border": !main,
                              },
                            ]}
                          >
                            <input
                              id={inputId}
                              type="checkbox"
                              class="mt-1 h-4 w-4 shrink-0 accent-primary"
                              checked={!!checked()[scope]}
                              onChange={() => toggle(scope)}
                            />
                            <Icon
                              class={`mt-0.5 h-4 w-4 shrink-0 ${main ? "text-amber-600" : "text-muted-foreground"}`}
                            />
                            <div class="min-w-0 flex-1">
                              <span class="block text-sm font-medium">
                                {scopeLabel(scope)}
                              </span>
                              <span class="block text-xs text-muted-foreground">
                                {scopeDescription(scope)}
                              </span>
                              <Show when={main}>
                                <span class="mt-1 flex items-center gap-1 text-xs font-medium text-amber-600">
                                  <AlertTriangle class="h-3 w-3 shrink-0" />
                                  <T>
                                    This grants access to your personal Space,
                                    which is private to you.
                                  </T>
                                </span>
                              </Show>
                            </div>
                          </label>
                        </li>
                      )
                    }}
                  </For>
                </ul>
              </Show>

              <Show when={errorMessage()}>
                <p class="text-sm text-destructive">{errorMessage()}</p>
              </Show>

              <div class="flex gap-3 pt-1">
                <Button
                  class="flex-1"
                  onClick={handleApprove}
                  disabled={busy()}
                >
                  <Show when={actionState() === "approving"}>
                    <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                  </Show>
                  <T>Approve</T>
                </Button>
                <Button
                  variant="outline"
                  class="flex-1"
                  onClick={handleDecline}
                  disabled={busy()}
                >
                  <Show when={actionState() === "declining"}>
                    <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                  </Show>
                  <T>Decline</T>
                </Button>
              </div>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
