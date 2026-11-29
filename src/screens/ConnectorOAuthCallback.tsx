import { useLocation, useNavigate, useParams } from "@solidjs/router"
import { CheckCircle2, Loader2, XCircle } from "lucide-solid"
import { createSignal, For, Match, onSettled, Show, Switch } from "solid-js"
import {
  type Challenge,
  type ConnectOutcome,
  connectProvider,
} from "@/api/connectors"
import { Button } from "@/components/ui/button"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import {
  isConnectorOAuthPopupTab,
  markConnectorOAuthComplete,
  signalConnectorOAuthPopupDone,
  takePendingConnectorOAuth,
  takePopupConnectorOAuth,
  wasConnectorOAuthCompleted,
} from "@/lib/connectorOAuth"
import { closeConnectionWindow } from "@/lib/connectionWindow"
import { nextConnectorChallengeSelection } from "@/lib/connectorChallengeSelection"
import { track } from "@/lib/analytics"
import { announceConnectionBonus } from "@/lib/connectionBonus"
import { formatDollarBalance } from "@/lib/billingFormat"
import { msg, useT } from "@/i18n"
import { takeOnboardingReturn } from "@/lib/onboardingReturn"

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
 * Same-tab flow by design, so it behaves on mobile browsers where popups are
 * unreliable. The one exception is conversational onboarding, where nothing
 * leaves the chat (DITTO-2778): there the authorize page opened in a pop-out,
 * and this screen tells the chat how it ended and closes itself instead.
 */
