import { accountKeyPart } from "@/lib/accountStorage"
import { openURLForCurrentPlatform } from "@/lib/desktop"
import { deepData, queryData } from "@/lib/queryData"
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
  snapshot,
  untrack,
} from "solid-js"
import { toast } from "@/lib/toast"
import { getAutoTopUp } from "@/api/autoTopUp"
import { peekAutoTopUpSetupHandoff } from "@/lib/billingHandoff"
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
  SettingsDisclosure,
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { msg, T, useT, Var } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { requestSettings } from "@/hooks/useHomeScreen"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { useWeeklyLimit } from "@/hooks/useWeeklyLimit"
import { useUser } from "@/hooks/useUser"
import {
  formatCreditAmount,
  formatCredits,
  formatDollarBalance,
  formatSubscriptionStatus,
  formatWeeklyRemaining,
} from "@/lib/billingFormat"
import {
  getInitialBillingStoreEnvironment,
  loadBillingStoreEnvironment,
} from "@/lib/billingEnvironment"
import { getPlatformInfo, isDesktopApp, isNativePlatform } from "@/lib/platform"
import { isRevenueCatNativeAvailable } from "@/lib/revenueCatPurchases"
import { notifyError } from "@/lib/errors"
import { isPayAsYouGoPlan, planTierDisplayName } from "@/lib/planTierNames"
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
import LockToSubscribeSection from "./LockToSubscribeCard"
import ResourcePlanCard from "./ResourcePlanCard"
import NewsletterOfferCard from "./NewsletterOfferCard"
import OrgSpendLimitsLinks from "./OrgSpendLimitsLinks"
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
  let retainedUserID = untrack(() => authUser()?.uid)
  const [retainedUser, setRetainedUser] = createSignal<User | undefined>(
    untrack(() =>
      userQuery.isPending || userQuery.isError
        ? undefined
        : snapshot(queryData(userQuery))
    )
  )
  createEffect(
    () => ({
      nextUserID: authUser()?.uid,
      currentUser: snapshot(deepData(queryData(userQuery))),
    }),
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
  const weeklyLimit = useWeeklyLimit(personalBilling.snapshot)
  const versionedPlan = () => {
    const snapshot = personalBilling.snapshot()
    return snapshot?.billingModel === "flexible_credits" &&
      snapshot.status !== "legacy"
      ? snapshot
      : undefined
  }
  const planStatusResolving = () =>
    !personalBilling.snapshot() && !personalBilling.query.isError
  const autoTopUpSummaryQuery = useQuery(() => ({
    queryKey: ["autoTopUp", authUser()?.uid, "personal"],
    queryFn: () => getAutoTopUp(),
    retry: false,
    staleTime: 15_000,
    enabled: !!authUser()?.uid && !import.meta.env.VITE_SIMULATOR,
  }))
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

  const statusLabel = () => {
    const versioned = versionedPlan()
    if (!versioned) {
      const legacyStatus = user()?.subscriptionStatus
      if (!legacyStatus || legacyStatus === "free")
        return t(msg("Pay as you go"))
      return formatSubscriptionStatus(legacyStatus)
    }
    if (versioned.status === "unavailable") return t(msg("Unavailable"))
    if (isPayAsYouGoPlan(versioned.planKey)) return t(msg("Pay as you go"))
    return versioned.status === "active"
      ? t(msg("{{tier}} · Active"), { tier: versioned.planName })
      : t(msg("{{tier}} · Payment needed"), { tier: versioned.planName })
  }
  const summaryBalanceLabel = createMemo(() => {
    if (userQuery.isPending)
      return userQuery.fetchStatus === "idle" ? "—" : null
    if (userQuery.isError) return t(msg("Unavailable"))
    const amount = user()?.balance
    return amount == null ? "—" : formatCredits(amount, t)
  })
  const summaryAllowanceSub = () => {
    if (userQuery.isPending || userQuery.isError) return undefined
    const topUp = user()?.balance
    if (topUp == null) return undefined
    const current = personalBilling.snapshot()
    const allowance = current?.flexibleAllowance
    const weekly = weeklyLimit()
    // Weekly plans are described as usage, never as a credit amount.
    if (weekly)
      return weekly.unlimitedActive
        ? t(msg("Weekly limit temporarily lifted"))
        : t(msg("{{percent}} of weekly usage left + {{topUp}} top-up"), {
            percent: formatWeeklyRemaining(weekly),
            topUp: formatCreditAmount(topUp),
          })
    if (!allowance || !allowance.granted) return undefined
    return t(msg("{{plan}} plan + {{topUp}} top-up"), {
      plan: formatCreditAmount(allowance.remaining),
      topUp: formatCreditAmount(topUp),
    })
  }
  const summaryAutoRefillLabel = () => {
    if (import.meta.env.VITE_SIMULATOR) return t(msg("Off"))
    const cfg = queryData(autoTopUpSummaryQuery)
    if (!cfg) {
      if (autoTopUpSummaryQuery.isError) return t(msg("Unavailable"))
      if (autoTopUpSummaryQuery.isPending) return "—"
      return t(msg("Off"))
    }
    if (!cfg.enabled) return t(msg("Off"))
    const cap = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: cfg.monthlyBudgetCents % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(cfg.monthlyBudgetCents / 100)
    return t(msg("On · {{cap}}/mo cap"), { cap })
  }
  const [creditMode, setCreditMode] = createSignal<"onetime" | "auto">(
    "onetime"
  )
  // Returning from Stripe card setup for auto-refill must mount/reveal
  // AutoTopUpCard so it consumes the handoff marker and reopens setup.
  // Only reset to "onetime" when switching to a different account.
  let creditModeUserID = untrack(() => authUser()?.uid)
  createEffect(
    () => authUser()?.uid,
    (uid) => {
      if (uid && peekAutoTopUpSetupHandoff(`${accountKeyPart(uid)}:personal`)) {
        creditModeUserID = uid
        setCreditMode("auto")
        return
      }
      if (uid !== creditModeUserID) {
        creditModeUserID = uid
        setCreditMode("onetime")
      }
    }
  )
  const [usageDetailsOpen, setUsageDetailsOpen] = createSignal(false)
  const hasUsageDetails = () =>
    personalBilling.query.isError ||
    (!!personalBilling.snapshot() &&
      personalBilling.snapshot()?.status !== "unavailable")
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
    setCreditMode("auto")
    setAutoTopUpOpenRequest((request) => request + 1)
    queueMicrotask(() => {
      const target = document.getElementById("personal-auto-top-up")
      target?.scrollIntoView?.({ behavior: "smooth", block: "start" })
      target?.focus({ preventScroll: true })
    })
  }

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
  // Native store management needs positive evidence: the server reports
  // "revenuecat" (or status "native" with nativeStore) for every App Store
  // or Google Play subscription. A paid legacy tier with no recorded
  // provider is not a native store subscription.
  const nativeBillingStore = (): "apple" | "google_play" | "unknown" => {
    const resourceSub = queryData(resourceSubscriptionQuery)
    if (resourceSub?.nativeStore === "google_play") return "google_play"
    if (resourceSub?.nativeStore === "apple") return "apple"
    if (hasTestFlightSubscription()) return "apple"
    if (resourceSub && !resourceSub.legacy) return "unknown"
    // Legacy numeric tiers (Spark/Strong/Hero) are iOS-only.
    if ((user()?.planTier ?? 0) > 0) {
      return "apple"
    }
    return "unknown"
  }
  const isRevenueCatManagedSubscription = () =>
    hasTestFlightSubscription() ||
    (hasPaidSubscription() && user()?.billingProvider === "revenuecat") ||
    queryData(resourceSubscriptionQuery)?.status === "native"
  // Retained like the profile above: a query reset or refetch must not hide
  // and re-show the billing group (it moved the Usage scroll position).
  let retainedPlanUserID = untrack(() => authUser()?.uid)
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
          ? "billing-settings flex min-w-0 w-full flex-col gap-2"
          : "billing-settings mx-auto flex min-w-0 w-full max-w-5xl flex-col gap-4 p-4 md:p-6"
      }
    >
      {/* Band 1: Calm 4-cell summary strip (Plan · Credits · Auto-refill · Invoices). */}
      <div
        class="billing-summary-strip"
        role="region"
        aria-label={t(msg("Billing summary"))}
      >
        <div class="billing-summary-cell">
          <span class="billing-summary-label">
            <T>Current plan</T>
          </span>
          <span class="billing-summary-value">
            <Show
              when={!userQuery.isPending && !planStatusResolving()}
              fallback={<Skeleton class="h-5 w-24 rounded" />}
            >
              {userQuery.isError ? t(msg("Unavailable")) : statusLabel()}
            </Show>
          </span>
        </div>
        <div class="billing-summary-cell">
          <span class="billing-summary-label">
            <T>Available credits</T>
          </span>
          <span
            class="billing-summary-value"
            data-testid="billing-credit-balance"
          >
            <Show
              when={summaryBalanceLabel() !== null}
              fallback={<Skeleton class="h-5 w-20 rounded" />}
            >
              {summaryBalanceLabel()}
            </Show>
          </span>
          <Show when={summaryAllowanceSub()}>
            {(sub) => <span class="billing-summary-sub">{sub()}</span>}
          </Show>
        </div>
        <div class="billing-summary-cell">
          <span class="billing-summary-label">
            <T>Auto-refill</T>
          </span>
          <span class="billing-summary-value">{summaryAutoRefillLabel()}</span>
        </div>
        <div class="billing-summary-cell">
          <span class="billing-summary-label">
            <T>Billing &amp; invoices</T>
          </span>
          <div class="mt-0.5">
            <Show
              when={canManageStripeSubscription()}
              fallback={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => requestSettings("receipts")}
                >
                  <T>View receipts</T>
                </Button>
              }
            >
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={billingAction() !== null || !isUserReady()}
                onClick={() =>
                  portalURL()
                    ? handleOpenPortalAgain()
                    : void handleManageSubscription()
                }
              >
                <ExternalLink class="h-3.5 w-3.5" />
                <T>Stripe portal</T>
              </Button>
            </Show>
          </div>
        </div>
      </div>

      {/* Contextual banners (self-gating: at most one applies at a time). */}
      <AutoTopUpOffer onSetUp={openAutoTopUpSetup} />
      <NewsletterOfferCard />
      <ReferralInviteNote />

      {/* Band 2: Plans (Pay as you go · Plus · Pro). */}
      <ResourcePlanCard
        onCatalogReady={(enabled) => setHasResourceCatalog(enabled)}
      />

      {/* Lock SN118 alpha instead of paying (hidden while its flag is off). */}
      <LockToSubscribeSection />

      {/* Band 3: Unified Add credits & auto-refill. */}
      <SettingsGroup
        title={<T>Add credits &amp; auto-refill</T>}
        description={
          <T>
            Buy one-time credit packs anytime or turn on auto-refill with a
            monthly cap you control.
          </T>
        }
      >
        <div class="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <div
            class="billing-segmented"
            role="group"
            aria-label={t(msg("Credit funding mode"))}
          >
            <button
              type="button"
              class="billing-segmented-btn"
              aria-pressed={creditMode() === "onetime" ? "true" : "false"}
              onClick={() => setCreditMode("onetime")}
            >
              <T>One-time pack</T>
            </button>
            <button
              type="button"
              class="billing-segmented-btn"
              aria-pressed={creditMode() === "auto" ? "true" : "false"}
              onClick={() => setCreditMode("auto")}
            >
              <T>Auto-refill</T>
            </button>
          </div>
        </div>
        {/* Keep both funding panels mounted so switching modes preserves
            unsaved amounts, cap edits, and consent state. */}
        <div hidden={creditMode() !== "onetime"}>
          <CreditTopUpCard embedded showBalance={false} />
        </div>
        <div
          id="personal-auto-top-up"
          tabindex={-1}
          hidden={creditMode() !== "auto"}
        >
          <Show
            when={!import.meta.env.VITE_SIMULATOR}
            fallback={
              <p class="p-4 text-sm text-muted-foreground">
                <T>
                  Auto-refill lets Ditto automatically add credits when your
                  balance runs low, up to a monthly cap you choose. Sign in on a
                  live account to configure your card and limits.
                </T>
              </p>
            }
          >
            <AutoTopUpCard embedded openRequest={autoTopUpOpenRequest()} />
          </Show>
        </div>
      </SettingsGroup>

      {/* Secondary disclosure: Usage & resource limits (only shown when
          resource billing data or an error exists — never an empty box). */}
      <Show when={hasUsageDetails()}>
        <SettingsGroup>
          <SettingsDisclosure
            open={usageDetailsOpen()}
            onOpenChange={setUsageDetailsOpen}
            label={t(msg("Usage & resource limits"))}
            title={<T>Usage &amp; resource limits</T>}
            description={
              <Show
                when={weeklyLimit()}
                fallback={
                  <T>
                    Monthly included credits, projected pace, and resource
                    capacities.
                  </T>
                }
              >
                <T>Weekly usage, projected pace, and resource capacities.</T>
              </Show>
            }
          >
            <ResourceUsageCard embedded />
          </SettingsDisclosure>
        </SettingsGroup>
      </Show>
      <OrgSpendLimitsLinks />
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
          class="mt-4"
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
                  <span class="text-sm font-medium tabular-nums">
                    {userQuery.isError
                      ? t(msg("Unavailable"))
                      : formatCredits(user()?.balance, t)}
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
                      description={
                        <span id={portalDescriptionID}>
                          <Show
                            when={legacyAcquisition()}
                            fallback={
                              <T>
                                Update your payment method, download invoices,
                                or cancel your subscription in Stripe.
                              </T>
                            }
                          >
                            <T>
                              Plan selections here are for comparison. Choose
                              and confirm changes in the billing portal.
                            </T>
                          </Show>
                        </span>
                      }
                      action={
                        <Button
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
              title={
                nativeBillingStore() === "google_play" ? (
                  <T>Managed through Google Play</T>
                ) : nativeBillingStore() === "apple" ? (
                  <T>Managed through Apple</T>
                ) : (
                  <T>Managed through mobile app store</T>
                )
              }
              description={
                nativeBillingStore() === "google_play" ? (
                  <T>
                    You chose to manage billing through Google Play. Open Ditto
                    on Android or Google Play Subscriptions to make changes to
                    this plan.
                  </T>
                ) : nativeBillingStore() === "apple" ? (
                  <T>
                    You chose to manage billing through Apple. Open Ditto on iOS
                    or Apple Subscriptions to make changes to this plan.
                  </T>
                ) : (
                  <T>
                    You chose to manage billing through your mobile app store.
                    Open Ditto on that device or your app store subscriptions to
                    make changes to this plan.
                  </T>
                )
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
        when={isRevenueCatNativeAvailable()}
        fallback={
          <>
            <CreditTopUpCard />
            <NativeBillingLink />
          </>
        }
      >
        <NativeRevenueCatBillingCard embedded />
      </Show>
      <OrgSpendLimitsLinks />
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
