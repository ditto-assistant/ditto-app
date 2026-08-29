import { useNavigate, useParams } from "@solidjs/router"
import { CheckCircle2, Loader2, XCircle } from "lucide-solid"
import { createSignal, For, Match, onMount, Show, Switch } from "solid-js"
import { type Challenge, connectProvider } from "@/api/connectors"
import { Button } from "@/components/ui/button"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import {
  markConnectorOAuthComplete,
  takePendingConnectorOAuth,
  wasConnectorOAuthCompleted,
} from "@/lib/connectorOAuth"
import { nextConnectorChallengeSelection } from "@/lib/connectorChallengeSelection"
import { track } from "@/lib/analytics"

type Phase = "working" | "choose" | "done" | "error"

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
  const [selectChallenge, setSelectChallenge] = createSignal<Challenge | null>(
    null
  )
  const [picked, setPicked] = createSignal<Set<string>>(new Set())
  const [submitting, setSubmitting] = createSignal(false)

  const authorizationCode = (): string =>
    new URLSearchParams(window.location.search).get("code") ?? ""

  const finishToConnections = () => {
    // Open the Settings surface directly on the Apps tab, so the user lands
    // looking at their new connection rather than at the home screen.
    setSettingsSurfaceTab("apps")
    requestSettings()
    navigate("/", { replace: true })
  }

  const succeed = (code: string) => {
    markConnectorOAuthComplete(params.provider, code)
    track("connectors", {
      action: "oauth_callback_succeeded",
      provider: params.provider,
    })
    setPhase("done")
    // Brief beat so the success state is perceivable, then back to settings.
    window.setTimeout(finishToConnections, 900)
  }

  const fail = (message: string) => {
    track("connectors", {
      action: "oauth_callback_failed",
      provider: params.provider,
    })
    setDetail(message)
    setPhase("error")
  }

  const togglePick = (id: string) => {
    setPicked((prev) =>
      nextConnectorChallengeSelection(
        prev,
        id,
        selectChallenge()?.multiSelect !== false
      )
    )
  }

  // Submits the "select" challenge answer (e.g. chosen Discord servers) as the
  // comma-joined option ids under the challenge's field.
  const submitSelection = async () => {
    const ch = selectChallenge()
    if (!ch || picked().size === 0) return
    const code = authorizationCode()
    setSubmitting(true)
    try {
      const result = await connectProvider(params.provider, {
        [ch.field]: [...picked()].join(","),
        _state: ch.state,
      })
      if (result.err) {
        fail(result.err.message)
        return
      }
      if (!result.ok.connection) {
        fail("No connection was returned. Start over and try again.")
        return
      }
      succeed(code)
    } finally {
      setSubmitting(false)
    }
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
      if (!pending && code && wasConnectorOAuthCompleted(provider, code)) {
        // This tab already exchanged THIS code. The pending state is single-use,
        // so a repeat load of the callback URL would otherwise report the
        // finished connection as expired. Show it for what it is and move on.
        setPhase("done")
        window.setTimeout(finishToConnections, 900)
        return
      }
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
        fail(result.err.message)
        return
      }
      // A follow-up "select" challenge (Discord: pick which servers to import)
      // pauses the flow for explicit user choice — nothing has synced yet.
      const ch = result.ok.challenge
      if (ch?.kind === "select" && (ch.options?.length ?? 0) > 0) {
        setSelectChallenge(ch)
        setPhase("choose")
        return
      }
      if (!result.ok.connection) {
        fail("No connection was returned. Start over and try again.")
        return
      }
      succeed(code)
    })()
  })

  return (
    <div class="flex h-screen items-center justify-center p-6">
      <div class="flex w-full max-w-sm flex-col items-center gap-3 text-center">
        <Switch>
          <Match when={phase() === "working"}>
            <Loader2 class="h-8 w-8 animate-spin text-primary" />
            <p class="text-sm text-muted-foreground">
              Finishing the connection…
            </p>
          </Match>
          <Match when={phase() === "choose"}>
            <div class="w-full space-y-3 text-left">
              <p class="text-sm font-medium">{selectChallenge()?.prompt}</p>
              <div class="max-h-72 space-y-1 overflow-y-auto rounded-lg border p-2">
                <For each={selectChallenge()?.options ?? []}>
                  {(opt) => (
                    <label class="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent/50">
                      <input
                        type={
                          selectChallenge()?.multiSelect === false
                            ? "radio"
                            : "checkbox"
                        }
                        name={
                          selectChallenge()?.multiSelect === false
                            ? selectChallenge()?.field
                            : undefined
                        }
                        class="h-4 w-4 accent-primary"
                        checked={picked().has(opt.id)}
                        onChange={() => togglePick(opt.id)}
                        disabled={submitting()}
                      />
                      <span class="truncate">{opt.label}</span>
                    </label>
                  )}
                </For>
              </div>
              <div class="flex items-center justify-between gap-2">
                <p class="text-xs text-muted-foreground">
                  {picked().size} selected
                </p>
                <div class="flex gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={finishToConnections}
                    disabled={submitting()}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void submitSelection()}
                    disabled={picked().size === 0 || submitting()}
                  >
                    <Show when={submitting()}>
                      <Loader2
                        class="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    </Show>
                    Import selected
                  </Button>
                </div>
              </div>
            </div>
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
