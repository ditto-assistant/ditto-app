import { useNavigate, useSearchParams } from "@solidjs/router"
import { ShieldCheck } from "lucide-solid"
import { createEffect, createSignal, For, Show } from "solid-js"
import { createOAuthAuthorize } from "@/api/oauth"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { getErrorMessage } from "@/types/errors"

type ConsentState = "idle" | "authorizing" | "error"

/**
 * Human-readable labels for the fine-grained Ditto MCP OAuth scopes (backend
 * pkg/oauth/scopes.go). Showing the requested scopes lets the user see exactly
 * what they're granting, and supports incremental consent — when a client
 * re-authorizes with an added scope (e.g. memory:delete), it shows up here.
 */
const SCOPE_LABELS: Record<string, string> = {
  "memory:read": "Read your memories",
  "memory:write": "Save new memories",
  "memory:delete": "Delete your memories",
  "memory:publish": "Publish memories to your public profile",
  // Legacy coarse scopes (imply the fine-grained ones above).
  "mcp:read": "Read your memories",
  "mcp:write": "Save, edit, and delete your memories",
  offline_access: "Stay connected when you're away (refresh access)",
}

function scopeLabel(scope: string): string {
  return SCOPE_LABELS[scope] ?? scope
}

export default function OAuthConsent() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams<{
    client_id?: string
    redirect_uri?: string
    response_type?: string
    state?: string
    code_challenge?: string
    code_challenge_method?: string
    scope?: string
    _api_base?: string
  }>()
  const { user, isLoading } = useAuth()
  const [consentState, setConsentState] = createSignal<ConsentState>("idle")
  const [errorMessage, setErrorMessage] = createSignal("")

  // Redirect to login if not authenticated, preserving OAuth params for return
  createEffect(() => {
    if (isLoading()) return
    const currentUser = user()
    if (!currentUser || !currentUser.emailVerified) {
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
  const codeChallenge = () => searchParams.code_challenge ?? ""
  const codeChallengeMethod = () => searchParams.code_challenge_method ?? ""
  const responseType = () => searchParams.response_type ?? ""
  const scope = () => searchParams.scope ?? ""
  // De-duplicate by label so legacy + fine-grained scopes that mean the same
  // thing aren't shown twice.
  const scopeItems = () => {
    const seen = new Set<string>()
    const items: string[] = []
    for (const s of scope().split(/\s+/).filter(Boolean)) {
      const label = scopeLabel(s)
      if (seen.has(label)) continue
      seen.add(label)
      items.push(label)
    }
    return items
  }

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
    if (!hasValidParams()) return
    setConsentState("authorizing")
    setErrorMessage("")

    const result = await createOAuthAuthorize(
      {
        client_id: clientId(),
        redirect_uri: redirectUri(),
        code_challenge: codeChallenge(),
        code_challenge_method: codeChallengeMethod(),
        response_type: responseType(),
        scope: scope() || undefined,
        state: state(),
      },
      searchParams._api_base
    )

    if (result.err) {
      setConsentState("error")
      setErrorMessage(getErrorMessage(result.err))
      return
    }
    if (result.ok?.redirect_url) {
      window.location.href = result.ok.redirect_url
    }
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
          <CardTitle class="text-2xl">Authorize Application</CardTitle>
          <p class="text-sm text-muted-foreground mt-2">
            <Show
              when={hasValidParams()}
              fallback="Invalid or missing OAuth parameters."
            >
              Allow <strong>{clientDisplayName(clientId())}</strong> to access
              your Ditto memories?
            </Show>
          </p>
        </CardHeader>
        <CardContent class="space-y-4">
          <Show when={!hasValidParams()}>
            <p class="text-sm text-destructive">
              This authorization request is missing required parameters. Please
              try again from the application that initiated the request.
            </p>
            <Button
              variant="outline"
              class="w-full"
              onClick={() => navigate("/")}
            >
              Return to Ditto
            </Button>
          </Show>
          <Show when={hasValidParams()}>
            <Show when={scopeItems().length > 0}>
              <div class="rounded-lg border bg-muted/40 p-3">
                <p class="text-xs font-medium text-muted-foreground mb-2">
                  This will allow it to:
                </p>
                <ul class="space-y-1.5">
                  <For each={scopeItems()}>
                    {(label) => (
                      <li class="flex items-start gap-2 text-sm">
                        <ShieldCheck class="h-4 w-4 mt-0.5 shrink-0 text-primary" />
                        <span>{label}</span>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </Show>
            <Show when={consentState() === "error"}>
              <p class="text-sm text-destructive">{errorMessage()}</p>
            </Show>
            <div class="flex gap-3">
              <Button
                class="flex-1"
                onClick={handleAllow}
                disabled={consentState() === "authorizing"}
              >
                {consentState() === "authorizing" ? "Authorizing..." : "Allow"}
              </Button>
              <Button
                variant="outline"
                class="flex-1"
                onClick={handleDeny}
                disabled={consentState() === "authorizing"}
              >
                Deny
              </Button>
            </div>
          </Show>
        </CardContent>
      </Card>
    </div>
  )
}
