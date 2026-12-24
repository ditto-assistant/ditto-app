import { useQueryClient } from "@tanstack/solid-query"
import { useNavigate, useParams } from "@solidjs/router"
import { CheckCircle, Loader2, Store, XCircle } from "lucide-solid"
import { createMemo, createSignal, Match, Show, Switch } from "solid-js"
import { acceptAppInvite } from "@/api/appStore"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { useMyAppInvites } from "@/hooks/useAppStore"
import { queryData } from "@/lib/queryData"
import { msg, T, useT, Var } from "@/i18n"

type AcceptState = "idle" | "accepting" | "success" | "error"

// AppInviteAccept is the standalone TestFlight-style invite landing page
// (/apps/invite/:token). It shows who invited the user — including the
// requesting admin's email when the invite was addressed to them — and accepting
// provisions only that app's isolated knowledge graph (the app must still ask
// separately before it can touch the user's main memory).
export default function AppInviteAccept() {
  const t = useT()
  const params = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const token = () => params.token ?? ""

  const [state, setState] = createSignal<AcceptState>("idle")
  const [errMsg, setErrMsg] = createSignal("")

  // Best-effort context: if this invite was addressed to the signed-in user by
  // email/username, it appears in their invite list with the app + admin info.
  const invites = useMyAppInvites()
  const match = createMemo(() => {
    if (invites.isPending) return undefined
    return queryData(invites)?.invites.find((i) => i.token === token())
  })

  const accept = async () => {
    if (!user()?.uid) {
      setErrMsg(t(msg("Please sign in to accept this invite.")))
      setState("error")
      return
    }
    setState("accepting")
    const result = await acceptAppInvite(token())
    if (result.err) {
      setErrMsg(
        result.err instanceof Error
          ? result.err.message
          : t(msg("This invite is invalid or has already been used."))
      )
      setState("error")
      return
    }
    // Accepting provisioned a new app KG and consumed the invite: refresh the
    // invite list and the accessible-graphs list so the UI reflects both.
    queryClient.invalidateQueries({ queryKey: ["myAppInvites"] })
    queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
    setState("success")
  }

  return (
    <div class="flex min-h-screen items-center justify-center p-4">
      <Card class="w-full max-w-md">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <Store class="h-5 w-5" />
            <T>App invitation</T>
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <Show when={state() !== "success"}>
            <ActingAccountChooser
              id="app-invite"
              heading={<T>Accepting as</T>}
              disabled={state() === "accepting"}
              onBeforeSwitch={() => {
                setErrMsg("")
                setState("idle")
              }}
            />
          </Show>
          <Switch>
            <Match when={state() === "success"}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <CheckCircle class="h-10 w-10 text-green-500" />
                <p class="text-sm">
                  <T>
                    Connected. The app now has its own isolated memory for you.
                    It will ask separately before it can read your personal
                    Space.
                  </T>
                </p>
                <Button onClick={() => navigate("/")}>
                  <T>Go to Ditto</T>
                </Button>
              </div>
            </Match>

            <Match when={state() === "error"}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <XCircle class="h-10 w-10 text-destructive" />
                <p class="text-sm text-muted-foreground">{errMsg()}</p>
                <Button variant="outline" onClick={() => navigate("/")}>
                  <T>Back to Ditto</T>
                </Button>
              </div>
            </Match>

            <Match when={state() === "idle" || state() === "accepting"}>
              <Show
                when={match()}
                fallback={
                  <p class="text-sm text-muted-foreground">
                    <T>
                      You've been invited to try an app on Ditto. Accepting
                      creates an isolated memory the app can use for you — your
                      personal Space stays private until you separately approve
                      it.
                    </T>
                  </p>
                }
              >
                <div class="space-y-1">
                  <p class="text-sm">
                    <span class="font-medium">
                      {match()?.appName || match()?.appId}
                    </span>{" "}
                    <T>invited you to try their app.</T>
                  </p>
                  <Show when={match()?.adminEmail}>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Invited by <Var>{match()?.adminEmail}</Var>
                      </T>
                    </p>
                  </Show>
                  <p class="pt-1 text-xs text-muted-foreground">
                    <T>
                      Accepting creates an isolated memory for this app. It must
                      ask separately before it can touch your personal Space.
                    </T>
                  </p>
                </div>
              </Show>
              <Button
                class="w-full"
                disabled={state() === "accepting"}
                onClick={accept}
              >
                <Show when={state() === "accepting"}>
                  <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                </Show>
                <T>Accept invitation</T>
              </Button>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
