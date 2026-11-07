import { openURLForCurrentPlatform } from "@/lib/desktop"
import { queryData } from "@/lib/queryData"
import "./UsageSettings.css"
import { useQuery } from "@tanstack/solid-query"
import {
  Check,
  CreditCard,
  ExternalLink,
  Loader2,
  Sparkles,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import { toast } from "@/lib/toast"
import {
  createBillingPortalSession,
  createSubscriptionCheckoutSession,
  getSubscriptionTiers,
  type SubscriptionTier,
} from "@/api/subscriptions"
import type { User } from "@/api/getUser"
import { getResourceSubscription } from "@/api/resourceSubscriptions"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { msg, T, useT, Var } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { useUser } from "@/hooks/useUser"
import {
  formatDollarBalance,
  formatSubscriptionStatus,
} from "@/lib/billingFormat"
import {
  getInitialBillingStoreEnvironment,
  loadBillingStoreEnvironment,
} from "@/lib/billingEnvironment"
import {
  getPlatformInfo,
  isDesktopApp,
  isNativeIOSPlatform,
  isNativePlatform,
} from "@/lib/platform"
import { notifyError } from "@/lib/errors"
import { planTierDisplayName } from "@/lib/planTierNames"
import {
  canShowTestFlightBillingFields,
  formatTestFlightSubscriptionStatus,
  hasActiveTestFlightSubscription,
  hasVisibleTestFlightBalance,
  testFlightPlanTierNumber,
} from "@/lib/testFlightBilling"
import { cn } from "@/lib/utils"
import { showDemoHandoff } from "@/simulator/demoHandoff"
import CreditTopUpCard from "./CreditTopUpCard"
import CryptoTopUpCard from "./CryptoTopUpCard"
import TaoFundingCard from "./TaoFundingCard"
import EvaluationBudgetCard from "./EvaluationBudgetCard"
import ResourcePlanCard from "./ResourcePlanCard"
import NewsletterOfferCard from "./NewsletterOfferCard"
import ResourceUsageCard from "./ResourceUsageCard"
import AutoTopUpCard from "./AutoTopUpCard"
import AutoTopUpOffer from "./AutoTopUpOffer"
import NativeBillingLink from "./NativeBillingLink"
import NativeRevenueCatBillingCard from "./NativeRevenueCatBillingCard"
import ReferralInviteNote from "./ReferralInviteNote"

// Reuse only for an immediate handoff retry; later visits get a fresh session.
const PORTAL_REOPEN_WINDOW_MS = 60_000

function monthlyPriceForTier(tier?: SubscriptionTier) {
  return tier?.prices.find((item) => item.interval === "month")
}

function formatMonthlyPrice(tier?: SubscriptionTier) {
  const price = monthlyPriceForTier(tier)
  if (!price) return "Unavailable"
  // The subscription API already returns major currency units, including $100+ tiers.
  const amount = price.amount

  return `${new Intl.NumberFormat("en-US", {
    currency: price.currency.toUpperCase(),
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
    style: "currency",
  }).format(amount)}/mo`
}

const WebBillingTabContent: Component<{
  embedded?: boolean
  showBalance?: boolean
}> = (props) => {
  const t = useT()
  const isPWA = getPlatformInfo().isPWA
  const { user: authUser } = useAuth()
  const userQuery = useUser()
  let retainedUserID = authUser()?.uid
  const [retainedUser, setRetainedUser] = createSignal<User | undefined>(
    userQuery.isPending || userQuery.isError ? undefined : queryData(userQuery)
  )
  createEffect(
    () => ({ nextUserID: authUser()?.uid, currentUser: queryData(userQuery) }),
    ({ nextUserID, currentUser }) => {
      if (retainedUserID !== nextUserID) {
        retainedUserID = nextUserID
        setRetainedUser(currentUser)
      } else if (currentUser) {
        setRetainedUser(currentUser)
      }
    }
  )
  const tiersQuery = useQuery(() => ({
    queryKey: ["subscriptionTiers"],
    queryFn: getSubscriptionTiers,
    staleTime: 5 * 60 * 1000,
  }))
  // Shares ResourcePlanCard's cache entry: a Flex/Plus/Pro plan bought through
  // Stripe is managed in the Stripe portal even when the legacy profile has
  // no Stripe customer of its own.
  const resourceSubscriptionQuery = useQuery(() => ({
    queryKey: ["resourceSubscription", authUser()?.uid, "personal"],
    queryFn: () => getResourceSubscription(),
    retry: false,
    staleTime: 15_000,
    enabled: !!authUser()?.uid,
  }))
  // A Flex, Plus or Pro subscription is the account's real plan. The profile's
  // subscriptionStatus is a legacy field the new plans never write, so it reads
  // "free" for a paying Plus or Pro account; label it from the plan instead.
  const personalBilling = useResourceBilling()
  const versionedPlan = () => {
    const snapshot = personalBilling.snapshot()
    return snapshot?.billingModel === "flexible_credits" &&
      snapshot.status !== "legacy"
      ? snapshot
      : undefined
  }
  const planStatusResolving = () =>
    !personalBilling.snapshot() && !personalBilling.query.isError
  const statusLabel = () => {
    const versioned = versionedPlan()
    if (!versioned) return formatSubscriptionStatus(user()?.subscriptionStatus)
    if (versioned.planKey === "free") return t(msg("Free plan"))
    return versioned.status === "active"
      ? t(msg("{{tier}} · Active"), { tier: versioned.planName })
      : t(msg("{{tier}} · Payment needed"), { tier: versioned.planName })
  }
  const [selectedPlanTier, setSelectedPlanTier] = createSignal<number | null>(
    null
  )
  const [hasResourceCatalog, setHasResourceCatalog] = createSignal(true)
  // The legacy plans are offered only while the v5 catalogue is closed AND
  // the payer has no v5 contract: closed sales leave unenrolled payers as
  // they were, but an enrolled (campaign, Flex, Plus, Pro) account must not
  // be sold a legacy plan under the paused notice (DITTO-823 F3). A legacy
  // contract is marked by status or plan version. Unknown until the snapshot
  // loads, and then nothing is offered.
  const legacyAcquisition = () => {
    if (hasResourceCatalog()) return false
    const snapshot = personalBilling.snapshot()
    return (
      !!snapshot &&
      (snapshot.status === "legacy" ||
        !snapshot.planVersion ||
        snapshot.planVersion === "legacy")
    )
  }
  const [billingAction, setBillingAction] = createSignal<
    "checkout" | "portal" | null
  >(null)
  // Keep the portal link only in this mounted account scope, never in storage.
  const [portalHandoff, setPortalHandoff] = createSignal<{
    userID: string
    url: string
    createdAt: number
  } | null>(null)
  const portalURL = () => {
    const handoff = portalHandoff()
    return handoff?.userID === authUser()?.uid ? handoff?.url : undefined
  }
  const [billingEnvironment, setBillingEnvironment] = createSignal(
    getInitialBillingStoreEnvironment()
  )
  const portalDescriptionID = createUniqueId()
  const [autoTopUpOpenRequest, setAutoTopUpOpenRequest] = createSignal(0)
  const openAutoTopUpSetup = () => {
    setAutoTopUpOpenRequest((request) => request + 1)
    const target = document.getElementById("personal-auto-top-up")
    target?.scrollIntoView?.({ behavior: "smooth", block: "start" })
    target?.focus({ preventScroll: true })
  }

  const user = () => {
    if (userQuery.isError) return undefined
    if (userQuery.isPending)
      return retainedUserID === authUser()?.uid ? retainedUser() : undefined
    // Keep refreshes reactive without subscribing the Settings boundary to
    // Solid Query's resource, which can suspend the whole surface on reset.
    void userQuery.dataUpdatedAt
    return untrack(() => queryData(userQuery))
  }
  const isUserReady = (): boolean =>
    !userQuery.isPending && !userQuery.isError && !!user()

  onSettled(() => {
    void loadBillingStoreEnvironment().then(setBillingEnvironment)
  })

  const paidTiers = createMemo(() => {
    if (tiersQuery.isPending || tiersQuery.status !== "success") return []
    return (queryData(tiersQuery)?.tiers ?? []).filter((tier) =>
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
    (tiersQuery.isPending || tiersQuery.status !== "success"
      ? []
      : (queryData(tiersQuery)?.tiers ?? [])
    ).find((tier) => tier.planTier === (testFlightTierNumber() ?? 0))
  const testFlightStatusLabel = () =>
    formatTestFlightSubscriptionStatus(
      testFlightTier()?.name,
      testFlightTierNumber()
    )
  // Apple management needs positive evidence: the server reports
  // "revenuecat" for every App Store subscription. A paid legacy tier with no
  // recorded provider is not an Apple subscription.
  const isRevenueCatManagedSubscription = () =>
    hasTestFlightSubscription() ||
    (hasPaidSubscription() && user()?.billingProvider === "revenuecat")
  // Retained like the profile above: a query reset or refetch must not hide
  // and re-show the billing group (it moved the Usage scroll position).
  let retainedPlanUserID = authUser()?.uid
  const [retainedStripePlan, setRetainedStripePlan] = createSignal(false)
  createEffect(
    () => ({
      nextUserID: authUser()?.uid,
      subscription: queryData(resourceSubscriptionQuery),
    }),
    ({ nextUserID, subscription }) => {
      if (retainedPlanUserID !== nextUserID) {
        retainedPlanUserID = nextUserID
        setRetainedStripePlan(false)
      }
      if (!subscription) return
      setRetainedStripePlan(
        subscription.available &&
          !subscription.legacy &&
          subscription.planKey !== "free" &&
          subscription.planKey !== "payg" &&
          ["active", "trialing", "past_due"].includes(subscription.status)
      )
    }
  )
  const hasStripeResourceSubscription = () =>
    retainedPlanUserID === authUser()?.uid && retainedStripePlan()
  const canManageStripeSubscription = () => {
    if (isRevenueCatManagedSubscription()) return false
    return !!user()?.stripeCustomerID || hasStripeResourceSubscription()
  }
  // A paid legacy plan with no recorded provider (granted, comped or minted)
  // has nothing to manage here and must not be offered a second checkout.
  const hasUnmanagedPaidPlan = () =>
    hasPaidSubscription() &&
    !isRevenueCatManagedSubscription() &&
    !canManageStripeSubscription()

  const handleSubscribe = async () => {
    if (!legacyAcquisition()) return
    // Stripe redirects would drop a demo visitor out of the page.
    if (import.meta.env.VITE_SIMULATOR) return showDemoHandoff()
    if (!isUserReady()) {
      toast.error(t(msg("Your billing profile is not available yet")))
      return
    }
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
      await openURLForCurrentPlatform(session.url)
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
    if (import.meta.env.VITE_SIMULATOR) return showDemoHandoff()
    if (billingAction() !== null) return
    const userID = authUser()?.uid
    if (!userID || !isUserReady()) {
      toast.error(t(msg("Your billing profile is not available yet")))
      return
    }
    setPortalHandoff(null)
    setBillingAction("portal")
    try {
      const session = await createBillingPortalSession({
        stripeCustomerID: user()?.stripeCustomerID,
      })
      if (authUser()?.uid !== userID) return
      await openURLForCurrentPlatform(session.url)
      if (isPWA || isDesktopApp())
        setPortalHandoff({
          userID,
          url: session.url,
          createdAt: Date.now(),
        })
    } catch (error) {
      if (authUser()?.uid !== userID) return
      setBillingAction(null)
      notifyError(error, t, {
        operation: t(msg("Unable to open subscription portal")),
        where: "Settings › Billing",
      })
    } finally {
      // Only installed apps stay on this page after an external handoff.
      // A normal tab keeps its loading state until navigation commits.
      if (isPWA || isDesktopApp() || authUser()?.uid !== userID)
        setBillingAction(null)
    }
  }

  const handleOpenPortalAgain = async () => {
    const url = portalURL()
    if (!url || billingAction() !== null) return
    const age = Date.now() - portalHandoff()!.createdAt
    if (age < 0 || age >= PORTAL_REOPEN_WINDOW_MS) {
      void handleManageSubscription()
      return
    }
    try {
      await openURLForCurrentPlatform(url)
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Unable to open subscription portal")),
        where: "Settings › Billing",
      })
    }
  }

  return (
    <div
      class={
        props.embedded
          ? "billing-settings flex min-w-0 w-full flex-col"
          : "billing-settings mx-auto flex min-w-0 w-full max-w-5xl flex-col gap-4 p-4 md:p-6"
      }
    >
      {/* Subscribe first, then offer auto-top-up as its own opt-in step. */}
      <AutoTopUpOffer onSetUp={openAutoTopUpSetup} />
      <NewsletterOfferCard />
      <ReferralInviteNote />
      <ResourcePlanCard
        onCatalogReady={(enabled) => setHasResourceCatalog(enabled)}
      />
      <TaoFundingCard />
      <EvaluationBudgetCard />
      <details
        class="border-t"
        open={
          new URLSearchParams(window.location.search).get("funding") === "tao"
        }
      >
        <summary class="billing-disclosure">
          {/* "Instead" only reads right before someone has a plan. */}
          <Show
            when={hasStripeResourceSubscription()}
            fallback={<T>Buy credits instead</T>}
          >
            <T>Buy credits</T>
          </Show>
        </summary>
        <CreditTopUpCard showBalance={props.showBalance} />
        <details>
          <summary class="billing-disclosure">
            <T>Developer payment fixtures</T>
          </summary>
          <CryptoTopUpCard />
        </details>
      </details>
      {/* This surface is personal; organization billing lives in the Admin
          console. */}
      <div id="personal-auto-top-up" tabindex={-1}>
        <AutoTopUpCard openRequest={autoTopUpOpenRequest()} />
      </div>
      <details class="border-t">
        <summary class="billing-disclosure">
          <T>Usage details and spending controls</T>
        </summary>
        <ResourceUsageCard />
      </details>
      <Show
        when={
          legacyAcquisition() ||
          // A failed snapshot still shows status and balance, with no
          // checkout (legacyAcquisition fails closed).
          (!hasResourceCatalog() && personalBilling.query.isError) ||
          canManageStripeSubscription() ||
          isRevenueCatManagedSubscription() ||
          showTestFlightFields() ||
          showTestFlightBalance() ||
          userQuery.isError
        }
      >
        <SettingsGroup
          title={
            <span class="flex items-center gap-2">
              <CreditCard class="h-4 w-4 text-muted-foreground" />
              <T>Ditto billing</T>
            </span>
          }
          description={
            props.embedded ? undefined : (
              <T>
                Set up Ditto-managed provider access when you do not want to
                bring your own keys.
              </T>
            )
          }
        >
          <Show when={userQuery.isError}>
            <SettingsRow
              tone="warning"
              role="alert"
              title={<T>Billing profile unavailable</T>}
              description={
                <T>
                  Ditto could not verify your current plan or balance. Financial
                  actions stay disabled until the profile loads.
                </T>
              }
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="min-h-11"
                  onClick={() => void userQuery.refetch()}
                >
                  <T>Try again</T>
                </Button>
              }
            />
          </Show>
          <SettingsRow
            title={<T>Status</T>}
            action={
              <Show
                when={!userQuery.isPending && !planStatusResolving()}
                fallback={<Skeleton class="h-4 w-20 rounded" />}
              >
                <span class="text-sm font-medium">
                  {userQuery.isError ? t(msg("Unavailable")) : statusLabel()}
                </span>
              </Show>
            }
          />
          <Show when={props.showBalance !== false}>
            <SettingsRow
              title={<T>Balance</T>}
              action={
                <Show
                  when={!userQuery.isPending}
                  fallback={<Skeleton class="h-4 w-16 rounded" />}
                >
                  <span class="text-sm font-medium">
                    {userQuery.isError
                      ? t(msg("Unavailable"))
                      : formatDollarBalance(user()?.balance)}
                  </span>
                </Show>
              }
            />
          </Show>
          <Show when={showTestFlightFields()}>
            <SettingsRow
              title={<T>Status - TestFlight</T>}
              tone="warning"
              action={
                <span class="text-sm font-medium">
                  {testFlightStatusLabel()}
                </span>
              }
            />
          </Show>
          <Show when={showTestFlightBalance()}>
            <SettingsRow
              title={<T>Test Balance</T>}
              tone="warning"
              action={
                <span class="text-sm font-medium">
                  {formatDollarBalance(user()?.testBalance)}
                </span>
              }
            />
          </Show>

          <Show
            when={isRevenueCatManagedSubscription()}
            fallback={
              <>
                <Show when={legacyAcquisition() && !hasUnmanagedPaidPlan()}>
                  <Show
                    when={!tiersQuery.isPending}
                    fallback={
                      <div class="border-t">
                        <For each={[0, 1, 2]}>
                          {() => (
                            <SettingsRow
                              title={<Skeleton class="h-4 w-24 rounded" />}
                              description={
                                <Skeleton class="h-3 w-44 rounded" />
                              }
                              action={<Skeleton class="h-5 w-16 rounded" />}
                            />
                          )}
                        </For>
                      </div>
                    }
                  >
                    <Show
                      when={paidTiers().length > 0}
                      fallback={
                        <SettingsRow
                          class="border-t"
                          title={
                            <T>
                              Subscription tiers are not available right now.
                            </T>
                          }
                          tone="warning"
                          role="status"
                          action={
                            <Button
                              variant="outline"
                              onClick={() => void tiersQuery.refetch()}
                            >
                              <T>Try again</T>
                            </Button>
                          }
                        />
                      }
                    >
                      <ul class="m-0 list-none border-t p-0">
                        <For each={paidTiers()}>
                          {(tier) => {
                            const isSelected = () =>
                              selectedTier()?.planTier === tier.planTier
                            const planLabelID = `billing-plan-${tier.planTier}-label`
                            const planDescriptionID = `billing-plan-${tier.planTier}-description`
                            const planPriceID = `billing-plan-${tier.planTier}-price`
                            const planStateID = `billing-plan-${tier.planTier}-state`
                            return (
                              <SettingsRow
                                as="li"
                                class={cn(
                                  "billing-plan-row relative transition-colors",
                                  !isSelected() && "hover:bg-muted/45"
                                )}
                                tone={isSelected() ? "positive" : "neutral"}
                                title={
                                  <>
                                    <button
                                      type="button"
                                      class="settings-row-open cursor-pointer bg-transparent"
                                      aria-labelledby={`${planLabelID} ${planPriceID}`}
                                      aria-describedby={
                                        isSelected() ||
                                        currentPlanTier() === tier.planTier
                                          ? `${planDescriptionID} ${planStateID}`
                                          : planDescriptionID
                                      }
                                      aria-pressed={
                                        isSelected() ? "true" : "false"
                                      }
                                      onClick={() =>
                                        setSelectedPlanTier(tier.planTier)
                                      }
                                    />
                                    <span
                                      id={planLabelID}
                                      class="flex flex-wrap items-center gap-2"
                                    >
                                      {planTierDisplayName(
                                        tier.planTier,
                                        tier.name
                                      )}
                                      <Show when={tier.mostPopular}>
                                        <span class="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                                          <Sparkles class="h-3 w-3" />
                                          <T>Recommended</T>
                                        </span>
                                      </Show>
                                    </span>
                                  </>
                                }
                                description={
                                  <span id={planDescriptionID}>
                                    {tier.description}
                                    <Show
                                      when={(tier.features?.length ?? 0) > 0}
                                    >
                                      <ul class="mt-2 space-y-1">
                                        <For each={tier.features ?? []}>
                                          {(feature) => (
                                            <li class="flex items-start gap-2 text-foreground/80">
                                              <Check class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                                              <span>{feature}</span>
                                            </li>
                                          )}
                                        </For>
                                      </ul>
                                    </Show>
                                  </span>
                                }
                                action={
                                  <span class="flex shrink-0 flex-col items-end gap-1 text-right">
                                    <span
                                      id={planPriceID}
                                      class="text-sm font-semibold text-foreground"
                                    >
                                      {formatMonthlyPrice(tier)}
                                    </span>
                                    <Show
                                      when={
                                        isSelected() ||
                                        currentPlanTier() === tier.planTier
                                      }
                                    >
                                      <span
                                        id={planStateID}
                                        class="flex items-center gap-1 text-xs font-medium text-primary"
                                      >
                                        <Check class="h-3.5 w-3.5" />
                                        {currentPlanTier() === tier.planTier ? (
                                          <T>Current plan</T>
                                        ) : canManageStripeSubscription() ? (
                                          <T>Previewing</T>
                                        ) : (
                                          <T>Selected</T>
                                        )}
                                      </span>
                                    </Show>
                                  </span>
                                }
                              />
                            )
                          }}
                        </For>
                      </ul>
                      <p class="m-0 border-t px-4 py-3 text-xs text-muted-foreground">
                        <T>
                          Every account starts free with pay-as-you-go credits
                          and includes memory, threads, and subjects. Bring your
                          own provider keys under BYOK to unlock higher limits
                          without a subscription. Prices in USD per month.
                        </T>
                      </p>
                    </Show>
                  </Show>
                </Show>
                <Show
                  when={canManageStripeSubscription()}
                  fallback={
                    <Show when={legacyAcquisition() && !hasUnmanagedPaidPlan()}>
                      <SettingsRow
                        class="[&>.settings-row-action]:w-full"
                        action={
                          <Button
                            class="w-full"
                            disabled={
                              !legacyAcquisition() ||
                              billingAction() !== null ||
                              tiersQuery.isPending ||
                              !selectedTier() ||
                              !isUserReady()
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
                                    <Var>
                                      {formatMonthlyPrice(selectedTier())}
                                    </Var>
                                  </T>
                                </>
                              }
                            >
                              <Loader2 class="h-4 w-4 animate-spin" />
                              <T>Opening checkout</T>
                            </Show>
                          </Button>
                        }
                      />
                    </Show>
                  }
                >
                  <>
                    <SettingsRow
                      class="[&>.settings-row-action]:w-full"
                      description={
                        <span id={portalDescriptionID}>
                          <T>
                            Plan selections here are for comparison. Choose and
                            confirm changes in the billing portal.
                          </T>
                        </span>
                      }
                      action={
                        <Button
                          class="w-full"
                          aria-describedby={portalDescriptionID}
                          variant="outline"
                          disabled={billingAction() !== null || !isUserReady()}
                          onClick={() =>
                            portalURL()
                              ? handleOpenPortalAgain()
                              : void handleManageSubscription()
                          }
                        >
                          <Show
                            when={billingAction() === "portal"}
                            fallback={
                              <>
                                <ExternalLink class="h-4 w-4" />
                                <Show
                                  when={portalURL()}
                                  fallback={<T>Manage subscription</T>}
                                >
                                  <T>Open again</T>
                                </Show>
                              </>
                            }
                          >
                            <Loader2 class="h-4 w-4 animate-spin" />
                            <T>Opening portal</T>
                          </Show>
                        </Button>
                      }
                    />
                    <Show when={portalURL()}>
                      <SettingsRow
                        role="status"
                        title={<T>Continue on Stripe in your browser</T>}
                      />
                    </Show>
                  </>
                </Show>
              </>
            }
          >
            <SettingsRow
              title={<T>Managed through Apple</T>}
              description={
                <T>
                  You chose to manage billing through Apple. Open Ditto on iOS
                  or Apple Subscriptions to make changes to this plan.
                </T>
              }
              role="status"
            />
          </Show>
        </SettingsGroup>
      </Show>
    </div>
  )
}

const NativeBillingTabContent: Component<{ embedded?: boolean }> = (props) => {
  const content = (
    <>
      <ReferralInviteNote />
      <Show
        when={isNativeIOSPlatform()}
        fallback={
          <>
            <CreditTopUpCard />
            <NativeBillingLink />
          </>
        }
      >
        <NativeRevenueCatBillingCard embedded />
      </Show>
    </>
  )

  if (props.embedded) return content

  return (
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6">
      {content}
    </div>
  )
}

const BillingTabContent: Component<{
  embedded?: boolean
  showBalance?: boolean
}> = (props) => (
  <Show
    when={!isNativePlatform()}
    fallback={<NativeBillingTabContent embedded={props.embedded} />}
  >
    <WebBillingTabContent
      embedded={props.embedded}
      showBalance={props.showBalance}
    />
  </Show>
)

export default BillingTabContent
