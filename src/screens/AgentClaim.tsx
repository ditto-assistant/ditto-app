import { useNavigate, useSearchParams } from "@solidjs/router"
import {
  Bot,
  CheckCircle,
  KeyRound,
  Loader2,
  Server,
  XCircle,
} from "lucide-solid"
import {
  createMemo,
  createSignal,
  For,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import type { AgentClaimResponse } from "@/api/agentAccounts"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useClaimAgentAccount } from "@/hooks/useAgentAccounts"
import { useAuth } from "@/hooks/useAuth"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { usePlanTierName } from "@/hooks/usePlanTierName"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"

/** Plan tier that activates agent-created endpoints (backend default). */
const ACTIVATION_TIER = 3

type ClaimState = "idle" | "claiming" | "success" | "error"

/**
 * Extracts the claim token from a query string, accepting only an explicit
 * claim-token parameter.
 *
 * It deliberately does NOT fall back to the whole query string: a former
 * auto-claim effect read the live window.location.search, which during the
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
  // route-bound) rather than window.location.search: during the post-login
  // redirect a raw DOM read could see the /login URL's query instead.
  const [searchParams] = useSearchParams<{
    t?: string
    token?: string
    claimToken?: string
    /** Endpoint id the agent asked the user to activate (FUNNEL-CONTRACT §2). */
    activate?: string
  }>()
  const activateEndpointId = () =>
    (Array.isArray(searchParams.activate)
      ? searchParams.activate[0]
      : (searchParams.activate ?? "")
    ).trim()
  const urlToken = () =>
    (
      searchParams.t ??
      searchParams.token ??
      searchParams.claimToken ??
      ""
    ).trim()

  const [claimInput, setClaimInput] = createSignal("")
  const [claimState, setClaimState] = createSignal<ClaimState>("idle")
  const [accountChangePending, setAccountChangePending] = createSignal(false)
  const [errorMessage, setErrorMessage] = createSignal("")
  const [claimedAgentUserID, setClaimedAgentUserID] = createSignal("")
  const [claimResult, setClaimResult] = createSignal<AgentClaimResponse | null>(
    null
  )
  const pendingEndpoints = createMemo(
    () => claimResult()?.pendingEndpoints ?? []
  )
  const activatedEndpoints = createMemo(
    () => claimResult()?.activatedEndpoints ?? []
  )
  const requiredTier = () =>
    claimResult()?.activation?.requiredTier ?? ACTIVATION_TIER
  const apiTierName = usePlanTierName(requiredTier())
  const tierName = () =>
    claimResult()?.activation?.requiredTierName || apiTierName()
  const priceHint = () => claimResult()?.activation?.priceHint ?? ""
  const openUpgrade = () => {
    setSettingsSurfaceTab("usage")
    requestSettings()
    navigate("/")
  }

  const canClaim = () =>
    !!claimInput().trim() &&
    claimState() === "idle" &&
    !isLoading() &&
    !!user() &&
    !accountChangePending()

  const claim = async (rawValue: string) => {
    if (!canClaim()) return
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
      const result = await claimMutation.mutate(token)
      setClaimedAgentUserID(result.userID)
      setClaimResult(result)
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

  // Prefill the claim link from the URL but never claim on load: with several
  // accounts signed in on this device the user must first confirm (or switch)
  // which Ditto account receives the agent, then press Claim agent. Claiming
  // also waits for auth to resolve, since Firebase restores the session
  // asynchronously after a fresh page load.
  onSettled(() => {
    const token = urlToken()
    if (token) setClaimInput(token)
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
            <T>Claim agent account</T>
          </CardTitle>
          <p class="text-sm text-muted-foreground mt-2">
            <T>Open the agent's claim link to attach it to your Ditto login.</T>
          </p>
        </CardHeader>
        <CardContent class="space-y-4">
          <Show when={claimState() !== "success"}>
            <ActingAccountChooser
              id="agent-claim"
              heading={<T>Claiming as</T>}
              disabled={claimState() === "claiming"}
              onBeforeSwitch={() => {
                setClaimState("idle")
                setErrorMessage("")
              }}
              onPendingChange={setAccountChangePending}
            />
          </Show>
          <Switch>
            <Match when={claimState() === "success"}>
              <div class="text-center space-y-4 py-4">
                <div class="flex justify-center">
                  <CheckCircle class="h-16 w-16 text-green-500" />
                </div>
                <div>
                  <h3 class="text-lg font-semibold">
                    <T>Agent account claimed</T>
                  </h3>
                  <p class="text-sm text-muted-foreground mt-1 break-all">
                    {claimedAgentUserID()}
                  </p>
                </div>
                <Show when={activatedEndpoints().length > 0}>
                  <div class="space-y-2 text-left">
                    <p class="text-sm font-medium">
                      <T>Endpoints now active</T>
                    </p>
                    <ul class="space-y-1">
                      <For each={activatedEndpoints()}>
                        {(endpoint) => (
                          <li class="flex items-center gap-2 rounded-md border border-border/60 px-3 py-2 text-sm">
                            <Server class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            <code class="font-medium">{endpoint.slug}</code>
                            <Show when={endpoint.model}>
                              <Badge variant="outline" class="ml-auto">
                                {endpoint.model}
                              </Badge>
                            </Show>
                          </li>
                        )}
                      </For>
                    </ul>
                  </div>
                </Show>
                <Show when={pendingEndpoints().length > 0}>
                  <div
                    role="status"
                    class="space-y-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-3 text-left"
                  >
                    <p class="text-sm">
                      <T>
                        Your agent created{" "}
                        <Var>{pendingEndpoints().length}</Var> inference
                        endpoint(s). They stay inactive until your plan includes{" "}
                        <Var>{tierName()}</Var>.
                      </T>
                    </p>
                    <ul class="space-y-1">
                      <For each={pendingEndpoints()}>
                        {(endpoint) => (
                          <li
                            class={cn(
                              "flex items-center gap-2 rounded-md border px-3 py-2 text-sm",
                              endpoint.id === activateEndpointId()
                                ? "border-primary/50 bg-primary/5"
                                : "border-border/60 bg-card"
                            )}
                          >
                            <Server class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            <code class="font-medium">{endpoint.slug}</code>
                            <Badge variant="destructive" class="ml-auto">
                              <T>
                                Waiting for <Var>{tierName()}</Var>
                              </T>
                            </Badge>
                          </li>
                        )}
                      </For>
                    </ul>
                    <Button onClick={openUpgrade} class="w-full">
                      <Show
                        when={priceHint()}
                        fallback={
                          <T>
                            Upgrade to <Var>{tierName()}</Var> to activate
                          </T>
                        }
                      >
                        <T>
                          Upgrade to <Var>{tierName()}</Var> (
                          <Var>{priceHint()}</Var>) to activate
                        </T>
                      </Show>
                    </Button>
                  </div>
                </Show>
                <Button
                  onClick={() => navigate("/")}
                  class="w-full"
                  variant={
                    pendingEndpoints().length > 0 ? "outline" : "default"
                  }
                >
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
                    <T>Claim failed</T>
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
                  <T>Try again</T>
                </Button>
              </div>
            </Match>
            <Match
              when={claimState() === "idle" || claimState() === "claiming"}
            >
              <form onSubmit={handleSubmit} class="space-y-6">
                <div class="space-y-2">
                  <label
                    for="agent-claim-link"
                    class="block text-sm font-medium"
                  >
                    <T>Claim link</T>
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
                <Button type="submit" class="w-full" disabled={!canClaim()}>
                  <Show
                    when={claimState() === "claiming"}
                    fallback={<T>Claim agent</T>}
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
