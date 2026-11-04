import { CreditCard, Loader2, Zap } from "lucide-solid"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { createSignal, Match, Show, Switch } from "solid-js"
import {
  type AutoTopUp,
  getAutoTopUp,
  setupAutoTopUp,
  updateAutoTopUp,
} from "@/api/autoTopUp"
import { FLAG_CHAT_ONBOARDING } from "@/api/features"
import { CHAT_ONBOARDING_STEP } from "@/api/onboardingProfile"
import { ConversationCountResponseSchema } from "@/api/userContent"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { useHasConnectedApps } from "@/hooks/useHasConnectedApps"
import {
  useOnboardingProfile,
  usePatchOnboardingProfile,
} from "@/hooks/useOnboardingProfile"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { isNativePlatform } from "@/lib/platform"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

/** The onboarding profile step this card resolves. */
export const BILLING_STEP = "billing"

/**
 * The defaults the card offers: refill $25 when the balance drops below $5,
 * never more than $50 in a month. Settings › Usage changes them.
 */
export const ONBOARDING_AUTO_TOP_UP = {
  amountCents: 2500,
  thresholdCents: 500,
  monthlyBudgetCents: 5000,
} as const

export type OnboardingBillingStage = "card" | "auto" | null

/**
 * Which ask the card makes, or null for none. Pure, so the rules are tested
 * on their own: only a chat-onboarded account that has connected an app and
 * heard back from Ditto is asked, never twice, never on a native build (no
 * in-app Stripe there) and never while purchases are paused.
 */
export function onboardingBillingStage(input: {
  native: boolean
  flag: boolean
  chatOnboarded: boolean
  resolved: boolean
  connectedApps: boolean | undefined
  conversations: number | null
  autoTopUp: AutoTopUp | undefined
}): OnboardingBillingStage {
  if (input.native || !input.flag || !input.chatOnboarded || input.resolved)
    return null
  if (input.connectedApps !== true) return null
  if (!input.conversations) return null
  const config = input.autoTopUp
  if (!config || config.status === "unavailable" || config.enabled) return null
  return config.paymentMethodReady ? "auto" : "card"
}

/**
 * Step four of chat-first onboarding (DITTO-2144): once an app is connected
 * and Ditto has replied, ask for a card, then for auto top-up so nothing
 * stops mid-task later. Either ask can be skipped ("just let me try"), which
 * resolves the step for good. It sits above Main's composer.
 */
