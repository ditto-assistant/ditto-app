import { useNavigate, useParams } from "@solidjs/router"
import { CheckCircle, Loader2, Store, XCircle } from "lucide-solid"
import { createSignal, Match, Show, Switch } from "solid-js"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { useAcceptTryout } from "@/hooks/useAppStore"
import { msg, T, useT } from "@/i18n"

type AcceptState = "idle" | "accepting" | "success" | "error"

// TryoutAccept is the standalone landing page for an app's single tryout link
// (/apps/tryout/:token). Accepting provisions ONLY that app's isolated knowledge
// graph for the user (the app still asks separately, via the OAuth consent flow,
// before it can touch the user's main memory).
//
// The link's pre-requested scopes are advisory and chosen by the app developer;
// there is no public endpoint to preview them before redemption, so we accept
// with the safe default (no extra scopes) — the app KG alone. The user can grant
// additional scopes later from Settings → Apps. Main-KG scopes are never issued
// via a tryout link regardless of selection.
export default function TryoutAccept() {
  const t = useT()
  const params = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const acceptTryout = useAcceptTryout()
  const token = () => params.token ?? ""

  const [state, setState] = createSignal<AcceptState>("idle")
  const [errMsg, setErrMsg] = createSignal("")

  const accept = async () => {
    if (!user()?.uid) {
      setErrMsg(t(msg("Please sign in to accept this invite.")))
      setState("error")
      return
    }
    setState("accepting")
    try {
      await acceptTryout.mutate({
        token: token(),
        // Safe default: provision the app KG only. No pre-checked scopes; the
        // app must ask separately for anything beyond its own isolated memory.
        selectedScopes: [],
      })
      setState("success")
    } catch (err) {
      setErrMsg(
        err instanceof Error
          ? err.message
          : t(msg("This link is invalid, disabled, or has reached its limit."))
      )
      setState("error")
    }
  }

  return (
    <div class="flex min-h-screen items-center justify-center p-4">
      <Card class="w-full max-w-md">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <Store class="h-5 w-5" />
            <T>Try this app on Ditto</T>
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <Show when={state() !== "success"}>
            <ActingAccountChooser
              id="app-tryout"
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
              <p class="text-sm text-muted-foreground">
                <T>
                  You've been invited to try an app on Ditto. Accepting creates
                  an isolated memory the app can use for you. Your personal
                  Space stays private until you separately approve it.
                </T>
              </p>
              <Button
                class="w-full"
                disabled={state() === "accepting"}
                onClick={accept}
              >
                <Show when={state() === "accepting"}>
                  <Loader2 class="mr-2 h-4 w-4 animate-spin" />
                </Show>
                <T>Accept</T>
              </Button>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
