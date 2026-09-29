import { useNavigate, useSearchParams } from "@solidjs/router"
import { CheckCircle2, Loader2, MessageSquare, XCircle } from "lucide-solid"
import { createSignal, Match, Show, Switch } from "solid-js"
// The identity-link endpoint is provider-agnostic (POST /api/v2/identity-links/
// consume); it lives in api/slack.ts because Slack shipped first.
import { consumeIdentityLink } from "@/api/slack"
import { ActingAccountChooser } from "@/components/ActingAccountChooser"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"

type LinkState = "idle" | "linking" | "success" | "error"

// DiscordLinkScreen is the landing page for a Discord identity-link URL
// (/connect/discord-link?token=…). The bot sends this link privately (ephemeral,
// so no one else in the server can see it) when an unlinked user runs /ditto, so
// their Ditto account can be tied to their Discord identity and the bot answers
// from THEIR memories instead of the installer's. The route is wrapped in
// AuthenticatedRoute, so a signed-out visitor is bounced to login (preserving
// this URL) and returns here to finish linking.
//
// Linking waits for an explicit button press: with several accounts signed in
// on this device, the user first confirms (or switches) which Ditto account the
// Discord identity is tied to.
export default function DiscordLinkScreen() {
  const t = useT()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { user, isLoading } = useAuth()

  const token = () => {
    const t = searchParams.token
    return Array.isArray(t) ? (t[0] ?? "") : (t ?? "")
  }

  const [state, setState] = createSignal<LinkState>("idle")
  const [errMsg, setErrMsg] = createSignal("")
  const [accountChangePending, setAccountChangePending] = createSignal(false)

  const canLink = () =>
    state() === "idle" &&
    !isLoading() &&
    !!user()?.uid &&
    !accountChangePending()

  const link = async () => {
    if (!canLink()) return
    setErrMsg("")
    setState("linking")
    try {
      await consumeIdentityLink(token())
      setState("success")
    } catch (err) {
      setErrMsg(
        err instanceof Error
          ? err.message
          : t(msg("This link is invalid, expired, or already used."))
      )
      setState("error")
    }
  }

  return (
    <div class="flex min-h-screen items-center justify-center p-4">
      <Card class="w-full max-w-md">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <MessageSquare class="h-5 w-5" />
            <T>Link your Discord account</T>
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-4">
          <Switch>
            <Match when={!token()}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <XCircle class="h-10 w-10 text-destructive" />
                <p class="text-sm text-muted-foreground">
                  <T>This link is missing its token.</T>
                </p>
                <Button variant="outline" onClick={() => navigate("/")}>
                  <T>Back to Ditto</T>
                </Button>
              </div>
            </Match>

            <Match when={state() === "success"}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <CheckCircle2 class="h-10 w-10 text-green-500" />
                <p class="text-sm">
                  <T>
                    Your Discord account is linked. Head back to Discord and run
                  </T>{" "}
                  <code>/ditto</code> <T>again.</T>
                </p>
                <Button class="w-full" onClick={() => navigate("/")}>
                  <T>Done</T>
                </Button>
              </div>
            </Match>

            <Match when={true}>
              <ActingAccountChooser
                id="discord-link"
                heading={<T>Linking to</T>}
                disabled={state() === "linking"}
                onBeforeSwitch={() => {
                  setErrMsg("")
                  setState("idle")
                }}
                onPendingChange={setAccountChangePending}
              />

              <Show
                when={state() === "error"}
                fallback={
                  <div class="space-y-3">
                    <p class="text-sm text-muted-foreground">
                      <T>
                        Your Discord identity will be tied to this Ditto
                        account. Switch accounts first if this isn't the one you
                        want.
                      </T>
                    </p>
                    <Button
                      class="w-full"
                      disabled={!canLink()}
                      onClick={() => void link()}
                    >
                      <Show
                        when={state() === "linking"}
                        fallback={<T>Link Discord to this account</T>}
                      >
                        <Loader2 class="h-4 w-4 animate-spin" />
                        <T>Linking…</T>
                      </Show>
                    </Button>
                  </div>
                }
              >
                <div class="flex flex-col items-center gap-3 py-4 text-center">
                  <XCircle class="h-10 w-10 text-destructive" />
                  <p class="text-sm text-muted-foreground">{errMsg()}</p>
                  <Button variant="outline" onClick={() => navigate("/")}>
                    <T>Back to Ditto</T>
                  </Button>
                </div>
              </Show>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
