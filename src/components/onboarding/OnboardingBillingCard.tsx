import { CreditCard, Loader2, Zap } from "lucide-solid"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  createMemo,
  createSignal,
  createUniqueId,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { getAutoTopUp, setupAutoTopUp, updateAutoTopUp } from "@/api/autoTopUp"
import { FLAG_ONBOARDING_CARD_TOP_UP } from "@/api/features"
import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import { getResourceSubscription } from "@/api/resourceSubscriptions"
import { Button } from "@/components/ui/button"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { useAuth } from "@/hooks/useAuth"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useCachedRolloutHalf } from "@/hooks/useFeatures"
import { useFlagExposure } from "@/hooks/useFlagExposure"
import {
  useOnboardingProfile,
  usePatchOnboardingProfile,
} from "@/hooks/useOnboardingProfile"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT, Var } from "@/i18n"
import {
  clearCardAskHandoff,
  markCardAskHandoff,
  peekCardAskHandoff,
} from "@/lib/billingHandoff"
import { SETUP_BILLING_STEP } from "@/lib/conversationalOnboarding"
import { notifyError } from "@/lib/errors"
import { invalidateBillingQueries } from "@/lib/invalidateBillingQueries"
import { effectiveOnboardingProfile } from "@/lib/onboardingLocalState"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { useConversationalOnboarding } from "./conversationalOnboardingState"
import {
  alreadyPays,
  balanceAsDollars,
  CARD_ASK_AUTO_TOP_UP,
  cardAskAllowed,
  cardAskFeeCents,
  cardAskStage,
  centsAsDollars,
  chargesNow,
  freeCreditsLeft,
  hasUsefulReply,
} from "./onboardingBillingRules"
import { reportSetupWrite } from "./reportSetupWrite"
import "./onboardingBillingCard.css"

/** Stripe can send the payer back before its webhook saves the card. */
const RETURN_SETTLE_MS = 12_000
const RETURN_POLL_MS = 2_000

const REFILL = centsAsDollars(CARD_ASK_AUTO_TOP_UP.amountCents)
const THRESHOLD = centsAsDollars(CARD_ASK_AUTO_TOP_UP.thresholdCents)
const MONTHLY_CAP = centsAsDollars(CARD_ASK_AUTO_TOP_UP.monthlyBudgetCents)

/**
 * The card ask that follows chat setup (DITTO-2144). After Ditto's first
 * useful reply it shows how much of the free credits is left and offers to save
 * a credit card for when they run out, which never enables charges.
 * Once that card is saved it separately offers auto top-up, with the amounts
 * and the authorization in view before the button that gives it. "Not now" at
 * either point ends it for good.
 *
 * Mounted by OnboardingBillingAsk, once per account, above Main's composer.
 */
