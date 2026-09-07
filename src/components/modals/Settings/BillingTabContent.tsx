import { useQuery } from "@tanstack/solid-query"
import {
  Check,
  CreditCard,
  ExternalLink,
  Loader2,
  Sparkles,
} from "lucide-solid"
import {
  Component,
  createMemo,
  createSignal,
  For,
  onMount,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import {
  createBillingPortalSession,
  createSubscriptionCheckoutSession,
  getSubscriptionTiers,
  type SubscriptionTier,
} from "@/api/subscriptions"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { msg, T, useT, Var } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import {
  formatDollarBalance,
  formatSubscriptionStatus,
} from "@/lib/billingFormat"
import {
  getInitialBillingStoreEnvironment,
  loadBillingStoreEnvironment,
} from "@/lib/billingEnvironment"
import { isNativeIOSPlatform, isNativePlatform } from "@/lib/platform"
import {
  canShowTestFlightBillingFields,
  formatTestFlightSubscriptionStatus,
  hasActiveTestFlightSubscription,
  hasVisibleTestFlightBalance,
  testFlightPlanTierNumber,
} from "@/lib/testFlightBilling"
import { cn } from "@/lib/utils"
import CreditTopUpCard from "./CreditTopUpCard"
import NativeBillingLink from "./NativeBillingLink"
import NativeRevenueCatBillingCard from "./NativeRevenueCatBillingCard"

function monthlyPriceForTier(tier?: SubscriptionTier) {
  return tier?.prices.find((item) => item.interval === "month")
}

function normalizeSubscriptionAmount(amount: number) {
  return amount >= 100 ? amount / 100 : amount
}

function formatMonthlyPrice(tier?: SubscriptionTier) {
  const price = monthlyPriceForTier(tier)
  if (!price) return "Unavailable"
  const amount = normalizeSubscriptionAmount(price.amount)

  return `${new Intl.NumberFormat("en-US", {
    currency: price.currency.toUpperCase(),
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
    style: "currency",
  }).format(amount)}/mo`
}

const WebBillingTabContent: Component<{ embedded?: boolean }> = (props) => {
  const t = useT()
  const { user: authUser } = useAuth()
  const userQuery = useUser()
  const tiersQuery = useQuery(() => ({
    queryKey: ["subscriptionTiers"],
    queryFn: getSubscriptionTiers,
    staleTime: 5 * 60 * 1000,
  }))
  const [selectedPlanTier, setSelectedPlanTier] = createSignal<number | null>(
    null
  )
  const [billingAction, setBillingAction] = createSignal<
    "checkout" | "portal" | null
  >(null)
  const [billingEnvironment, setBillingEnvironment] = createSignal(
    getInitialBillingStoreEnvironment()
  )

  const user = () =>
    userQuery.isLoading || userQuery.isPending || userQuery.status !== "success"
      ? undefined
      : userQuery.data

  onMount(() => {
    void loadBillingStoreEnvironment().then(setBillingEnvironment)
  })

  const paidTiers = createMemo(() => {
    if (
      tiersQuery.isLoading ||
      tiersQuery.isPending ||
      tiersQuery.status !== "success"
    )
      return []
    return (tiersQuery.data?.tiers ?? []).filter((tier) =>
      monthlyPriceForTier(tier)
    )
  })

  const hasPaidSubscription = () => {
    const status = user()?.subscriptionStatus
    return !!status && status !== "free" && status !== "canceled"
  }
  // The tier the user is actively subscribed to (null when not subscribed).
  const currentPlanTier = () => {
    if (!hasPaidSubscription()) return null
    const tier = user()?.planTier
    return typeof tier === "number" && tier > 0 ? tier : null
  }
  // Default highlight: the user's current plan if subscribed, otherwise the
  // recommended tier. Selecting a card overrides this via selectedPlanTier.
  const fallbackTier = () => {
    const current = currentPlanTier()
    const currentTier =
      current != null
        ? paidTiers().find((tier) => tier.planTier === current)
        : undefined
    return (
      currentTier ??
      paidTiers().find((tier) => tier.mostPopular) ??
      paidTiers()[0]
    )
  }
  const selectedTier = () =>
    paidTiers().find((tier) => tier.planTier === selectedPlanTier()) ??
    fallbackTier()
  const showTestFlightFields = () =>
    canShowTestFlightBillingFields(user(), billingEnvironment())
  const showTestFlightBalance = () =>
    hasVisibleTestFlightBalance(user(), billingEnvironment())
  const hasTestFlightSubscription = () =>
    hasActiveTestFlightSubscription(user(), billingEnvironment())
  const testFlightTierNumber = () => testFlightPlanTierNumber(user())
  const testFlightTier = () =>
    (tiersQuery.isLoading ||
    tiersQuery.isPending ||
    tiersQuery.status !== "success"
      ? []
      : (tiersQuery.data?.tiers ?? [])
    ).find((tier) => tier.planTier === (testFlightTierNumber() ?? 0))
  const testFlightStatusLabel = () =>
    formatTestFlightSubscriptionStatus(
      testFlightTier()?.name,
      testFlightTierNumber()
    )
  const isRevenueCatManagedSubscription = () =>
    hasTestFlightSubscription() ||
    (hasPaidSubscription() &&
      (user()?.billingProvider === "revenuecat" || !user()?.stripeCustomerID))
  const canManageStripeSubscription = () => {
    if (isRevenueCatManagedSubscription()) return false
    return !!user()?.stripeCustomerID
  }

  const handleSubscribe = async () => {
    const tier = selectedTier()
    const price = monthlyPriceForTier(tier)
    if (!tier || !price) {
      toast.error(t(msg("Subscription tiers are unavailable")))
      return
    }
    setBillingAction("checkout")
    try {
      const session = await createSubscriptionCheckoutSession({
        email: authUser()?.email || user()?.email,
        lookupKey: price.lookupKey,
        planTier: tier.planTier,
      })
      window.location.assign(session.url)
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Unable to start subscription checkout"))
      )
      setBillingAction(null)
    }
  }

  const handleManageSubscription = async () => {
    setBillingAction("portal")
    try {
      const session = await createBillingPortalSession({
        stripeCustomerID: user()?.stripeCustomerID,
      })
      window.location.assign(session.url)
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Unable to open subscription portal"))
      )
      setBillingAction(null)
    }
  }

  return (
    <div
      class={
        props.embedded
          ? "flex w-full flex-col"
          : "mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6"
      }
    >
      <CreditTopUpCard embedded={props.embedded} />
      <Card class="rounded-lg border bg-card/80 shadow-sm">
        <CardHeader class="pb-3">
          <CardTitle class="flex items-center gap-2 text-base">
            <CreditCard class="h-4 w-4 text-muted-foreground" />
            <T>Ditto billing</T>
          </CardTitle>
          <CardDescription>
            <T>
              Set up Ditto-managed provider access when you do not want to bring
              your own keys.
            </T>
          </CardDescription>
        </CardHeader>
        <CardContent class="space-y-5">
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div class="rounded-md border bg-background/60 p-3">
              <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                <T>Status</T>
              </div>
              <div class="mt-1 text-sm font-medium">
                {formatSubscriptionStatus(user()?.subscriptionStatus)}
              </div>
            </div>
            <div class="rounded-md border bg-background/60 p-3">
              <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                <T>Balance</T>
              </div>
              <div class="mt-1 text-sm font-medium">
                {formatDollarBalance(user()?.balance)}
              </div>
            </div>
            <Show when={showTestFlightFields()}>
              <div class="rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
                <div class="text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300">
                  <T>Status - TestFlight</T>
                </div>
                <div class="mt-1 text-sm font-medium">
                  {testFlightStatusLabel()}
                </div>
              </div>
            </Show>
            <Show when={showTestFlightBalance()}>
              <div class="rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
                <div class="text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300">
                  <T>Test Balance</T>
                </div>
                <div class="mt-1 text-sm font-medium">
                  {formatDollarBalance(user()?.testBalance)}
                </div>
              </div>
            </Show>
          </div>

          <Show
            when={isRevenueCatManagedSubscription()}
            fallback={
              <>
                <Show
                  when={!tiersQuery.isPending}
                  fallback={
                    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <Skeleton class="h-56 rounded-lg" />
                      <Skeleton class="h-56 rounded-lg" />
                      <Skeleton class="h-56 rounded-lg" />
                      <Skeleton class="h-56 rounded-lg" />
                    </div>
                  }
                >
                  <Show
                    when={paidTiers().length > 0}
                    fallback={
                      <div class="rounded-md border bg-background/60 p-4 text-sm text-muted-foreground">
                        <T>Subscription tiers are not available right now.</T>
                      </div>
                    }
                  >
                    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <For each={paidTiers()}>
                        {(tier) => {
                          const isSelected = () =>
                            selectedTier()?.planTier === tier.planTier
                          const isCurrent = () =>
                            currentPlanTier() === tier.planTier
                          return (
                            <button
                              type="button"
                              class={cn(
                                "flex min-h-36 flex-col rounded-lg border bg-background/60 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                isSelected()
                                  ? "border-primary bg-primary/10 text-foreground"
                                  : "hover:bg-muted/45"
                              )}
                              onClick={() => setSelectedPlanTier(tier.planTier)}
                              aria-pressed={isSelected()}
                            >
                              <div class="flex items-start justify-between gap-3">
                                <div>
                                  <div class="text-sm font-semibold">
                                    {tier.name}
                                  </div>
                                  <div class="mt-1 text-2xl font-semibold tracking-tight">
                                    {formatMonthlyPrice(tier)}
                                  </div>
                                </div>
                                <div class="flex flex-col items-end gap-1">
                                  <Show when={isCurrent()}>
                                    <span class="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                                      <Check class="h-3 w-3" />
                                      <T>Current plan</T>
                                    </span>
                                  </Show>
                                  <Show when={tier.mostPopular}>
                                    <span class="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                                      <Sparkles class="h-3 w-3" />
                                      <T>Recommended</T>
                                    </span>
                                  </Show>
                                </div>
                              </div>
                              <p class="mt-3 text-sm text-muted-foreground">
                                {tier.description}
                              </p>
                              <Show when={(tier.features?.length ?? 0) > 0}>
                                <ul class="mt-3 space-y-1.5">
                                  <For each={tier.features ?? []}>
                                    {(feature) => (
                                      <li class="flex items-start gap-2 text-sm text-foreground/80">
                                        <Check class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                                        <span>{feature}</span>
                                      </li>
                                    )}
                                  </For>
                                </ul>
                              </Show>
                              <Show when={isSelected()}>
                                <span class="mt-auto flex items-center gap-1 pt-4 text-xs font-medium text-primary">
                                  <Check class="h-3.5 w-3.5" />
                                  <T>Selected</T>
                                </span>
                              </Show>
                            </button>
                          )
                        }}
                      </For>
                    </div>
                    <p class="mt-3 text-xs text-muted-foreground">
                      <T>
                        Every account starts free with pay-as-you-go credits and
                        includes memory, threads, and subjects. Bring your own
                        provider keys under BYOK to unlock higher limits without
                        a subscription. Prices in USD per month.
                      </T>
                    </p>
                  </Show>
                </Show>

                <Show
                  when={canManageStripeSubscription()}
                  fallback={
                    <Button
                      class="w-full"
                      disabled={
                        billingAction() !== null ||
                        tiersQuery.isPending ||
                        !selectedTier()
                      }
                      onClick={handleSubscribe}
                    >
                      <Show
                        when={billingAction() === "checkout"}
                        fallback={
                          <>
                            <CreditCard class="h-4 w-4" />
                            <T>
                              Set up Ditto billing for{" "}
                              <Var>{formatMonthlyPrice(selectedTier())}</Var>
                            </T>
                          </>
                        }
                      >
                        <Loader2 class="h-4 w-4 animate-spin" />
                        <T>Opening checkout</T>
                      </Show>
                    </Button>
                  }
                >
                  <Button
                    class="w-full"
                    variant="outline"
                    disabled={billingAction() !== null}
                    onClick={handleManageSubscription}
                  >
                    <Show
                      when={billingAction() === "portal"}
                      fallback={
                        <>
                          <ExternalLink class="h-4 w-4" />
                          <T>Manage subscription</T>
                        </>
                      }
                    >
                      <Loader2 class="h-4 w-4 animate-spin" />
                      <T>Opening portal</T>
                    </Show>
                  </Button>
                </Show>
              </>
            }
          >
            <div
              class="rounded-md border bg-background/60 p-4 text-sm text-muted-foreground"
              role="status"
            >
              <div class="font-medium text-foreground">
                <T>Managed through Apple</T>
              </div>
              <p class="mt-1">
                <T>
                  You chose to manage billing through Apple. Open Ditto on iOS
                  or Apple Subscriptions to make changes to this plan.
                </T>
              </p>
            </div>
          </Show>
        </CardContent>
      </Card>
    </div>
  )
}

const NativeBillingTabContent: Component<{ embedded?: boolean }> = (props) => {
  const content = (
    <Show
      when={isNativeIOSPlatform()}
      fallback={
        <>
          <CreditTopUpCard embedded />
          <NativeBillingLink />
        </>
      }
    >
      <NativeRevenueCatBillingCard embedded />
    </Show>
  )

  if (props.embedded) return content

  return (
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6">
      {content}
    </div>
  )
}

const BillingTabContent: Component<{ embedded?: boolean }> = (props) => (
  <Show
    when={!isNativePlatform()}
    fallback={<NativeBillingTabContent embedded={props.embedded} />}
  >
    <WebBillingTabContent embedded={props.embedded} />
  </Show>
)

export default BillingTabContent
