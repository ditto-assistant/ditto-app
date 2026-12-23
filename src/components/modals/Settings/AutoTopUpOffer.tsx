import { useQuery } from "@tanstack/solid-query"
import { type Component, createEffect, createSignal, Show } from "solid-js"
import { getAutoTopUp } from "@/api/autoTopUp"
import { getResourceSubscription } from "@/api/resourceSubscriptions"
import { Button } from "@/components/ui/button"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { T } from "@/i18n"
import {
  autoTopUpOfferDismissed,
  dismissAutoTopUpOffer,
  noteSubscriptionCheckoutReturn,
  recentSubscriptionCheckoutReturn,
} from "@/lib/billingHandoff"
import { isNativePlatform } from "@/lib/platform"
import { queryData } from "@/lib/queryData"
import { isTerminalPollError } from "@/types/errors"

/** A subscription the payer pays for now, not Free or pay-as-you-go. */
const ACTIVE_PAID_STATUSES = ["active", "trialing"]
const UNPAID_PLAN_KEYS = ["free", "payg"]

/**
 * After someone subscribes, offer auto-top-up as a separate, opt-in step.
 * This card never changes billing itself: its button only opens the
 * existing form, which keeps its own card setup and authorization checkbox.
 */
const WebAutoTopUpOffer: Component<{ onSetUp: () => void }> = (props) => {
  const { user } = useAuth()
  // HomeScreen records the Stripe return before it cleans the URL, but this
  // panel can mount first; read the live URL too so either order works.
  const returnedFromCheckout =
    noteSubscriptionCheckoutReturn(
      new URLSearchParams(window.location.search),
      window.location.pathname
    ) || recentSubscriptionCheckoutReturn()
  const [dismissed, setDismissed] = createSignal(false)
  createEffect(
    () => user()?.uid ?? "",
    (uid) => {
      setDismissed(!uid || autoTopUpOfferDismissed(uid))
    }
  )
  // Shares ResourcePlanCard's and AutoTopUpCard's cache entries.
  const subscriptionQuery = useQuery(() => ({
    queryKey: ["resourceSubscription", user()?.uid, "personal"],
    queryFn: () => getResourceSubscription(),
    retry: false,
    staleTime: 15_000,
    enabled: !!user()?.uid,
    // Stripe can return before its webhook lands; re-read briefly so the
    // offer appears without a manual reload.
    refetchInterval: (query) =>
      !isTerminalPollError(query.state.error) &&
      returnedFromCheckout &&
      recentSubscriptionCheckoutReturn() &&
      !ACTIVE_PAID_STATUSES.includes(query.state.data?.status ?? "")
        ? 4_000
        : false,
  }))
  const autoTopUpQuery = useQuery(() => ({
    queryKey: ["autoTopUp", user()?.uid, "personal"],
    queryFn: () => getAutoTopUp(),
    enabled: !!user()?.uid,
    staleTime: 15_000,
    retry: false,
  }))
  const subscribed = () => {
    if (!subscriptionQuery.isSuccess) return false
    const current = queryData(subscriptionQuery)
    return (
      !!current?.available &&
      ACTIVE_PAID_STATUSES.includes(current.status) &&
      !UNPAID_PLAN_KEYS.includes(current.planKey)
    )
  }
  const autoTopUpOff = () => {
    if (!autoTopUpQuery.isSuccess) return false
    const current = queryData(autoTopUpQuery)
    // Only a plain "off": a paused sale, a failure or a hold has its own
    // message in the auto-top-up card and is not an offer.
    return (
      !!current &&
      !current.enabled &&
      !current.pending &&
      (current.status === "disabled" || current.status === "ready")
    )
  }
  const dismiss = () => {
    const uid = user()?.uid
    if (uid) dismissAutoTopUpOffer(uid)
    setDismissed(true)
  }
  return (
    <Show when={!dismissed() && subscribed() && autoTopUpOff()}>
      <SettingsGroup
        class="auto-top-up-offer"
        title={<T>Avoid future disruptions</T>}
      >
        <SettingsRow
          tone="positive"
          role="status"
          // Credit purchases return with the same success marker, so the
          // headline does not claim a fresh subscription.
          title={<T>Your subscription is active.</T>}
          description={
            <T>
              Turn on auto-top-up so Ditto adds credits when your balance runs
              low and your work keeps going. It stays off unless you choose your
              limits and authorize it. Your subscription is not changed.
            </T>
          }
        />
        <div class="flex flex-wrap gap-2 px-4 pb-4">
          <Button type="button" class="min-h-11" onClick={props.onSetUp}>
            <T>Choose auto-top-up limits</T>
          </Button>
          <Button
            type="button"
            variant="outline"
            class="min-h-11"
            onClick={dismiss}
          >
            <T>Not now</T>
          </Button>
        </div>
      </SettingsGroup>
    </Show>
  )
}

const AutoTopUpOffer: Component<{ onSetUp: () => void }> = (props) => (
  // Matches AutoTopUpCard: no Stripe auto-top-up on native or in the demo.
  <Show when={!isNativePlatform() && !import.meta.env.VITE_SIMULATOR}>
    <WebAutoTopUpOffer onSetUp={props.onSetUp} />
  </Show>
)

export default AutoTopUpOffer
