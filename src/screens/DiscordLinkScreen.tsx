import { useNavigate, useSearchParams } from "@solidjs/router"
import { CheckCircle2, Loader2, MessageSquare, XCircle } from "lucide-solid"
import { createEffect, createSignal, Match, Switch } from "solid-js"
// The identity-link endpoint is provider-agnostic (POST /api/v2/identity-links/
// consume); it lives in api/slack.ts because Slack shipped first.
import { consumeIdentityLink } from "@/api/slack"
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

  // Auto-consume the link once we have a signed-in user and a token.
  createEffect(() => {
    if (isLoading()) return
    if (!user()?.uid) return
    if (state() !== "idle") return

    if (!token()) {
      setErrMsg(t(msg("This link is missing its token.")))
      setState("error")
      return
    }

    setState("linking")
    consumeIdentityLink(token())
      .then(() => setState("success"))
      .catch((err) => {
        setErrMsg(
          err instanceof Error
            ? err.message
            : t(msg("This link is invalid, expired, or already used."))
        )
        setState("error")
      })
  })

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

            <Match when={state() === "error"}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <XCircle class="h-10 w-10 text-destructive" />
                <p class="text-sm text-muted-foreground">{errMsg()}</p>
                <Button variant="outline" onClick={() => navigate("/")}>
                  <T>Back to Ditto</T>
                </Button>
              </div>
            </Match>

            <Match when={state() === "idle" || state() === "linking"}>
              <div class="flex flex-col items-center gap-3 py-4 text-center">
                <Loader2 class="h-8 w-8 animate-spin text-muted-foreground" />
                <p class="text-sm text-muted-foreground">
                  <T>Linking your Discord account to</T>{" "}
                  <span class="font-medium">
                    {user()?.email ?? t(msg("your Ditto account"))}
                  </span>
                  …
                </p>
              </div>
            </Match>
          </Switch>
        </CardContent>
      </Card>
    </div>
  )
}