export default function ConnectorOAuthCallback() {
  const params = useParams<{ provider: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const t = useT()
  const [phase, setPhase] = createSignal<Phase>("working")
  const [detail, setDetail] = createSignal("")
  const [selectChallenge, setSelectChallenge] = createSignal<Challenge | null>(
    null
  )
  const [picked, setPicked] = createSignal<Set<string>>(new Set())
  const [submitting, setSubmitting] = createSignal(false)
  const [bonus, setBonus] = createSignal(0)
  // A pop-out opened by the setup chat, known once its pending state is read.
  // A plain value for the logic, which reads it in the same tick it is set
  // (a signal write lands at the next flush); a signal for the view.
  // The callback below reads it in the tick it learns it, so it is passed
  // along as an argument too: a signal write lands at the next flush.
  const [popup, setPopup] = createSignal(false)

  const authorizationCode = (): string =>
    new URLSearchParams(location.search).get("code") ?? ""

  const finishToConnections = (
    asPopup: boolean,
    outcome: "connected" | "failed"
  ) => {
    // A pop-out ends here: the chat that opened it is still where it was. A
    // failure was already reported when it was shown (fail), so its Close
    // only closes.
    if (asPopup) {
      if (phase() !== "error")
        signalConnectorOAuthPopupDone(params.provider, outcome)
      closeConnectionWindow()
      return
    }
    // A trip that started in onboarding goes back to the step it came from.
    // This screen can be mounted by the slim /connect shell, which has no
    // /onboarding route, so leave with a real navigation.
    const onboarding = takeOnboardingReturn()
    if (onboarding) {
      window.location.assign(onboarding)
      return
    }
    // Open the Settings surface directly on the Apps tab, so the user lands
    // looking at their new connection rather than at the home screen.
    setSettingsSurfaceTab("apps")
    requestSettings()
    navigate("/", { replace: true })
  }

  const succeed = (code: string, outcome: ConnectOutcome, asPopup: boolean) => {
    markConnectorOAuthComplete(params.provider, code)
    setBonus(outcome.connectionBonus)
    announceConnectionBonus(
      outcome.connectionBonus,
      outcome.connection?.displayName ||
        outcome.connection?.name ||
        params.provider,
      t
    )
    track("connectors", {
      action: "oauth_callback_succeeded",
      provider: params.provider,
    })
    setPhase("done")
    // A pop-out tells the chat now, so closing it during the beat below
    // loses nothing; only the close waits.
    if (asPopup) signalConnectorOAuthPopupDone(params.provider, "connected")
    // Brief beat so the success state is perceivable, then back to settings.
    // A granted bonus is also shown on this screen and held a little longer:
    // the toast is page-local, and an onboarding return leaves with a full
    // navigation that would cut it off.
    window.setTimeout(
      () =>
        asPopup
          ? closeConnectionWindow()
          : finishToConnections(false, "connected"),
      outcome.connectionBonus > 0 ? 2500 : 900
    )
  }

  /**
   * Why the callback did not finish. Bounded on purpose: it rides along as a
   * Plausible prop, so it has to be a small, stable set rather than a free-text
   * message (which is unbounded user/provider text and would blow the property
   * cardinality). The user-facing wording stays in `detail`.
   */
  type FailReason =
    // The user backed out at the provider's authorize page (access_denied).
    | "cancelled"
    // The provider redirected back with some other ?error=.
    | "provider_error"
    // No ?code, or no pending challenge state to pair it with.
    | "missing_state"
    // The connect exchange itself returned an error.
    | "exchange_error"
    // The exchange succeeded but handed back neither a challenge nor a connection.
    | "no_connection"

  /**
   * The ONLY way to enter the error phase.
   *
   * It used to be one of three: two branches (a provider ?error=, and the
   * missing/expired state case) called `setPhase("error")` inline and fired no
   * event at all. `oauth_callback_failed` therefore read ZERO in Plausible
   * while the missing-state branch was showing "couldn't finish connecting" to
   * every user finishing a Slack or Discord connection (#2328) — the metric
   * looked healthy precisely where the product was broken, so nothing caught it
   * until a user said so.
   *
   * Keeping `setPhase("error")` in one place is the part that lasts: a new
   * failure branch cannot be added without a reason, and so cannot be silent.
   */
  const fail = (reason: FailReason, message: string, asPopup = popup()) => {
    track("connectors", {
      action: "oauth_callback_failed",
      provider: params.provider,
      reason,
    })
    setDetail(message)
    setPhase("error")
    // The chat should not wait on a pop-out that will not connect.
    if (asPopup) signalConnectorOAuthPopupDone(params.provider, "failed")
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
        fail("exchange_error", result.err.message)
        return
      }
      if (!result.ok.connection) {
        fail(
          "no_connection",
          "No connection was returned. Start over and try again."
        )
        return
      }
      succeed(code, result.ok, popup())
    } finally {
      setSubmitting(false)
    }
  }

  onSettled(() => {
    void (async () => {
      const provider = params.provider
      const search = new URLSearchParams(location.search)
      const code = search.get("code")
      const oauthState = search.get("state") ?? ""
      const providerError = search.get("error")

      if (providerError) {
        // Ends a pop-out's attempt and says whether this window is one. A
        // same-tab attempt keeps its state, so going back to the provider's
        // page and trying again still finishes. An error without `state`
        // binds to no pop-out (takePopupConnectorOAuth).
        const asPopup =
          takePopupConnectorOAuth(provider, oauthState) !== null ||
          isConnectorOAuthPopupTab(provider)
        setPopup(asPopup)
        // access_denied is the user backing out, not a failure of ours — but it
        // still ends the callback, so it is tracked and told apart by `reason`
        // rather than left out. A metric you have to remember is incomplete is
        // worse than one you can filter.
        const cancelled = providerError === "access_denied"
        fail(
          cancelled ? "cancelled" : "provider_error",
          cancelled
            ? "Authorization was cancelled."
            : `The provider returned an error: ${providerError}`,
          asPopup
        )
        return
      }
      const pending = takePendingConnectorOAuth(provider, oauthState)
      // A reload of a pop-out's callback has no pending state left, but the
      // tab still knows it is one.
      const asPopup =
        pending?.popup === true || isConnectorOAuthPopupTab(provider)
      setPopup(asPopup)
      if (!pending && code && wasConnectorOAuthCompleted(provider, code)) {
        // This tab already exchanged THIS code. The pending state is single-use,
        // so a repeat load of the callback URL would otherwise report the
        // finished connection as expired. Show it for what it is and move on.
        setPhase("done")
        window.setTimeout(() => finishToConnections(asPopup, "connected"), 900)
        return
      }
      if (!code || !pending) {
        fail(
          "missing_state",
          "This authorization link is incomplete or expired. Start the connection again from Settings → Apps.",
          asPopup
        )
        return
      }

      const result = await connectProvider(provider, {
        code,
        oauthState,
        _state: pending.state,
      })
      if (result.err) {
        fail("exchange_error", result.err.message, asPopup)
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
        fail(
          "no_connection",
          "No connection was returned. Start over and try again.",
          asPopup
        )
        return
      }
      succeed(code, result.ok, asPopup)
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
                    onClick={() => finishToConnections(popup(), "failed")}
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
              <Show
                when={popup()}
                fallback={t(msg("Connected. Taking you back…"))}
              >
                {t(msg("Connected. You can go back to the chat."))}
              </Show>
            </p>
            <Show when={bonus() > 0}>
              <p
                class="text-sm font-medium"
                data-testid="oauth-connection-bonus"
              >
                {t(msg("You earned {{amount}} free credits."), {
                  amount: formatDollarBalance(bonus()),
                })}
              </p>
            </Show>
          </Match>
          <Match when={phase() === "error"}>
            <XCircle class="h-8 w-8 text-destructive" />
            <p class="text-sm text-foreground">Couldn't finish connecting.</p>
            <p class="text-xs text-muted-foreground">{detail()}</p>
            <Button
              size="sm"
              onClick={() => finishToConnections(popup(), "failed")}
            >
              <Show when={popup()} fallback="Back to Connections">
                {t(msg("Close"))}
              </Show>
            </Button>
          </Match>
        </Switch>
      </div>
    </div>
  )
}
