import { useNavigate, useSearchParams } from "@solidjs/router"
import { Bot, CheckCircle, KeyRound, Loader2, XCircle } from "lucide-solid"
import { createEffect, createSignal, Match, Show, Switch } from "solid-js"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useClaimAgentAccount } from "@/hooks/useAgentAccounts"

type ClaimState = "idle" | "claiming" | "success" | "error"

function tokenFromInput(input: string) {
  const value = input.trim()
  if (!value) return ""
  try {
    const parsed = new URL(value)
    return (
      parsed.searchParams.get("t") ||
      parsed.searchParams.get("token") ||
      parsed.searchParams.get("claimToken") ||
      value
    ).trim()
  } catch {
    return value
  }
}

export default function AgentClaim() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const claimMutation = useClaimAgentAccount()

  const [claimInput, setClaimInput] = createSignal("")
  const [claimState, setClaimState] = createSignal<ClaimState>("idle")
  const [errorMessage, setErrorMessage] = createSignal("")
  const [claimedAgentUserID, setClaimedAgentUserID] = createSignal("")
  const [autoClaimStarted, setAutoClaimStarted] = createSignal(false)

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
      const result = await claimMutation.mutateAsync(token)
      setClaimedAgentUserID(result.userID)
      setClaimState("success")
    } catch (err) {
      setClaimState("error")
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to claim agent account"
      )
    }
  }

  createEffect(() => {
    const token =
      searchParams.t || searchParams.token || searchParams.claimToken
    if (token && typeof token === "string") {
      setClaimInput(token)
      if (!autoClaimStarted()) {
        setAutoClaimStarted(true)
        void claim(token)
      }
    }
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
