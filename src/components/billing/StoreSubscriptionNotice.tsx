import { ExternalLink } from "lucide-solid"
import { createMemo, For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { useStoreSubscription } from "@/hooks/useStoreSubscription"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { openStoreSubscriptions } from "@/lib/nativeSubscriptionManagement"
import { isNativeAndroidPlatform, isNativeIOSPlatform } from "@/lib/platform"
import type {
  StoreSubscription,
  SubscriptionStore,
} from "@/lib/storeSubscription"

/**
 * The stores to offer when it isn't known which one bills the person. The
 * subscription may come from an earlier phone, so both, except in the iPhone and
 * iPad app: Apple doesn't want apps to name another store.
 */
function likelyStores(): SubscriptionStore[] {
  if (isNativeIOSPlatform()) return ["apple"]
  return isNativeAndroidPlatform()
    ? ["google_play", "apple"]
    : ["apple", "google_play"]
}

/**
 * Says, before an account is deleted, that a store subscription goes on, and
 * leads to the store's subscription page. Shows nothing without one. It only
 * informs: the deletion never waits for it.
 */
export function StoreSubscriptionNotice(props: {
  subscription: StoreSubscription
}) {
  const t = useT()
  const knownStore = () =>
    props.subscription.kind === "store" ? props.subscription.name : undefined
  const besideWebPlan = () =>
    props.subscription.kind === "unsure" && props.subscription.besideWebPlan
  // See `likelyStores`: the iPhone app speaks of another device instead.
  const boughtElsewhere = () =>
    isNativeIOSPlatform() && knownStore() === "google_play"
  const text = () => {
    if (boughtElsewhere())
      return t(
        msg(
          "Your subscription was bought on another device, and deleting the account doesn't cancel it. Cancel it there, or open app.heyditto.ai in a browser."
        )
      )
    if (besideWebPlan())
      return t(
        msg(
          "Your web plan is canceled with the account. If you also have a subscription from an app store, cancel that one in the store."
        )
      )
    if (props.subscription.kind === "unsure")
      return t(
        msg(
          "If you subscribed through an app store, deleting the account doesn't cancel that subscription. Cancel it in the store."
        )
      )
    switch (knownStore()) {
      case "apple":
        return t(
          msg(
            "Deleting the account doesn't cancel your App Store subscription. Cancel it with Apple, or you'll keep being charged."
          )
        )
      case "google_play":
        return t(
          msg(
            "Deleting the account doesn't cancel your Google Play subscription. Cancel it in Google Play, or you'll keep being charged."
          )
        )
      default:
        return t(
          msg(
            "Deleting the account doesn't cancel your store subscription. Cancel it in the store, or you'll keep being charged."
          )
        )
    }
  }
  const stores = () => {
    if (boughtElsewhere()) return []
    const known = knownStore()
    return known ? [known] : likelyStores()
  }
  const open = async (store: SubscriptionStore) => {
    try {
      await openStoreSubscriptions(store)
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't open your store subscriptions")),
        where: "store-subscription-notice",
      })
    }
  }

  return (
    <Show when={props.subscription.kind !== "none"}>
      <div
        role="note"
        class="mt-3 space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-left text-sm"
        data-testid="store-subscription-notice"
      >
        <p class="text-foreground">{text()}</p>
        <Show when={isNativeIOSPlatform() && !knownStore()}>
          <p class="text-muted-foreground">
            {t(
              msg(
                "If you subscribed on another device, cancel the subscription there too."
              )
            )}
          </p>
        </Show>
        <Show when={stores().length > 0}>
          <div class="flex flex-wrap gap-2">
            <For each={stores()}>
              {(store) => (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="h-auto min-h-11 whitespace-normal md:min-h-9"
                  onClick={() => void open(store)}
                >
                  {store === "apple"
                    ? t(msg("Open App Store subscriptions"))
                    : t(msg("Open Google Play subscriptions"))}
                  <ExternalLink class="size-4 shrink-0" aria-hidden="true" />
                </Button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  )
}

const namesOtherStore = (shown: StoreSubscription, now: StoreSubscription) =>
  shown.kind === "store" &&
  now.kind === "store" &&
  !!shown.name &&
  !!now.name &&
  shown.name !== now.name

/**
 * The notice for the signed-in account. `hasPlan` when the server has just said
 * that there is a plan: then "none" from the billing data can't be right.
 */
export function MyStoreSubscriptionNotice(props: { hasPlan?: boolean }) {
  const known = useStoreSubscription()
  // What is shown first stays until the dialog closes: a late answer must not
  // move Delete and Cancel under the finger, and the general sentence is true in
  // every case. Only a named store that turns out to be the wrong one changes.
  const subscription = createMemo<StoreSubscription>((shown) => {
    const now = known()
    if (shown && shown.kind !== "none" && !namesOtherStore(shown, now))
      return shown
    return props.hasPlan && now.kind === "none" ? { kind: "unsure" } : now
  })
  return <StoreSubscriptionNotice subscription={subscription()} />
}

/** Asks early, so that the notice is settled when the dialog opens. */
export function PreloadStoreSubscription() {
  useStoreSubscription()
  return null
}
