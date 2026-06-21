import { useNavigate, useParams } from "@solidjs/router"
import { ArrowLeftRight, CheckCircle, Loader2, XCircle } from "lucide-solid"
import { createSignal, Match, Show, Switch } from "solid-js"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { useClaimGraphTransfer } from "@/hooks/useAppStore"

type ClaimState = "idle" | "claiming" | "success" | "error"

// GraphClaim is the standalone landing page for a dedicated-graph ownership
// transfer link (/graphs/claim/:token). Claiming reparents the graph's memories
// and ownership to the signed-in account (and revokes the previous owner's keys
// scoped to it). The link is one-time and account-bound: whoever is signed in
// when they claim becomes the new owner.
export default function GraphClaim() {
  const params = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const claim = useClaimGraphTransfer()
  const token = () => params.token ?? ""

  const [state, setState] = createSignal<ClaimState>("idle")
  const [errMsg, setErrMsg] = createSignal("")

  const onClaim = async () => {
    if (!user()?.uid) {
      setErrMsg("Please sign in to claim this graph.")
      setState("error")
      return
    }
    setState("claiming")
    try {
      await claim.mutateAsync(token())
      setState("success")
    } catch (err) {
      setErrMsg(
        err instanceof Error
          ? err.message
          : "This transfer link is invalid, expired, or already claimed."
      )
      setState("error")
    }
  }

  return (
    <div class="flex min-h-screen items-center justify-center p-4">
      <Card class="w-full max-w-md">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <ArrowLeftRight class="h-5 w-5" />
            Claim a dedicated graph
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <Switch>
            <Match when={state() === "success"}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <CheckCircle class="h-10 w-10 text-green-500" />
                <p class="text-sm">
                  Done. This graph and all its memories are now in your account
                  — find it in your Memories tab and manage it under Settings →
                  Developer.
                </p>
                <Button onClick={() => navigate("/")}>Go to Ditto</Button>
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
                Someone is transferring a dedicated knowledge graph to you.
                Claiming moves the graph's memories and ownership to{" "}
                <span class="font-medium">
                  {user()?.email ?? "your account"}
                </span>
                . The previous owner's keys for it stop working.
              </p>
              <Button
                class="w-full"
                disabled={state() === "claiming"}
                onClick={onClaim}
              >
                <Show when={state() === "claiming"}>
                  <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                </Show>
                Claim this graph
              </Button>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
