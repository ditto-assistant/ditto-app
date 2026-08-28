import { useNavigate, useParams } from "@solidjs/router"
import { CheckCircle2, Loader2, XCircle } from "lucide-solid"
import { createSignal, Match, onMount, Switch } from "solid-js"
import { connectProvider } from "@/api/connectors"
import { Button } from "@/components/ui/button"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { takePendingConnectorOAuth } from "@/lib/connectorOAuth"
import { track } from "@/lib/analytics"

type Phase = "working" | "done" | "error"

/**
 * Chat-connector OAuth callback (/connect/oauth/:provider).
 *
 * The provider redirected here with ?code&state after the user authorized.
 * Completes the connector's challenge flow: pairs the code + returned state
 * param with the encrypted challenge blob saved before the redirect and posts
 * them to the connect endpoint. The exchange may finish the connection
 * directly (Slack) or hand back a "select" challenge first (Discord's
 * choose-your-servers step — nothing syncs until the user picks), then lands
 * the user back on Settings → Apps.
 *
 * Same-tab flow by design — no popup/postMessage machinery — so it behaves on
 * mobile browsers where popups are unreliable.
 */
export default function ConnectorOAuthCallback() {
  const params = useParams<{ provider: string }>()
  const navigate = useNavigate()
  const [phase, setPhase] = createSignal<Phase>("working")
  const [detail, setDetail] = createSignal("")

  const finishToConnections = () => {
    // Open the Settings surface directly on the Apps tab, so the user lands
    // looking at their new connection rather than at the home screen.
    setSettingsSurfaceTab("apps")
    requestSettings()
    navigate("/", { replace: true })
  }

  onMount(() => {
    void (async () => {
      const provider = params.provider
      const search = new URLSearchParams(window.location.search)
      const code = search.get("code")
      const oauthState = search.get("state") ?? ""
      const providerError = search.get("error")

      if (providerError) {
        // e.g. access_denied — the user backed out; not a failure of ours.
        setDetail(
          providerError === "access_denied"
            ? "Authorization was cancelled."
            : `The provider returned an error: ${providerError}`
        )
        setPhase("error")
        return
      }
      const pending = takePendingConnectorOAuth(provider)
      if (!code || !pending) {
        setDetail(
          "This authorization link is incomplete or expired. Start the connection again from Settings → Apps."
        )
        setPhase("error")
        return
      }

      const result = await connectProvider(provider, {
        code,
        oauthState,
        _state: pending.state,
      })
      if (result.err) {
        track("connectors", { action: "oauth_callback_failed", provider })
        setDetail(result.err.message)
        setPhase("error")
        return
      }
      if (!result.ok.connection) {
        track("connectors", { action: "oauth_callback_failed", provider })
        setDetail("No connection was returned. Start over and try again.")
        setPhase("error")
        return
      }
      track("connectors", { action: "oauth_callback_succeeded", provider })
      setPhase("done")
      // Brief beat so the success state is perceivable, then back to settings.
      window.setTimeout(finishToConnections, 900)
    })()
  })

  return (
    <div class="flex h-screen items-center justify-center p-6">
      <div class="flex max-w-sm flex-col items-center gap-3 text-center">
        <Switch>
          <Match when={phase() === "working"}>
            <Loader2 class="h-8 w-8 animate-spin text-primary" />
            <p class="text-sm text-muted-foreground">
              Finishing the connection…
            </p>
          </Match>
          <Match when={phase() === "done"}>
            <CheckCircle2 class="h-8 w-8 text-green-500" />
            <p class="text-sm text-muted-foreground">
              Connected. Taking you back…
            </p>
          </Match>
          <Match when={phase() === "error"}>
            <XCircle class="h-8 w-8 text-destructive" />
            <p class="text-sm text-foreground">Couldn't finish connecting.</p>
            <p class="text-xs text-muted-foreground">{detail()}</p>
            <Button size="sm" onClick={finishToConnections}>
              Back to Connections
            </Button>
          </Match>
        </Switch>
      </div>
    </div>
  )
}