export default function OnboardingBillingCard(props: { active: boolean }) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const flag = useFeature(FLAG_CHAT_ONBOARDING)
  const profile = useOnboardingProfile()
  const patch = usePatchOnboardingProfile()
  const [hidden, setHidden] = createSignal(false)
  const [busy, setBusy] = createSignal<"primary" | null>(null)

  const steps = () => profile.profile().steps
  const candidate = () =>
    props.active &&
    !hidden() &&
    !isNativePlatform() &&
    flag() &&
    steps()[CHAT_ONBOARDING_STEP] === "completed" &&
    !steps()[BILLING_STEP]
  const connected = useHasConnectedApps(candidate)

  // Ditto's reply to the first connected app lands a few seconds after the
  // connect, so the count is polled only while that is what the card waits on.
  const waitingForReply = () => candidate() && connected() === true
  const count = useDittoQuery({
    queryKey: "onboarding-billing-conversation-count",
    url: (uid) => `/api/v2/users/${uid}/conversation-count`,
    schema: ConversationCountResponseSchema,
    enabled: waitingForReply,
    staleTime: 0,
    refetchInterval: (query) =>
      (query.state.data?.count ?? 0) > 0 ? false : 4000,
  })
  const autoTopUpKey = () => ["autoTopUp", user()?.uid, "personal"]
  const autoTopUp = useQuery(() => ({
    queryKey: autoTopUpKey(),
    queryFn: () => getAutoTopUp(),
    enabled: waitingForReply() && (queryData(count)?.count ?? 0) > 0,
    staleTime: 15_000,
    // Once: a single failed lookup would otherwise drop the card for good.
    retry: 1,
  }))

  // Inactive (not Main's chat) hides the card outright: the queries above stop,
  // but their cached answers would still produce a stage.
  const stage = () =>
    props.active &&
    onboardingBillingStage({
      native: isNativePlatform(),
      flag: flag(),
      chatOnboarded: steps()[CHAT_ONBOARDING_STEP] === "completed",
      resolved: hidden() || !!steps()[BILLING_STEP],
      connectedApps: connected(),
      conversations: queryData(count)?.count ?? null,
      autoTopUp: queryData(autoTopUp),
    })

  const resolve = (value: "completed" | "skipped") => {
    setHidden(true)
    // The hook rolls the profile back when the save fails; the card comes
    // back with it, so the person can skip or finish again.
    patch.mutate({ steps: { [BILLING_STEP]: value } }).catch((error) => {
      setHidden(false)
      notifyError(error, t, {
        operation: t(msg("Couldn't save your choice")),
        where: "Main › Billing step",
      })
    })
  }

  const addCard = async () => {
    if (busy()) return
    setBusy("primary")
    try {
      // Back to the app root: the card then asks for auto top-up.
      const session = await setupAutoTopUp(
        undefined,
        `${window.location.origin}/`
      )
      if (import.meta.env.VITE_SIMULATOR) {
        // No hosted Stripe page here: the mock saved the card when setup
        // started, so read it back as a return from Stripe would.
        await autoTopUp.refetch()
        setBusy(null)
        return
      }
      window.location.assign(session.url)
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't open card setup")),
        where: "Main › Add a card",
      })
      setBusy(null)
    }
  }

  const turnOnAutoTopUp = async () => {
    if (busy()) return
    setBusy("primary")
    try {
      const updated = await updateAutoTopUp({
        enabled: true,
        ...ONBOARDING_AUTO_TOP_UP,
      })
      queryClient.setQueryData(autoTopUpKey(), updated)
      resolve("completed")
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't turn on auto top-up")),
        where: "Main › Auto top-up",
      })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Show when={stage() || null}>
      {(current) => (
        <section
          class="mx-auto mb-2 w-full max-w-3xl rounded-2xl border border-border bg-card px-4 py-3.5 shadow-sm sm:px-5"
          aria-labelledby="onboarding-billing-title"
          data-testid="onboarding-billing-card"
          data-stage={current()}
          // The composer's context row shows while its input is focused, and
          // that is where onboarding leaves focus. A press here that took
          // focus would fold the row away and drop the card under the pointer
          // before the click landed, so presses keep focus where it is.
          onPointerDown={(event) => event.preventDefault()}
        >
          <div class="flex gap-3">
            <span
              class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/40"
              aria-hidden="true"
            >
              <Show
                when={current() === "auto"}
                fallback={<CreditCard class="h-4 w-4" />}
              >
                <Zap class="h-4 w-4" />
              </Show>
            </span>
            <div class="min-w-0 flex-1">
              <Switch>
                <Match when={current() === "card"}>
                  <h2
                    id="onboarding-billing-title"
                    class="text-sm font-semibold"
                  >
                    <T>Add a card so Ditto never stops mid-task</T>
                  </h2>
                  <p class="mt-0.5 text-sm leading-6 text-muted-foreground">
                    <T>
                      Your free credits are plenty to try Ditto. With a card on
                      file nothing pauses when they run out. You won't be
                      charged now.
                    </T>
                  </p>
                </Match>
                <Match when={current() === "auto"}>
                  <h2
                    id="onboarding-billing-title"
                    class="text-sm font-semibold"
                  >
                    <T>Turn on auto top-up to avoid interruptions later</T>
                  </h2>
                  <p class="mt-0.5 text-sm leading-6 text-muted-foreground">
                    <T>
                      When your balance drops below $5, Ditto adds $25 of
                      credits, up to $50 a month. Change it or turn it off
                      anytime in Settings.
                    </T>
                  </p>
                  <p class="mt-1 text-xs leading-5 text-muted-foreground">
                    <T>
                      By turning it on, you authorize Ditto to charge your saved
                      card automatically, including while you're away, up to $50
                      a month.
                    </T>
                  </p>
                </Match>
              </Switch>
              <div class="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  class="min-h-10"
                  disabled={!!busy()}
                  aria-busy={busy() === "primary" ? "true" : "false"}
                  data-testid="onboarding-billing-primary"
                  onClick={() =>
                    void (current() === "auto" ? turnOnAutoTopUp() : addCard())
                  }
                >
                  <Show when={busy() === "primary"}>
                    <Loader2
                      class="mr-2 h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  </Show>
                  <Show
                    when={current() === "auto"}
                    fallback={<T>Add a card</T>}
                  >
                    <T>Turn on auto top-up</T>
                  </Show>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  class="min-h-10"
                  disabled={!!busy()}
                  data-testid="onboarding-billing-skip"
                  onClick={() => resolve("skipped")}
                >
                  <Show when={current() === "card"} fallback={<T>Not now</T>}>
                    <T>Not now, just let me try</T>
                  </Show>
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}
    </Show>
  )
}