export default function OnboardingBillingCard(props: {
  uid: string
  /** False in a rollout's other half: the same rules run and nothing is drawn. */
  offered: boolean
}) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const phase = useConversationalOnboarding()
  const profile = useOnboardingProfile()
  const patch = usePatchOnboardingProfile()
  const history = useConversationHistory()
  const account = useUser()
  const live = useLiveMode()
  const titleId = createUniqueId()
  const [answered, setAnswered] = createSignal(false)
  const [busy, setBusy] = createSignal(false)

  // Setup's own questions come first: nothing here while any is open. Only a
  // record the server confirmed since this mounted counts, so an answer given
  // on another device is never asked again from a cached one.
  const allowed = createMemo(
    () =>
      !answered() &&
      phase() === null &&
      profile.query.isFetchedAfterMount &&
      !profile.unavailable() &&
      cardAskAllowed(
        effectiveOnboardingProfile(props.uid, profile.profile(), false),
        Date.now()
      )
  )

  // Latched, so later turns streaming in do not take the card away and back.
  const replied = createMemo<boolean>(
    (before) =>
      before === true ||
      (!history.streamingAssistant() &&
        !history.hasActivePendingMessage() &&
        hasUsefulReply(history.messages()))
  )
  // Never over a live call, whose controls share this space when minimized.
  const asking = () => allowed() && replied() && !live.isActive()

  const [fromAsk, setFromAsk] = createSignal(peekCardAskHandoff(props.uid))
  // Just back from Stripe: wait for the card to land before asking for one.
  const [settling, setSettling] = createSignal(peekCardAskHandoff(props.uid))
  const settleTimer = setTimeout(() => setSettling(false), RETURN_SETTLE_MS)
  onCleanup(() => clearTimeout(settleTimer))

  // Both share their cache entries with Settings › Usage.
  const subscription = useQuery(() => ({
    queryKey: ["resourceSubscription", props.uid, "personal"],
    queryFn: () => getResourceSubscription(),
    enabled: asking(),
    retry: 1,
    staleTime: 15_000,
  }))
  const autoTopUp = useQuery(() => ({
    queryKey: ["autoTopUp", props.uid, "personal"],
    queryFn: () => getAutoTopUp(),
    enabled: asking(),
    retry: 1,
    staleTime: 15_000,
    // The desktop app saves the card in a browser window.
    refetchOnWindowFocus: true,
    refetchInterval: settling()
      ? (query) =>
          query.state.data?.paymentMethodReady === false
            ? RETURN_POLL_MS
            : false
      : false,
  }))

  // Every answer must be in: anything unknown means no ask.
  const stage = () => {
    if (!asking()) return null
    const payer = queryData(account)
    const plan = queryData(subscription)
    const config = queryData(autoTopUp)
    if (!payer || !plan || !config || alreadyPays(payer, plan)) return null
    const next = cardAskStage(config, fromAsk())
    return next === "card" && settling() ? null : next
  }
  const balance = () => queryData(account)?.balance ?? 0
  /** Null without a known grant, and at zero, where the title says it. */
  const creditsLeft = () => {
    const credits = profile.profile().credits
    return credits
      ? freeCreditsLeft(balance(), credits.signupGrant + credits.earned)
      : null
  }
  const feeCents = () => {
    const config = queryData(autoTopUp)
    return config ? cardAskFeeCents(config) : 0
  }
  const charge = () =>
    centsAsDollars(CARD_ASK_AUTO_TOP_UP.amountCents + feeCents())

  const half = useCachedRolloutHalf(FLAG_ONBOARDING_CARD_TOP_UP)
  useFlagExposure(
    FLAG_ONBOARDING_CARD_TOP_UP,
    () => props.uid,
    () => {
      if (!half() || !stage()) return undefined
      return props.offered ? "treatment" : "control"
    }
  )

  const finish = (resolution: OnboardingStepResolution) => {
    setAnswered(true)
    clearCardAskHandoff(props.uid)
    const uid = props.uid
    const body = { steps: { [SETUP_BILLING_STEP]: resolution } }
    // This browser keeps the answer even if the write fails, so the card
    // stays gone; the notice's retry is for the person's other devices.
    reportSetupWrite(
      patch.mutate(body),
      body,
      t,
      {
        operation: t(msg("Couldn't save your answer")),
        where: "Main › Card ask",
      },
      { uid, current: () => user()?.uid }
    )
  }

  const addCard = async () => {
    if (busy()) return
    setBusy(true)
    try {
      // Stripe can save the card long after sending the payer back. Look once
      // more before asking for it again: a saved card moves to the next offer.
      if (fromAsk()) {
        const saved = await autoTopUp.refetch()
        if (saved.data?.paymentMethodReady) return
      }
      const session = await setupAutoTopUp(undefined, "/chat")
      markCardAskHandoff(props.uid)
      setFromAsk(true)
      // Stripe's page cannot run in the simulator, whose mock has already
      // saved the card.
      if (import.meta.env.VITE_SIMULATOR) await autoTopUp.refetch()
      else window.location.assign(session.url)
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't open card setup")),
        where: "Main › Card ask",
      })
    } finally {
      setBusy(false)
    }
  }

  const turnOn = async () => {
    if (busy()) return
    setBusy(true)
    const uid = props.uid
    try {
      const updated = await updateAutoTopUp({
        enabled: true,
        ...CARD_ASK_AUTO_TOP_UP,
        acceptProcessingFee: true,
      })
      queryClient.setQueryData(["autoTopUp", uid, "personal"], updated)
      void invalidateBillingQueries(queryClient, uid, [], {
        exclude: ["autoTopUp"],
      })
      toast.success(
        t(msg("Auto top-up is on. Change it anytime in Settings › Usage."))
      )
      finish("completed")
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't turn on auto top-up")),
        where: "Main › Card ask",
      })
      // The setting may have been saved before the answer was lost.
      void autoTopUp.refetch()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Show when={props.offered && stage()}>
      {(current) => (
        <section
          class="onboarding-billing-card rounded-2xl border border-border bg-card px-4 py-3.5 text-card-foreground"
          aria-labelledby={titleId}
          data-testid="onboarding-billing-card"
          data-stage={current()}
          // A press here must not take focus from the composer: the card sits
          // higher while the composer is focused, so losing focus would move
          // the button from under the pointer before the click lands.
          onMouseDown={(event) => event.preventDefault()}
        >
          <div class="flex gap-3">
            <Show
              when={current() === "auto"}
              fallback={
                <CreditCard
                  class="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              }
            >
              <Zap
                class="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </Show>
            <div class="min-w-0 flex-1 space-y-1">
              <Switch>
                <Match when={current() === "card"}>
                  <h2 id={titleId} class="m-0 text-sm font-semibold">
                    <Show
                      when={balance() > 0}
                      fallback={<T>Your free credits are used up</T>}
                    >
                      <T>You have free credits to use</T>
                    </Show>
                  </h2>
                  <Show when={creditsLeft()}>
                    {(left) => (
                      <div
                        class="flex items-center gap-3 py-1"
                        data-testid="onboarding-billing-credits"
                      >
                        <progress
                          class="onboarding-credit-bar h-2 min-w-0 flex-1"
                          aria-label={t(msg("Free credits left"))}
                          max={100}
                          value={left()}
                        />
                        <span class="shrink-0 text-sm font-medium tabular-nums">
                          <T>
                            <Var>{`${left()}%`}</Var> left
                          </T>
                        </span>
                      </div>
                    )}
                  </Show>
                  <p class="m-0 text-sm">
                    <Show
                      when={balance() > 0}
                      fallback={
                        <T>
                          You can add a credit card to keep going. It's
                          optional.
                        </T>
                      }
                    >
                      <T>
                        You can add a credit card for when they run out. It's
                        optional.
                      </T>
                    </Show>
                  </p>
                  <p class="m-0 text-sm text-muted-foreground">
                    <T>
                      Saving a credit card doesn't charge it. Next, you choose
                      whether to turn on auto top-up. Stripe stores the card.
                    </T>
                  </p>
                </Match>
                <Match when={current() === "auto"}>
                  <h2 id={titleId} class="m-0 text-sm font-semibold">
                    <T>Card saved. Turn on auto top-up?</T>
                  </h2>
                  <p class="m-0 text-sm text-muted-foreground">
                    <T>
                      When your balance is below <Var>{THRESHOLD}</Var>, Ditto
                      adds <Var>{REFILL}</Var> of credits so your work keeps
                      going. Each time, your card is charged{" "}
                      <Var>{charge()}</Var> plus any tax, which includes a{" "}
                      <Var>{centsAsDollars(feeCents())}</Var> processing fee.
                    </T>
                  </p>
                  <Show when={chargesNow(balance())}>
                    <p
                      class="m-0 text-sm font-medium"
                      data-testid="onboarding-billing-charge-now"
                    >
                      <T>
                        Your balance is <Var>{balanceAsDollars(balance())}</Var>
                        , so the first <Var>{charge()}</Var> charge, plus any
                        tax, happens as soon as you turn this on.
                      </T>
                    </p>
                  </Show>
                  <p
                    class="m-0 text-sm text-muted-foreground"
                    data-testid="onboarding-billing-authorization"
                  >
                    <T>
                      By turning it on, you authorize Ditto to charge your saved
                      card automatically, including while you're away, up to{" "}
                      <Var>{MONTHLY_CAP}</Var> each calendar month, fees and tax
                      included. Change it or turn it off anytime in Settings ›
                      Usage.
                    </T>
                  </p>
                </Match>
              </Switch>
              <div class="flex flex-wrap gap-2 pt-2">
                <Button
                  type="button"
                  class="min-h-11"
                  disabled={busy()}
                  aria-busy={busy() ? "true" : "false"}
                  data-testid="onboarding-billing-primary"
                  onClick={() =>
                    void (current() === "auto" ? turnOn() : addCard())
                  }
                >
                  <Show when={busy()}>
                    <Loader2 class="size-4 animate-spin" aria-hidden="true" />
                  </Show>
                  <Show
                    when={current() === "auto"}
                    fallback={<T>Add a credit card</T>}
                  >
                    <T>Turn on auto top-up</T>
                  </Show>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  class="min-h-11"
                  disabled={busy()}
                  data-testid="onboarding-billing-skip"
                  onClick={() => finish("skipped")}
                >
                  <T>Not now</T>
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}
    </Show>
  )
}
