import { useNavigate, useParams } from "@solidjs/router"
import { Check, Copy, KeyRound, Loader2, XCircle } from "lucide-solid"
import { createMemo, createSignal, Match, Show, Switch } from "solid-js"
import type { KgKeyClaimResult } from "@/api/kgKeyClaims"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { useClaimKgKey, useKgKeyClaimPreview } from "@/hooks/useKgKeyClaim"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"

type ClaimState = "idle" | "claiming" | "success" | "error"

// KgKeyClaim is the standalone landing page for an agent-native API key claim
// link (/kg/claim/:token). An agent created a dedicated graph and handed the
// owner this URL instead of a raw key; here the owner (after SSO) redeems it and
// the scoped key is minted + shown ONCE, with one-click copy / .env export. The
// secret is only ever seen here, never in the agent's output.
export default function KgKeyClaim() {
  const params = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const claim = useClaimKgKey()
  const token = () => params.token ?? ""
  const preview = useKgKeyClaimPreview(token)

  const [state, setState] = createSignal<ClaimState>("idle")
  const [errMsg, setErrMsg] = createSignal("")
  const [minted, setMinted] = createSignal<KgKeyClaimResult | null>(null)
  const [copiedKey, setCopiedKey] = createSignal(false)
  const [copiedEnv, setCopiedEnv] = createSignal(false)

  const graphName = createMemo(() =>
    preview.isLoading || preview.isPending
      ? ""
      : (preview.data?.graphName ?? preview.data?.appID ?? "")
  )
  const agentId = createMemo(() =>
    preview.isLoading || preview.isPending
      ? ""
      : (preview.data?.managedByAgentId ?? "")
  )

  const onClaim = async () => {
    if (!user()?.uid) {
      setErrMsg("Please sign in to claim this key.")
      setState("error")
      return
    }
    setState("claiming")
    try {
      const res = await claim.mutateAsync(token())
      setMinted(res ?? null)
      setState("success")
    } catch (err) {
      setErrMsg(
        err instanceof Error
          ? err.message
          : "This claim link is invalid, expired, or already used."
      )
      setState("error")
    }
  }

  const copyKey = async () => {
    const k = minted()?.apiKey
    if (!k) return
    await copyTextToClipboard(k)
    setCopiedKey(true)
    setTimeout(() => setCopiedKey(false), 2000)
  }
  const copyEnv = async () => {
    const snippet = minted()?.envSnippet
    if (!snippet) return
    await copyTextToClipboard(snippet)
    setCopiedEnv(true)
    setTimeout(() => setCopiedEnv(false), 2000)
  }

  return (
    <div class="flex min-h-screen items-center justify-center p-4">
      <Card class="w-full max-w-md">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <KeyRound class="h-5 w-5" />
            Claim your graph API key
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <Switch>
            <Match when={state() === "success" && minted()}>
              <div class="space-y-3">
                <p class="text-sm">
                  Your CI/agent key is ready. Copy it now —{" "}
                  <span class="font-medium">you won't see it again.</span> It's
                  scoped to this graph only and can never touch your main
                  memory.
                </p>
                <div class="flex items-center gap-2">
                  <code class="flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">
                    {minted()?.apiKey}
                  </code>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={copyKey}
                    aria-label="Copy key"
                  >
                    <Show
                      when={copiedKey()}
                      fallback={<Copy class="h-3.5 w-3.5" />}
                    >
                      <Check class={cn("h-3.5 w-3.5 text-primary")} />
                    </Show>
                  </Button>
                </div>
                <div class="rounded-md border border-border p-2.5">
                  <p class="mb-1.5 text-xs text-muted-foreground">
                    Paste into your CI secrets / .env:
                  </p>
                  <div class="flex items-center gap-2">
                    <code class="flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-xs">
                      {minted()?.envSnippet}
                    </code>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={copyEnv}
                      aria-label="Copy .env snippet"
                    >
                      <Show
                        when={copiedEnv()}
                        fallback={<Copy class="h-3.5 w-3.5" />}
                      >
                        <Check class={cn("h-3.5 w-3.5 text-primary")} />
                      </Show>
                    </Button>
                  </div>
                </div>
                <Button class="w-full" onClick={() => navigate("/")}>
                  Done
                </Button>
              </div>
            </Match>

            <Match when={state() === "error"}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <XCircle class="h-10 w-10 text-destructive" />
                <p class="text-sm text-muted-foreground">{errMsg()}</p>
                <Button variant="outline" onClick={() => navigate("/")}>
                  Back to Ditto
                </Button>
              </div>
            </Match>

            <Match when={state() === "idle" || state() === "claiming"}>
              <p class="text-sm text-muted-foreground">
                An agent created a dedicated knowledge graph
                <Show when={graphName()}>
                  {" "}
                  <span class="font-medium">{graphName()}</span>
                </Show>{" "}
                and needs a key scoped to it. Claiming mints a CI/agent key
                bound to{" "}
                <span class="font-medium">
                  {user()?.email ?? "your account"}
                </span>
                , shown only here — never to the agent.
                <Show when={agentId()}>
                  <span class="mt-2 block text-xs">
                    Requested by <span class="font-mono">{agentId()}</span>.
                  </span>
                </Show>
              </p>
              <Button
                class="w-full"
                disabled={state() === "claiming"}
                onClick={onClaim}
              >
                <Show when={state() === "claiming"}>
                  <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                </Show>
                Claim key
              </Button>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
