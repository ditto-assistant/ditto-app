import { useNavigate, useSearchParams } from "@solidjs/router"
import { Bot, CheckCircle, KeyRound, Loader2, XCircle } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  type AccessibleKnowledgeGraph,
  knowledgeGraphLabel,
} from "@/api/accessibleKnowledgeGraphs"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useClaimAgentAccount } from "@/hooks/useAgentAccounts"
import { useAuth } from "@/hooks/useAuth"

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
  // Destination graph for the agent's memories ("" = main). Picked from the
  // user's OWN dedicated graphs so a CI/agent's saves land there, not main.
  const [destGraph, setDestGraph] = createSignal("")

  const kgQuery = useAccessibleKnowledgeGraphs()
  const ownedGraphs = createMemo<AccessibleKnowledgeGraph[]>(() =>
    kgQuery.isLoading || kgQuery.isPending
      ? []
      : (kgQuery.data?.knowledgeGraphs ?? []).filter(
          (kg) => kg.owned && kg.canWrite && !kg.isMain
        )
  )

  const claim = async (rawValue: string) => {
    const token = tokenFromInput(rawValue)
    if (!token) return
    if (token.startsWith("ditto_mcp_")) {
      setClaimState("error")
      setErrorMessage("Use the claim link from the agent, not the MCP API key.")
      return
    }

    setClaimState("claiming")
    setErrorMessage("")
    try {
      const result = await claimMutation.mutateAsync({
        claimToken: token,
        graph: destGraph() || undefined,
      })
      setClaimedAgentUserID(result.userID)
      setClaimState("success")
    } catch (err) {
      setClaimState("error")
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to claim agent account"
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
    // Wait for the graph list, then: if the user has dedicated graphs to choose
    // from, DON'T auto-claim — let them pick a destination first (prefilled
    // token). With no graphs to choose, keep the one-click claim-to-main path.
    if (kgQuery.isLoading || kgQuery.isPending) return
    if (ownedGraphs().length > 0) {
      autoClaimAttempted = true
      return
    }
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
          <CardTitle class="text-2xl">Claim Agent Account</CardTitle>
          <p class="text-sm text-muted-foreground mt-2">
            Open the agent's claim link to attach it to your Ditto login.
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
                  <h3 class="text-lg font-semibold">Agent Account Claimed</h3>
                  <p class="text-sm text-muted-foreground mt-1 break-all">
                    {claimedAgentUserID()}
                  </p>
                </div>
                <Button onClick={() => navigate("/")} class="w-full">
                  Go to Ditto
                </Button>
              </div>
            </Match>
            <Match when={claimState() === "error"}>
              <div class="text-center space-y-4 py-4">
                <div class="flex justify-center">
                  <XCircle class="h-16 w-16 text-destructive" />
                </div>
                <div>
                  <h3 class="text-lg font-semibold">Claim Failed</h3>
                  <p class="text-sm text-muted-foreground mt-1">
                    {errorMessage() ||
                      "Check the claim link and make sure it has not been claimed."}
                  </p>
                </div>
                <Button
                  onClick={() => {
                    setClaimState("idle")
                    setErrorMessage("")
                  }}
                  class="w-full"
                >
                  Try Again
                </Button>
              </div>
            </Match>
            <Match
              when={claimState() === "idle" || claimState() === "claiming"}
            >
              <form onSubmit={handleSubmit} class="space-y-6">
                <div class="space-y-2">
                  <label for="agent-claim-link" class="text-sm font-medium">
                    Claim Link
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
                      aria-label="Agent claim link"
                    />
                  </div>
                </div>
                <Show when={ownedGraphs().length > 0}>
                  <div class="space-y-2">
                    <label for="agent-claim-graph" class="text-sm font-medium">
                      Write memories to
                    </label>
                    <select
                      id="agent-claim-graph"
                      value={destGraph()}
                      onChange={(e) => setDestGraph(e.currentTarget.value)}
                      class="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                      aria-label="Destination knowledge graph for this agent"
                    >
                      <option value="">Main memory</option>
                      <For each={ownedGraphs()}>
                        {(kg) => (
                          <option value={kg.appID}>
                            {knowledgeGraphLabel(kg)}
                          </option>
                        )}
                      </For>
                    </select>
                    <p class="text-xs text-muted-foreground">
                      A dedicated graph keeps this agent's memories isolated
                      from your main memory.
                    </p>
                  </div>
                </Show>
                <Button
                  type="submit"
                  class="w-full"
                  disabled={!claimInput().trim() || claimState() === "claiming"}
                >
                  <Show
                    when={claimState() === "claiming"}
                    fallback="Claim Account"
                  >
                    <Loader2 class="h-4 w-4 mr-2 animate-spin" />
                    Claiming...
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
