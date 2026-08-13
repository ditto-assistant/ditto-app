import { useNavigate, useSearchParams } from "@solidjs/router"
import { Bot, CheckCircle, KeyRound, Loader2, XCircle } from "lucide-solid"
import {
  createEffect,
  createSignal,
  Match,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useClaimAgentAccount } from "@/hooks/useAgentAccounts"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"

type ClaimState = "idle" | "claiming" | "success" | "error"

/**
 * Extracts the claim token from a query string, accepting only an explicit
 * claim-token parameter.
 *
 * It deliberately does NOT fall back to the whole query string: the auto-claim
 * effect used to read the live window.location.search, which during the
 * post-login redirect is the /login URL ("?authReason=…&redirect=…"). With a
 * raw fallback that entire string was shipped as the claim token, hashing to
 * nothing and 404-ing ("agent account not found"). No param → empty string.
 */
function tokenFromSearch(search: string) {
  const query = search.replace(/^\?/, "").trim()
  if (!query) return ""
  const params = new URLSearchParams(query)
  return (
    params.get("t") ||
    params.get("token") ||
    params.get("claimToken") ||
    ""
  ).trim()
}

function tokenFromInput(input: string) {
  const value = input.trim()
  if (!value) return ""
  if (value.startsWith("?") || value.startsWith("t=")) {
    return tokenFromSearch(value)
  }
  try {
    const parsed = new URL(value)
    return tokenFromSearch(parsed.search) || value
  } catch {
    return value
  }
}

export default function AgentClaim() {
  const t = useT()
  const navigate = useNavigate()
  const { user, isLoading } = useAuth()
  const claimMutation = useClaimAgentAccount()
  // Read the token from the matched /agent/claim route's params (reactive,
  // route-bound) rather than window.location.search. The auto-claim effect is
  // reactive on auth state, which can settle mid-redirect; a raw DOM read could
  // see the /login URL's query and claim with the wrong value.
  const [searchParams] = useSearchParams<{
    t?: string
    token?: string
    claimToken?: string
  }>()
  const urlToken = () =>
    (
      searchParams.t ??
      searchParams.token ??
      searchParams.claimToken ??
      ""
    ).trim()

  const [claimInput, setClaimInput] = createSignal("")
  const [claimState, setClaimState] = createSignal<ClaimState>("idle")
  const [errorMessage, setErrorMessage] = createSignal("")
  const [claimedAgentUserID, setClaimedAgentUserID] = createSignal("")

  const claim = async (rawValue: string) => {
    const token = tokenFromInput(rawValue)
    if (!token) return
    if (token.startsWith("ditto_mcp_")) {
      setClaimState("error")
      setErrorMessage(
        t(msg("Use the claim link from the agent, not the MCP API key."))
      )
      return
    }

    setClaimState("claiming")
    setErrorMessage("")
    try {
      const result = await claimMutation.mutateAsync(token)
      setClaimedAgentUserID(result.userID)
      setClaimState("success")
    } catch (err) {
      setClaimState("error")
      setErrorMessage(
        err instanceof Error
          ? err.message
          : t(msg("Failed to claim agent account"))
      )
    }
  }

  let autoClaimAttempted = false

  onMount(() => {
    const token = urlToken()
    if (token) setClaimInput(token)
  })

  // Firebase restores the session asynchronously after a fresh page load, so
  // auto-claiming in onMount races the restore and fails with "User not
  // authenticated" even for signed-in users. Wait for auth to resolve first;
  // AuthenticatedRoute handles the signed-out redirect.
  createEffect(() => {
    if (autoClaimAttempted || isLoading() || !user()) return
    const token = urlToken()
    if (!token) return
    autoClaimAttempted = true
    void claim(token)
  })

  const handleSubmit = (e: Event) => {
    e.preventDefault()
    void claim(claimInput())
  }

  return (
    <main class="flex items-center justify-center min-h-[80vh] px-4 bg-background">
      <Card class="w-full max-w-md">
        <CardHeader class="text-center">
          <div class="flex justify-center mb-4">
            <div class="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
              <Bot class="h-8 w-8 text-primary" />
            </div>
          </div>
          <CardTitle class="text-2xl">
            <T>Claim Agent Account</T>
          </CardTitle>
          <p class="text-sm text-muted-foreground mt-2">
            <T>Open the agent's claim link to attach it to your Ditto login.</T>
          </p>
        </CardHeader>
        <CardContent>
          <Switch>
            <Match when={claimState() === "success"}>
              <div class="text-center space-y-4 py-4">
                <div class="flex justify-center">
                  <CheckCircle class="h-16 w-16 text-green-500" />
                </div>
                <div>
                  <h3 class="text-lg font-semibold">
                    <T>Agent Account Claimed</T>
                  </h3>
                  <p class="text-sm text-muted-foreground mt-1 break-all">
                    {claimedAgentUserID()}
                  </p>
                </div>
                <Button onClick={() => navigate("/")} class="w-full">
                  <T>Go to Ditto</T>
                </Button>
              </div>
            </Match>
            <Match when={claimState() === "error"}>
              <div class="text-center space-y-4 py-4">
                <div class="flex justify-center">
                  <XCircle class="h-16 w-16 text-destructive" />
                </div>
                <div>
                  <h3 class="text-lg font-semibold">
                    <T>Claim Failed</T>
                  </h3>
                  <p class="text-sm text-muted-foreground mt-1">
                    {errorMessage() ||
                      t(
                        msg(
                          "Check the claim link and make sure it has not been claimed."
                        )
                      )}
                  </p>
                </div>
                <Button
                  onClick={() => {
                    setClaimState("idle")
                    setErrorMessage("")
                  }}
                  class="w-full"
                >
                  <T>Try Again</T>
                </Button>
              </div>
            </Match>
            <Match
              when={claimState() === "idle" || claimState() === "claiming"}
            >
              <form onSubmit={handleSubmit} class="space-y-6">
                <div class="space-y-2">
                  <label for="agent-claim-link" class="text-sm font-medium">
                    <T>Claim Link</T>
                  </label>
                  <div class="relative">
                    <KeyRound class="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="agent-claim-link"
                      type="text"
                      placeholder="https://app.heyditto.ai/agent/claim?t=..."
                      value={claimInput()}
                      onInput={(e) => setClaimInput(e.currentTarget.value)}
                      class="pl-9 font-mono"
                      autocomplete="off"
                      aria-label={t(msg("Agent claim link"))}
                    />
                  </div>
                </div>
                <Button
                  type="submit"
                  class="w-full"
                  disabled={!claimInput().trim() || claimState() === "claiming"}
                >
                  <Show
                    when={claimState() === "claiming"}
                    fallback={<T>Claim Account</T>}
                  >
                    <Loader2 class="h-4 w-4 mr-2 animate-spin" />
                    <T>Claiming...</T>
                  </Show>
                </Button>
              </form>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </main>
  )
}
