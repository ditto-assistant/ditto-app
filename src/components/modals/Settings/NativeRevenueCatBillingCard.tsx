import { useQuery } from "@tanstack/solid-query"
import {
  AlertCircle,
  Check,
  CreditCard,
  ExternalLink,
  Loader2,
  RotateCcw,
  Sparkles,
} from "@/components/v2/V2AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  onMount,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import {
  refreshRevenueCatSubscription,
  type RevenueCatRefreshResponse,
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
import { useAppStorefront } from "@/hooks/useAppStorefront"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT, Var } from "@/i18n"
import {
  formatDollarBalance,
  formatSubscriptionStatus,
  formatTokenBalance,
} from "@/lib/billingFormat"
import {
  type BillingStoreEnvironment,
  getInitialBillingStoreEnvironment,
  isTestBillingEnvironment,
  loadBillingStoreEnvironment,
} from "@/lib/billingEnvironment"
import { showNativeSubscriptionManagement } from "@/lib/nativeSubscriptionManagement"
import {
  planTierDisplayName,
  planTierPresentationText,
} from "@/lib/planTierNames"
import {
  getRevenueCatEntitlementId,
  hasRevenueCatCancelledRenewal,
  isRevenueCatOwnershipConflict,
  isRevenueCatPurchaseCancelled,
  loadRevenueCatCustomerInfo,
  loadRevenueCatPlans,
  type NativeBillingPeriod,
  type NativePurchasePlan,
  preflightRevenueCatSubscriptionPurchase,
  purchaseRevenueCatPlan,
  restoreRevenueCatPurchases,
  REVENUECAT_OWNERSHIP_CONFLICT_MESSAGE,
  syncRevenueCatCustomerInfo,
} from "@/lib/revenueCatPurchases"
import { formatSubscriptionTokenGrant } from "@/lib/subscriptionTokenGrants"
import {
  canShowTestFlightBillingFields,
  formatTestFlightSubscriptionStatus,
  hasActiveTestFlightSubscription,
  hasVisibleTestFlightBalance,
  testFlightPlanTierNumber,
} from "@/lib/testFlightBilling"
import { DITTO_WEB_USAGE_URL } from "@/lib/urls"
import { cn } from "@/lib/utils"
import {
  type CreditBalanceSnapshot,
  NativeCreditTopUpSection,
} from "./CreditTopUpCard"

const RECONCILE_ATTEMPTS = 4
const RECONCILE_DELAY_MS = 1250
const TERMS_URL = "https://heyditto.ai/terms"
const PRIVACY_URL = "https://heyditto.ai/privacy"
const APPLE_STANDARD_EULA_URL =
  "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/"
const BILLING_PERIOD_TABS: Array<{
  label: string
  value: Extract<NativeBillingPeriod, "monthly" | "yearly">
}> = [
  { label: msg("Monthly"), value: "monthly" },
  { label: msg("Yearly"), value: "yearly" },
]

const disambiguatedCurrencySymbolPattern =
  /(?:[A-Z]{1,3}\$|\$[A-Z]{1,3}|[A-Z]{1,3}¥|¥[A-Z]{1,3})/

type Account = NonNullable<ReturnType<typeof useUser>["data"]>
type AccountPatch = Partial<Account>

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function revenueCatBillingErrorMessage(error: unknown, fallback: string) {
  if (isRevenueCatOwnershipConflict(error)) {
    return REVENUECAT_OWNERSHIP_CONFLICT_MESSAGE
  }
  return error instanceof Error ? error.message : fallback
}

function isSubscribed(user: ReturnType<typeof useUser>["data"] | undefined) {
  return (user?.planTier ?? 0) > 0 || user?.subscriptionStatus === "active"
}

function hasVisibleTestBalance(
  user: ReturnType<typeof useUser>["data"] | undefined,
  environment: BillingStoreEnvironment | null | undefined
) {
  return hasVisibleTestFlightBalance(user, environment)
}

function hasSyncedCancellation(
  user: ReturnType<typeof useUser>["data"] | undefined,
  environment: BillingStoreEnvironment | null | undefined
) {
  if (!user) return false
  return (
    user?.cancelAtPeriodEnd === true ||
    user?.subscriptionStatus === "canceled" ||
    (!isSubscribed(user) && !hasActiveTestFlightSubscription(user, environment))
  )
}

function hasOwnField<T extends object>(value: T, field: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(value, field)
}

function accountPatchFromRevenueCatRefresh(
  refresh: RevenueCatRefreshResponse | null
): AccountPatch | null {
  if (!refresh) return null

  const patch: AccountPatch = {}

  if (hasOwnField(refresh, "balance")) patch.balance = refresh.balance
  if (hasOwnField(refresh, "billingProvider")) {
    patch.billingProvider = refresh.billingProvider
  }
  if (hasOwnField(refresh, "cancelAtPeriodEnd")) {
    patch.cancelAtPeriodEnd = refresh.cancelAtPeriodEnd
  }
  if (hasOwnField(refresh, "currentPeriodEnd")) {
    patch.currentPeriodEnd = refresh.currentPeriodEnd
  }
  if (hasOwnField(refresh, "planTier")) patch.planTier = refresh.planTier
  if (hasOwnField(refresh, "subscriptionStatus")) {
    patch.subscriptionStatus = refresh.subscriptionStatus
  } else if (refresh.active === true) {
    patch.subscriptionStatus = "active"
  }
  if (hasOwnField(refresh, "testBalance")) {
    patch.testBalance = refresh.testBalance
  }
  if (hasOwnField(refresh, "testCurrentPeriodEnd")) {
    patch.testCurrentPeriodEnd = refresh.testCurrentPeriodEnd
  }
  if (hasOwnField(refresh, "testPlanTier")) {
    patch.testPlanTier = refresh.testPlanTier
  }
  if (hasOwnField(refresh, "testSubscriptionStatus")) {
    patch.testSubscriptionStatus = refresh.testSubscriptionStatus
  } else if (refresh.testActive === true) {
    patch.testSubscriptionStatus = "active"
  }
  if (hasOwnField(refresh, "trialEnd")) patch.trialEnd = refresh.trialEnd

  return Object.keys(patch).length > 0 ? patch : null
}

function applyAccountPatch(
  user: ReturnType<typeof useUser>["data"] | undefined,
  patch: AccountPatch | null
) {
  if (!user || !patch) return user
  return {
    ...user,
    ...patch,
  }
}

function refreshShowsActiveTestFlight(
  refresh: RevenueCatRefreshResponse | null
) {
  return (
    refresh?.testActive === true ||
    refresh?.testSubscriptionStatus === "active" ||
    refresh?.testSubscriptionStatus === "trialing" ||
    (refresh?.testPlanTier ?? 0) > 0
  )
}

type ReconcileAccountOptions = {
  expectedPlanTier?: number
  minimumBalance?: number
  minimumTestBalance?: number
  requireRefreshSuccess?: boolean
  syncRevenueCatBeforeRefresh?: boolean
  syncRevenueCatReason?: string
}

function meetsMinimumBalance(
  balance: number | undefined,
  minimum: number | undefined
) {
  return typeof minimum !== "number" || (balance ?? 0) >= minimum
}

function shouldAppendCurrencyCode(priceText: string, currencyCode?: string) {
  const normalizedCode = currencyCode?.trim().toUpperCase()
  if (!normalizedCode) return false

  const normalizedPrice = priceText.toUpperCase()
  if (
    normalizedPrice.includes(normalizedCode) ||
    disambiguatedCurrencySymbolPattern.test(normalizedPrice)
  ) {
    return false
  }

  if (priceText.includes("$") && normalizedCode !== "USD") return true
  if (
    priceText.includes("¥") &&
    (normalizedCode === "JPY" || normalizedCode === "CNY")
  ) {
    return true
  }

  return false
}

function formatPlanPriceText(priceText: string, currencyCode?: string) {
  return shouldAppendCurrencyCode(priceText, currencyCode)
    ? `${priceText} ${currencyCode?.trim().toUpperCase()}`
    : priceText
}

function tokenGrantHeading(billingPeriod: NativeBillingPeriod) {
  if (billingPeriod === "monthly") return msg("Tokens/month")
  if (billingPeriod === "yearly") return msg("Tokens/year")
  return msg("Tokens")
}

const ApplePurchaseLegalCopy: Component<{ includePlanManagement?: boolean }> = (
  props
) => (
  <p class="text-xs leading-5 text-muted-foreground">
    {props.includePlanManagement ? (
      <T>Apple handles payment, plan changes, and cancellation.</T>
    ) : (
      <T>Apple handles payment.</T>
    )}{" "}
    <T>By purchasing, you agree to Apple's standard</T>{" "}
    <a
      href={APPLE_STANDARD_EULA_URL}
      target="_blank"
      rel="noopener noreferrer"
      class="font-medium text-primary underline-offset-4 hover:underline"
    >
      <T>EULA</T>
    </a>{" "}
    <T>for iOS apps as well as Ditto's</T>{" "}
    <a
      href={TERMS_URL}
      target="_blank"
      rel="noopener noreferrer"
      class="font-medium text-primary underline-offset-4 hover:underline"
    >
      <T>Terms</T>
    </a>{" "}
    <T>and</T>{" "}
    <a
      href={PRIVACY_URL}
      target="_blank"
      rel="noopener noreferrer"
      class="font-medium text-primary underline-offset-4 hover:underline"
    >
      <T>Privacy Policy</T>
    </a>
    .
  </p>
)

function accountMatchesReconciliation(
  user: ReturnType<typeof useUser>["data"] | undefined,
  options: ReconcileAccountOptions,
  refresh: RevenueCatRefreshResponse | null,
  environment: BillingStoreEnvironment | null | undefined
): "production" | "testflight" | null {
  if (isSubscribed(user)) {
    if (
      typeof options.expectedPlanTier === "number" &&
      user?.planTier !== options.expectedPlanTier
    ) {
      return null
    }
    if (!meetsMinimumBalance(user?.balance, options.minimumBalance)) {
      return null
    }
    return "production"
  }

  if (
    hasActiveTestFlightSubscription(user, environment) &&
    refreshShowsActiveTestFlight(refresh) &&
    (typeof options.expectedPlanTier !== "number" ||
      user?.testPlanTier === options.expectedPlanTier ||
      refresh?.testPlanTier === options.expectedPlanTier) &&
    meetsMinimumBalance(user?.testBalance, options.minimumTestBalance)
  ) {
    return "testflight"
  }

  return null
}

const NativeRevenueCatBillingCard: Component<{ embedded?: boolean }> = (
  props
) => {
  const t = useT()
  const { user: authUser } = useAuth()
  const userQuery = useUser()
  const appStorefront = useAppStorefront()
  const [refreshAccountPatch, setRefreshAccountPatch] =
    createSignal<AccountPatch | null>(null)
  const [billingEnvironment, setBillingEnvironment] = createSignal(
    getInitialBillingStoreEnvironment()
  )
  const account = () =>
    userQuery.isLoading || userQuery.isPending
      ? undefined
      : applyAccountPatch(userQuery.data, refreshAccountPatch())
  const hasSubscription = () => isSubscribed(account())
  const hasStripeCustomer = () => !!account()?.stripeCustomerID
  const hasActiveWebBilling = () =>
    hasStripeCustomer() &&
    account()?.billingProvider === "stripe" &&
    account()?.subscriptionStatus === "active"
  const isTestEnvironment = () => isTestBillingEnvironment(billingEnvironment())
  const canShowExternalWebBilling = () => appStorefront.isUSAppStorefront()
  const shouldShowTokenBalances = () => !hasActiveWebBilling()
  const balanceLabel = () =>
    shouldShowTokenBalances() ? t(msg("Tokens")) : t(msg("Balance"))
  const testBalanceLabel = () =>
    shouldShowTokenBalances() ? t(msg("Test Tokens")) : t(msg("Test Balance"))
  const formatVisibleBalance = (balance?: number) =>
    shouldShowTokenBalances()
      ? formatTokenBalance(balance)
      : formatDollarBalance(balance)

  onMount(() => {
    void loadBillingStoreEnvironment().then(setBillingEnvironment)
  })

  const canUseRevenueCatBilling = () =>
    !!authUser()?.uid &&
    !userQuery.isLoading &&
    !userQuery.isPending &&
    !hasActiveWebBilling()
  const plansQuery = useQuery(() => ({
    queryKey: ["revenuecat-plans", authUser()?.uid],
    queryFn: () => loadRevenueCatPlans(authUser()?.uid),
    enabled: canUseRevenueCatBilling(),
    staleTime: 5 * 60 * 1000,
  }))
  const customerInfoQuery = useQuery(() => ({
    queryKey: ["revenuecat-customer-info", authUser()?.uid],
    queryFn: () => loadRevenueCatCustomerInfo(authUser()?.uid),
    enabled: canUseRevenueCatBilling(),
    staleTime: 30 * 1000,
  }))
  const [selectedPlanId, setSelectedPlanId] = createSignal<string | null>(null)
  const [selectedBillingPeriod, setSelectedBillingPeriod] =
    createSignal<NativeBillingPeriod>("monthly")
  const [purchasePlanId, setPurchasePlanId] = createSignal<string | null>(null)
  const [isRestoring, setIsRestoring] = createSignal(false)
  const [isManaging, setIsManaging] = createSignal(false)
  const [isConfirmingCancellation, setIsConfirmingCancellation] =
    createSignal(false)
  const [isReconciling, setIsReconciling] = createSignal(false)
  const [scheduledPlanId, setScheduledPlanId] = createSignal<string | null>(
    null
  )
  const [lastAutoSyncedCancellation, setLastAutoSyncedCancellation] =
    createSignal("")
  const [ownershipConflictAppUserID, setOwnershipConflictAppUserID] =
    createSignal<string | null>(null)

  const hasRevenueCatOwnershipConflict = () =>
    !!authUser()?.uid && ownershipConflictAppUserID() === authUser()?.uid
  const showRevenueCatBillingError = (
    error: unknown,
    fallback: string,
    appUserID: string
  ) => {
    if (isRevenueCatOwnershipConflict(error)) {
      setOwnershipConflictAppUserID(appUserID)
    }
    toast.error(revenueCatBillingErrorMessage(error, fallback))
  }
  const clearRevenueCatOwnershipConflict = (appUserID: string | undefined) => {
    if (!appUserID) return
    setOwnershipConflictAppUserID((current) =>
      current === appUserID ? null : current
    )
  }

  const handleCreditTopUpConfirmed = (snapshot: CreditBalanceSnapshot) => {
    const patch: AccountPatch = {}
    if (typeof snapshot.balance === "number") patch.balance = snapshot.balance
    if (typeof snapshot.testBalance === "number") {
      patch.testBalance = snapshot.testBalance
    }
    if (Object.keys(patch).length === 0) return

    setRefreshAccountPatch((current) => ({
      ...(current ?? {}),
      ...patch,
    }))
  }

  const plans = createMemo(() =>
    plansQuery.isLoading || plansQuery.isPending ? [] : (plansQuery.data ?? [])
  )
  const customerInfo = createMemo(() =>
    customerInfoQuery.isLoading ||
    customerInfoQuery.isPending ||
    customerInfoQuery.isError
      ? null
      : (customerInfoQuery.data ?? null)
  )
  const displayCustomerInfo = createMemo(() =>
    hasRevenueCatOwnershipConflict() ? null : customerInfo()
  )
  const activeProductIds = createMemo(() => {
    const info = displayCustomerInfo()
    if (!info) return new Set<string>()
    return new Set(info.activeSubscriptions ?? [])
  })
  const hasAppleManagedSubscription = () =>
    hasSubscription() ||
    hasActiveTestFlightSubscription(account(), billingEnvironment()) ||
    activeProductIds().size > 0
  const shouldShowExternalSubscribeOption = () =>
    canShowExternalWebBilling() && !hasAppleManagedSubscription()
  const activePlan = createMemo<NativePurchasePlan | null>(() => {
    const activeProducts = activeProductIds()
    return plans().find((plan) => activeProducts.has(plan.productId)) ?? null
  })
  const visibleBillingPeriod = createMemo<NativeBillingPeriod>(() => {
    const selected = selectedBillingPeriod()
    if (
      !selectedPlanId() &&
      (hasSubscription() ||
        hasActiveTestFlightSubscription(account(), billingEnvironment())) &&
      activePlan()
    ) {
      return activePlan()?.billingPeriod ?? selected
    }
    if (plans().some((plan) => plan.billingPeriod === selected)) {
      return selected
    }
    if (plans().some((plan) => plan.billingPeriod === "monthly")) {
      return "monthly"
    }
    if (plans().some((plan) => plan.billingPeriod === "yearly")) {
      return "yearly"
    }
    return plans()[0]?.billingPeriod ?? selected
  })
  const visiblePlans = createMemo(() =>
    plans().filter((plan) => plan.billingPeriod === visibleBillingPeriod())
  )
  const currentPlan = createMemo<NativePurchasePlan | null>(() => {
    const currentActivePlan = activePlan()
    if (currentActivePlan) return currentActivePlan

    if (
      hasActiveTestFlightSubscription(account(), billingEnvironment()) &&
      !hasSubscription()
    ) {
      const testPlanTier = account()?.testPlanTier ?? 0
      if (testPlanTier <= 0) return null
      return plans().find((plan) => plan.tierNumber === testPlanTier) ?? null
    }

    if (displayCustomerInfo() || !hasSubscription()) return null

    const planTier = account()?.planTier ?? 0
    if (planTier <= 0) return null
    return (
      visiblePlans().find((plan) => plan.tierNumber === planTier) ??
      plans().find((plan) => plan.tierNumber === planTier) ??
      null
    )
  })
  const hasRevenueCatOnlySubscription = () =>
    currentPlan() !== null && !hasSubscription()
  const isPotentialScheduledPlanChange = (plan: NativePurchasePlan | null) => {
    const current = currentPlan()
    const currentTier =
      current?.tierNumber ??
      (hasAppleManagedSubscription()
        ? (account()?.planTier ?? account()?.testPlanTier ?? 0)
        : 0)
    return (
      !!plan &&
      hasAppleManagedSubscription() &&
      currentTier > 0 &&
      (plan.tierNumber < currentTier ||
        (plan.tierNumber === currentTier &&
          (!current?.billingPeriod ||
            plan.billingPeriod !== current.billingPeriod)))
    )
  }
  const isSameTierBillingPeriodChange = (plan: NativePurchasePlan | null) => {
    const current = currentPlan()
    return (
      !!plan &&
      !!current &&
      plan.tierNumber === current.tierNumber &&
      plan.billingPeriod !== current.billingPeriod
    )
  }
  const scheduledPlan = createMemo(() => {
    const id = scheduledPlanId()
    return id ? (plans().find((plan) => plan.id === id) ?? null) : null
  })
  const isScheduledPlan = (plan: NativePurchasePlan) =>
    scheduledPlan()?.id === plan.id
  const isCurrentPlan = (plan: NativePurchasePlan) => {
    const activeProducts = activeProductIds()
    if (activeProducts.has(plan.productId)) return true
    if (
      hasActiveTestFlightSubscription(account(), billingEnvironment()) &&
      !hasSubscription()
    ) {
      return currentPlan()?.id === plan.id
    }
    if (displayCustomerInfo()) return false

    return hasSubscription() && plan.tierNumber === (account()?.planTier ?? 0)
  }
  const subscriptionInfoForPlan = (plan: NativePurchasePlan | null) => {
    if (!plan) return null
    return (
      displayCustomerInfo()?.subscriptionsByProductIdentifier?.[
        plan.productId
      ] ?? null
    )
  }
  const backendSubscriptionIsEnding = () =>
    account()?.cancelAtPeriodEnd === true ||
    account()?.subscriptionStatus === "canceled"
  const isPlanEnding = (plan: NativePurchasePlan | null) => {
    if (!plan || !isCurrentPlan(plan)) return false
    if (scheduledPlan()) return true

    const subscriptionInfo = subscriptionInfoForPlan(plan)
    if (subscriptionInfo) {
      return (
        subscriptionInfo.willRenew === false ||
        !!subscriptionInfo.unsubscribeDetectedAt ||
        backendSubscriptionIsEnding()
      )
    }

    return backendSubscriptionIsEnding()
  }
  const currentSubscriptionIsEnding = () => {
    const plan = currentPlan()
    if (plan) return isPlanEnding(plan)
    return hasAppleManagedSubscription() && backendSubscriptionIsEnding()
  }
  const testFlightStatusLabel = () =>
    formatTestFlightSubscriptionStatus(
      currentPlan()?.title,
      testFlightPlanTierNumber(account(), currentPlan()?.tierNumber)
    )
  const revenueCatCancellationSignature = createMemo(() => {
    const info = displayCustomerInfo()
    if (!info || !hasRevenueCatCancelledRenewal(info)) return ""

    return (info.activeSubscriptions ?? [])
      .filter((productIdentifier) => {
        const subscription =
          info.subscriptionsByProductIdentifier?.[productIdentifier]
        return (
          subscription?.willRenew === false ||
          !!subscription?.unsubscribeDetectedAt
        )
      })
      .sort()
      .join("|")
  })
  const planStatusLabel = (plan: NativePurchasePlan) => {
    if (isScheduledPlan(plan)) return msg("Scheduled")
    if (!isCurrentPlan(plan)) return null
    if (isPlanEnding(plan)) return msg("Ending")
    return hasActiveTestFlightSubscription(account(), billingEnvironment()) &&
      !hasSubscription()
      ? msg("Test")
      : msg("Current")
  }
  const selectedPlan = createMemo(
    () =>
      visiblePlans().find((plan) => plan.id === selectedPlanId()) ??
      (currentPlan()?.billingPeriod === visibleBillingPeriod()
        ? currentPlan()
        : null) ??
      visiblePlans()[0] ??
      plans()[0] ??
      null
  )
  const hasTestFlightOnlySubscription = () =>
    hasActiveTestFlightSubscription(account(), billingEnvironment()) &&
    !hasSubscription()
  const isBusy = () =>
    purchasePlanId() !== null ||
    isRestoring() ||
    isManaging() ||
    isReconciling()
  const hasPlanForPeriod = (period: NativeBillingPeriod) =>
    plans().some((plan) => plan.billingPeriod === period)
  const planActionLabel = (plan: NativePurchasePlan | null) => {
    if (!plan) return t(msg("Select a plan"))
    if (isScheduledPlan(plan)) return t(msg("Scheduled"))
    if (isCurrentPlan(plan)) {
      if (isPlanEnding(plan)) return t(msg("Resume subscription"))
      if (
        hasActiveTestFlightSubscription(account(), billingEnvironment()) &&
        !hasSubscription()
      ) {
        return t(msg("TestFlight active"))
      }
      return t(msg("Current plan"))
    }
    if (
      !hasSubscription() &&
      !hasTestFlightOnlySubscription() &&
      !hasRevenueCatOnlySubscription()
    ) {
      return t(msg("Subscribe with Apple"))
    }

    const current = currentPlan()
    if (!current) return t(msg("Switch plan"))
    if (isSameTierBillingPeriodChange(plan)) return t(msg("Schedule change"))
    if (plan.tierNumber > current.tierNumber) return t(msg("Upgrade plan"))
    if (plan.tierNumber < current.tierNumber) {
      return t(msg("Schedule downgrade"))
    }
    return t(msg("Switch plan"))
  }
  const primaryActionDisabled = () => {
    const plan = selectedPlan()
    return (
      isBusy() ||
      plans().length === 0 ||
      !plan ||
      isScheduledPlan(plan) ||
      (isCurrentPlan(plan) && !isPlanEnding(plan))
    )
  }

  const selectBillingPeriod = (period: NativeBillingPeriod) => {
    if (!hasPlanForPeriod(period) || isBusy()) return

    const currentSelection = selectedPlan()
    setSelectedBillingPeriod(period)
    const nextPlan =
      plans().find(
        (plan) =>
          plan.billingPeriod === period &&
          currentSelection &&
          plan.tierNumber === currentSelection.tierNumber
      ) ?? plans().find((plan) => plan.billingPeriod === period)
    setSelectedPlanId(nextPlan?.id ?? null)
  }

  createEffect(() => {
    const plan = scheduledPlan()
    if (!plan) return
    if (
      !hasAppleManagedSubscription() ||
      activeProductIds().has(plan.productId)
    ) {
      setScheduledPlanId(null)
    }
  })

  const reconcileAccount = async (
    options: ReconcileAccountOptions = {}
  ): Promise<"production" | "testflight" | null> => {
    const appUserID = authUser()?.uid
    let lastError: unknown
    let sawSuccessfulRefresh = false
    let latestRefresh: RevenueCatRefreshResponse | null = null
    setIsReconciling(true)
    try {
      for (let attempt = 0; attempt < RECONCILE_ATTEMPTS; attempt += 1) {
        if (options.syncRevenueCatBeforeRefresh) {
          try {
            await syncRevenueCatCustomerInfo(
              appUserID,
              options.syncRevenueCatReason ?? "purchase confirmation"
            )
          } catch (error) {
            if (isRevenueCatOwnershipConflict(error)) throw error
            lastError = error
          }
        }

        try {
          latestRefresh = await refreshRevenueCatSubscription()
          const patch = accountPatchFromRevenueCatRefresh(latestRefresh)
          if (patch) {
            setRefreshAccountPatch((current) => ({
              ...(current ?? {}),
              ...patch,
            }))
          }
          sawSuccessfulRefresh = true
        } catch (error) {
          if (isRevenueCatOwnershipConflict(error)) throw error
          lastError = error
        }

        const result = await userQuery.refetch()
        const patchedAccount = applyAccountPatch(
          result.data,
          accountPatchFromRevenueCatRefresh(latestRefresh)
        )
        const match = accountMatchesReconciliation(
          patchedAccount,
          options,
          latestRefresh,
          billingEnvironment()
        )
        if (match && (!options.requireRefreshSuccess || sawSuccessfulRefresh)) {
          clearRevenueCatOwnershipConflict(appUserID)
          return match
        }

        if (attempt < RECONCILE_ATTEMPTS - 1) {
          await wait(RECONCILE_DELAY_MS)
        }
      }
    } finally {
      setIsReconciling(false)
    }

    if (lastError instanceof Error) {
      throw lastError
    }
    return null
  }

  const reconcileAccountAfterManagement = async (
    expectCancellation: boolean
  ): Promise<ReturnType<typeof useUser>["data"] | undefined> => {
    let lastError: unknown
    let latestAccount: ReturnType<typeof useUser>["data"] | undefined
    setIsReconciling(true)
    try {
      for (let attempt = 0; attempt < RECONCILE_ATTEMPTS; attempt += 1) {
        try {
          const refresh = await refreshRevenueCatSubscription()
          const patch = accountPatchFromRevenueCatRefresh(refresh)
          if (patch) {
            setRefreshAccountPatch((current) => ({
              ...(current ?? {}),
              ...patch,
            }))
          }
        } catch (error) {
          if (isRevenueCatOwnershipConflict(error)) throw error
          lastError = error
        }

        const result = await userQuery.refetch()
        latestAccount = result.data
        if (
          !expectCancellation ||
          hasSyncedCancellation(latestAccount, billingEnvironment())
        ) {
          return latestAccount
        }

        if (attempt < RECONCILE_ATTEMPTS - 1) {
          await wait(RECONCILE_DELAY_MS)
        }
      }
    } finally {
      setIsReconciling(false)
    }

    if (lastError instanceof Error) {
      throw lastError
    }
    return latestAccount
  }

  createEffect(() => {
    const cancellationSignature = revenueCatCancellationSignature()
    if (
      !cancellationSignature ||
      !hasSubscription() ||
      hasSyncedCancellation(account(), billingEnvironment()) ||
      isBusy() ||
      lastAutoSyncedCancellation() === cancellationSignature
    ) {
      return
    }

    setLastAutoSyncedCancellation(cancellationSignature)
    void reconcileAccountAfterManagement(true).catch((error) => {
      console.warn(
        "[RevenueCat] Unable to sync cancelled renewal with backend",
        error
      )
    })
  })

  const handlePurchase = async () => {
    const plan = selectedPlan()
    const appUserID = authUser()?.uid
    if (
      !plan ||
      !appUserID ||
      (hasAppleManagedSubscription() &&
        isCurrentPlan(plan) &&
        !isPlanEnding(plan))
    ) {
      return
    }

    const startingAccount = account()
    const wasSubscribed = hasAppleManagedSubscription()
    const requiresOwnershipPreflight =
      !hasSubscription() &&
      !hasActiveTestFlightSubscription(account(), billingEnvironment())
    const potentialScheduledPlanChange = isPotentialScheduledPlanChange(plan)
    setPurchasePlanId(plan.id)
    try {
      if (requiresOwnershipPreflight) {
        await preflightRevenueCatSubscriptionPurchase(appUserID)
        const preflightRefresh = await refreshRevenueCatSubscription()
        const preflightPatch =
          accountPatchFromRevenueCatRefresh(preflightRefresh)
        if (preflightPatch) {
          setRefreshAccountPatch((current) => ({
            ...(current ?? {}),
            ...preflightPatch,
          }))
        }

        const preflightAccount = applyAccountPatch(
          startingAccount,
          preflightPatch
        )
        if (
          isSubscribed(preflightAccount) ||
          hasActiveTestFlightSubscription(
            preflightAccount,
            billingEnvironment()
          )
        ) {
          clearRevenueCatOwnershipConflict(appUserID)
          await Promise.all([customerInfoQuery.refetch(), userQuery.refetch()])
          toast.success(t(msg("Existing Apple subscription restored")))
          return
        }
      }

      const purchase = await purchaseRevenueCatPlan(appUserID, plan.id)
      const scheduledPlanChange = potentialScheduledPlanChange
      if (scheduledPlanChange) setScheduledPlanId(plan.id)
      await customerInfoQuery.refetch()
      let confirmed: "production" | "testflight" | null = null
      try {
        confirmed = await reconcileAccount({
          expectedPlanTier: scheduledPlanChange ? undefined : plan.tierNumber,
          minimumBalance: scheduledPlanChange
            ? undefined
            : (startingAccount?.balance ?? 0) + 1,
          minimumTestBalance: scheduledPlanChange
            ? undefined
            : (startingAccount?.testBalance ?? 0) + 1,
          requireRefreshSuccess: wasSubscribed,
          syncRevenueCatBeforeRefresh: true,
          syncRevenueCatReason: "purchase confirmation",
        })
      } catch (error) {
        if (!scheduledPlanChange) throw error
        console.warn(
          "[RevenueCat] Deferred subscription change not synced yet",
          error
        )
      }
      if (confirmed === "production") {
        toast.success(
          scheduledPlanChange
            ? t(msg("Subscription change submitted"))
            : wasSubscribed
              ? t(msg("Subscription updated"))
              : t(msg("Subscription activated"))
        )
        return
      }
      if (confirmed === "testflight") {
        toast.success(t(msg("TestFlight purchase verified")))
        return
      }
      if (scheduledPlanChange) {
        toast.success(t(msg("Subscription change submitted")))
        return
      }

      if (!purchase.purchaseActive || !purchase.entitlementActive) {
        throw new Error(
          `Apple completed the purchase, but Ditto could not confirm an active RevenueCat subscription for the ${getRevenueCatEntitlementId()} entitlement yet. Tap Restore purchases or try again in a moment.`
        )
      }

      toast.info(
        t(msg("Purchase received. We are still confirming your account."))
      )
    } catch (error) {
      if (isRevenueCatPurchaseCancelled(error)) return
      showRevenueCatBillingError(
        error,
        t(msg("Unable to complete subscription")),
        appUserID
      )
    } finally {
      setPurchasePlanId(null)
    }
  }

  const handleRestore = async () => {
    const appUserID = authUser()?.uid
    if (!appUserID) return

    setIsRestoring(true)
    try {
      await restoreRevenueCatPurchases(appUserID)
      await customerInfoQuery.refetch()
      const confirmed = await reconcileAccount({
        requireRefreshSuccess: hasSubscription(),
      })
      if (confirmed === "production") {
        toast.success(t(msg("Purchases restored")))
      } else if (confirmed === "testflight") {
        toast.success(t(msg("TestFlight purchase verified")))
      } else {
        toast.info(t(msg("No active subscription was found for this account.")))
      }
    } catch (error) {
      showRevenueCatBillingError(
        error,
        t(msg("Unable to restore purchases")),
        appUserID
      )
    } finally {
      setIsRestoring(false)
    }
  }

  const handleManageSubscription = async () => {
    const appUserID = authUser()?.uid
    if (!appUserID) return

    setIsManaging(true)
    try {
      await showNativeSubscriptionManagement()
      setIsConfirmingCancellation(false)
      const syncedCustomerInfo = await syncRevenueCatCustomerInfo(
        appUserID,
        "subscription management"
      )
      const expectCancellation =
        hasRevenueCatCancelledRenewal(syncedCustomerInfo)
      await customerInfoQuery.refetch()
      const latestAccount =
        await reconcileAccountAfterManagement(expectCancellation)
      if (expectCancellation) {
        if (hasSyncedCancellation(latestAccount, billingEnvironment())) {
          toast.success(t(msg("Subscription cancellation synced")))
        } else {
          toast.info(
            t(
              msg(
                "Apple confirmed cancellation. Ditto is still syncing your subscription status."
              )
            )
          )
        }
      }
    } catch (error) {
      showRevenueCatBillingError(
        error,
        t(msg("Unable to show subscription management")),
        appUserID
      )
    } finally {
      setIsManaging(false)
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
      <Card class="rounded-lg border bg-card/80 shadow-sm">
        <CardHeader class="pb-3">
          <CardTitle class="flex items-center gap-2 text-base">
            <CreditCard class="h-4 w-4 text-muted-foreground" />
            <T>Ditto billing</T>
          </CardTitle>
          <CardDescription>
            <Show
              when={hasActiveWebBilling()}
              fallback={
                <T>
                  Subscribe with your Apple account, change plans, or manage
                  cancellation through Apple.
                </T>
              }
            >
              <T>Your current balance is shown below.</T>
            </Show>
          </CardDescription>
        </CardHeader>
        <CardContent class="space-y-5">
          <div
            class={cn(
              "grid gap-3",
              hasActiveWebBilling()
                ? "sm:grid-cols-1"
                : "sm:grid-cols-2 lg:grid-cols-3"
            )}
          >
            <Show when={!hasActiveWebBilling()}>
              <div class="rounded-md border bg-background/60 p-3">
                <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <T>Status</T>
                </div>
                <div class="mt-1 text-sm font-medium">
                  {formatSubscriptionStatus(account()?.subscriptionStatus)}
                </div>
              </div>
            </Show>
            <div class="rounded-md border bg-background/60 p-3">
              <div class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {balanceLabel()}
              </div>
              <div class="mt-1 text-sm font-medium">
                {formatVisibleBalance(account()?.balance)}
              </div>
            </div>
            <Show
              when={
                !hasActiveWebBilling() &&
                canShowTestFlightBillingFields(account(), billingEnvironment())
              }
            >
              <div class="rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
                <div class="text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300">
                  <T>Status - TestFlight</T>
                </div>
                <div class="mt-1 text-sm font-medium">
                  {testFlightStatusLabel()}
                </div>
              </div>
            </Show>
            <Show
              when={
                !hasActiveWebBilling() &&
                hasVisibleTestBalance(account(), billingEnvironment())
              }
            >
              <div class="rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
                <div class="text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300">
                  {testBalanceLabel()}
                </div>
                <div class="mt-1 text-sm font-medium">
                  {formatVisibleBalance(account()?.testBalance)}
                </div>
              </div>
            </Show>
          </div>

          <Show when={!hasActiveWebBilling() || canShowExternalWebBilling()}>
            <section
              class="space-y-3"
              aria-labelledby="native-subscription-heading"
            >
              <h3
                id="native-subscription-heading"
                class="text-sm font-semibold"
              >
                <T>Subscription</T>
              </h3>
              <Show
                when={hasActiveWebBilling()}
                fallback={
                  <>
                    <Show when={hasSubscription()}>
                      <div class="flex items-start gap-2 rounded-md border border-primary/30 bg-primary/10 p-3 text-sm">
                        <Check class="mt-0.5 h-4 w-4 text-primary" />
                        <div>
                          <div class="font-medium">
                            {currentSubscriptionIsEnding() ? (
                              <T>Subscription ending</T>
                            ) : (
                              <T>Subscription active</T>
                            )}
                          </div>
                          <div class="mt-0.5 text-muted-foreground">
                            <Show
                              when={currentPlan()}
                              fallback={
                                <T>
                                  Plan tier:{" "}
                                  <Var>{account()?.planTier ?? 0}</Var>
                                </T>
                              }
                            >
                              {(plan) => (
                                <>
                                  {planTierDisplayName(
                                    plan().tierNumber,
                                    plan().title
                                  )}{" "}
                                  - {plan().periodText}
                                </>
                              )}
                            </Show>
                          </div>
                        </div>
                      </div>
                    </Show>
                    <Show
                      when={
                        (hasActiveTestFlightSubscription(
                          account(),
                          billingEnvironment()
                        ) ||
                          hasRevenueCatOnlySubscription()) &&
                        !hasSubscription()
                      }
                    >
                      <div class="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
                        <Sparkles class="mt-0.5 h-4 w-4 text-amber-700 dark:text-amber-300" />
                        <div>
                          <div class="font-medium">
                            {currentSubscriptionIsEnding() ? (
                              <T>Subscription ending</T>
                            ) : isTestEnvironment() ? (
                              <T>TestFlight purchase active</T>
                            ) : (
                              <T>Subscription active</T>
                            )}
                          </div>
                          <div class="mt-0.5 text-muted-foreground">
                            <Show
                              when={currentPlan()}
                              fallback={
                                <T>
                                  Plan tier:{" "}
                                  <Var>{account()?.testPlanTier ?? 0}</Var>
                                </T>
                              }
                            >
                              {(plan) => (
                                <>
                                  {planTierDisplayName(
                                    plan().tierNumber,
                                    plan().title
                                  )}{" "}
                                  - {plan().periodText}
                                </>
                              )}
                            </Show>
                          </div>
                        </div>
                      </div>
                    </Show>
                    <Show when={scheduledPlan()}>
                      {(plan) => (
                        <div class="flex items-start gap-2 rounded-md border border-primary/30 bg-primary/10 p-3 text-sm">
                          <Check class="mt-0.5 h-4 w-4 text-primary" />
                          <div>
                            <div class="font-medium">
                              <T>Subscription scheduled</T>
                            </div>
                            <div class="mt-0.5 text-muted-foreground">
                              <T>
                                You'll switch to{" "}
                                <Var>
                                  {planTierDisplayName(
                                    plan().tierNumber,
                                    plan().title
                                  )}
                                </Var>{" "}
                                - <Var>{plan().periodText}</Var> when your
                                current Apple subscription period ends.
                              </T>
                            </div>
                          </div>
                        </div>
                      )}
                    </Show>

                    <Show
                      when={!plansQuery.isLoading && !plansQuery.isPending}
                      fallback={
                        <div class="-mx-1 flex gap-3 overflow-hidden px-1 pb-1">
                          <Skeleton class="h-44 w-[min(76vw,18rem)] shrink-0 rounded-lg sm:w-72" />
                          <Skeleton class="h-44 w-[min(76vw,18rem)] shrink-0 rounded-lg sm:w-72" />
                          <Skeleton class="h-44 w-[min(76vw,18rem)] shrink-0 rounded-lg sm:w-72" />
                        </div>
                      }
                    >
                      <Show
                        when={!plansQuery.isError}
                        fallback={
                          <div class="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm">
                            <AlertCircle class="mt-0.5 h-4 w-4 text-destructive" />
                            <div>
                              <div class="font-medium">
                                <T>Subscriptions unavailable</T>
                              </div>
                              <div class="mt-0.5 text-muted-foreground">
                                <T>
                                  RevenueCat could not load the current
                                  offering.
                                </T>
                              </div>
                            </div>
                          </div>
                        }
                      >
                        <Show
                          when={plans().length > 0}
                          fallback={
                            <div class="rounded-md border bg-background/60 p-4 text-sm text-muted-foreground">
                              <T>
                                Subscription plans are not available right now.
                              </T>
                            </div>
                          }
                        >
                          <div class="space-y-3">
                            <div class="inline-grid grid-cols-2 rounded-lg border bg-muted/40 p-1">
                              <For each={BILLING_PERIOD_TABS}>
                                {(tab) => {
                                  const isActive = () =>
                                    visibleBillingPeriod() === tab.value
                                  const isAvailable = () =>
                                    hasPlanForPeriod(tab.value)
                                  return (
                                    <button
                                      type="button"
                                      class={cn(
                                        "min-w-24 rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40",
                                        isActive()
                                          ? "bg-background text-foreground shadow-sm"
                                          : "text-muted-foreground hover:text-foreground"
                                      )}
                                      disabled={!isAvailable() || isBusy()}
                                      aria-pressed={isActive()}
                                      onClick={() =>
                                        selectBillingPeriod(tab.value)
                                      }
                                    >
                                      {t(tab.label)}
                                    </button>
                                  )
                                }}
                              </For>
                            </div>

                            <div class="-mx-4 overflow-x-auto px-4 pb-2">
                              <div class="flex gap-3">
                                <For each={visiblePlans()}>
                                  {(plan) => {
                                    const isSelected = () =>
                                      selectedPlan()?.id === plan.id
                                    const isPurchasing = () =>
                                      purchasePlanId() === plan.id
                                    const isCurrent = () => isCurrentPlan(plan)
                                    const statusLabel = () =>
                                      planStatusLabel(plan)
                                    const tokenGrantLabel = () =>
                                      formatSubscriptionTokenGrant(
                                        plan.tierNumber,
                                        plan.billingPeriod
                                      )
                                    return (
                                      <button
                                        type="button"
                                        class={cn(
                                          "flex min-h-48 w-[min(78vw,18rem)] shrink-0 flex-col rounded-lg border bg-background/60 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-72",
                                          isSelected()
                                            ? "border-primary bg-primary/10 text-foreground"
                                            : "hover:bg-muted/45"
                                        )}
                                        onClick={() =>
                                          setSelectedPlanId(plan.id)
                                        }
                                        disabled={isBusy()}
                                        aria-pressed={isSelected()}
                                      >
                                        <div class="flex items-start justify-between gap-3">
                                          <div>
                                            <div class="text-xs font-medium uppercase text-muted-foreground">
                                              <T>
                                                Tier{" "}
                                                <Var>{plan.tierNumber}</Var>
                                              </T>
                                            </div>
                                            <div class="mt-1 text-sm font-semibold">
                                              {planTierDisplayName(
                                                plan.tierNumber,
                                                plan.title
                                              )}
                                            </div>
                                            <div class="mt-2 text-2xl font-semibold tracking-tight">
                                              {formatPlanPriceText(
                                                plan.priceText,
                                                plan.currencyCode
                                              )}
                                            </div>
                                            <div class="mt-1 text-xs font-medium uppercase text-muted-foreground">
                                              {plan.periodText}
                                            </div>
                                            <Show when={plan.pricePerMonthText}>
                                              {(pricePerMonthText) => (
                                                <div class="mt-1 text-xs text-muted-foreground">
                                                  <T>
                                                    <Var>
                                                      {formatPlanPriceText(
                                                        pricePerMonthText(),
                                                        plan.currencyCode
                                                      )}
                                                    </Var>{" "}
                                                    / month
                                                  </T>
                                                </div>
                                              )}
                                            </Show>
                                            <Show when={tokenGrantLabel()}>
                                              {(tokenGrant) => (
                                                <div class="mt-3">
                                                  <div class="text-xs font-medium uppercase text-muted-foreground">
                                                    {t(
                                                      tokenGrantHeading(
                                                        plan.billingPeriod
                                                      )
                                                    )}
                                                  </div>
                                                  <div class="mt-0.5 text-sm font-semibold text-foreground">
                                                    {tokenGrant()}
                                                  </div>
                                                </div>
                                              )}
                                            </Show>
                                          </div>
                                          <div class="flex flex-col items-end gap-1">
                                            <Show when={statusLabel()}>
                                              {(label) => (
                                                <span
                                                  class={cn(
                                                    "rounded-full px-2 py-0.5 text-[11px] font-medium",
                                                    label() === "Ending" ||
                                                      label() === "Test"
                                                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                                                      : "bg-primary text-primary-foreground"
                                                  )}
                                                >
                                                  {t(label())}
                                                </span>
                                              )}
                                            </Show>
                                            <Show when={plan.introOfferText}>
                                              <span class="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                                                <Sparkles class="h-3 w-3" />
                                                {plan.introOfferText}
                                              </span>
                                            </Show>
                                          </div>
                                        </div>
                                        <p class="mt-3 line-clamp-2 text-sm text-muted-foreground">
                                          {planTierPresentationText(
                                            plan.tierNumber,
                                            plan.description
                                          )}
                                        </p>
                                        <Show
                                          when={
                                            isSelected() ||
                                            isPurchasing() ||
                                            isCurrent() ||
                                            isScheduledPlan(plan)
                                          }
                                        >
                                          <span class="mt-auto flex items-center gap-1 pt-4 text-xs font-medium text-primary">
                                            <Show
                                              when={isPurchasing()}
                                              fallback={
                                                <Check class="h-3.5 w-3.5" />
                                              }
                                            >
                                              <Loader2 class="h-3.5 w-3.5 animate-spin" />
                                            </Show>
                                            {isPurchasing()
                                              ? hasAppleManagedSubscription()
                                                ? t(msg("Updating"))
                                                : t(msg("Purchasing"))
                                              : isCurrent()
                                                ? isPlanEnding(plan)
                                                  ? t(
                                                      msg("Subscription ending")
                                                    )
                                                  : hasActiveTestFlightSubscription(
                                                        account(),
                                                        billingEnvironment()
                                                      ) && !hasSubscription()
                                                    ? t(
                                                        msg("TestFlight active")
                                                      )
                                                    : t(msg("Current plan"))
                                                : isScheduledPlan(plan)
                                                  ? t(msg("Scheduled"))
                                                  : t(msg("Selected"))}
                                          </span>
                                        </Show>
                                      </button>
                                    )
                                  }}
                                </For>
                              </div>
                            </div>
                          </div>
                        </Show>
                      </Show>
                    </Show>

                    <div class="flex flex-col gap-2 sm:flex-row">
                      <Button
                        class="w-full"
                        disabled={primaryActionDisabled()}
                        onClick={handlePurchase}
                      >
                        <Show
                          when={purchasePlanId() || isReconciling()}
                          fallback={
                            <>
                              <CreditCard class="h-4 w-4" />
                              {planActionLabel(selectedPlan())}
                            </>
                          }
                        >
                          <Loader2 class="h-4 w-4 animate-spin" />
                          {isReconciling() ? (
                            <T>Finishing setup</T>
                          ) : (
                            <T>Opening Apple</T>
                          )}
                        </Show>
                      </Button>
                      <Show
                        when={
                          hasAppleManagedSubscription() &&
                          !currentSubscriptionIsEnding()
                        }
                      >
                        <Show
                          when={isConfirmingCancellation()}
                          fallback={
                            <Button
                              class="w-full sm:w-auto"
                              variant="outline"
                              disabled={isBusy()}
                              onClick={() => setIsConfirmingCancellation(true)}
                            >
                              <AlertCircle class="h-4 w-4" />
                              <T>Cancel subscription</T>
                            </Button>
                          }
                        >
                          <div class="w-full rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm sm:flex-1">
                            <div class="font-medium">
                              <T>Cancel subscription?</T>
                            </div>
                            <div class="mt-1 text-muted-foreground">
                              <T>
                                Apple will open a subscription sheet next. Your
                                plan remains active until Apple confirms
                                cancellation.
                              </T>
                            </div>
                            <div class="mt-3 flex flex-col gap-2 sm:flex-row">
                              <Button
                                class="w-full sm:w-auto"
                                variant="outline"
                                disabled={isManaging()}
                                onClick={() =>
                                  setIsConfirmingCancellation(false)
                                }
                              >
                                <T>Keep subscription</T>
                              </Button>
                              <Button
                                class="w-full sm:w-auto"
                                disabled={isBusy()}
                                onClick={handleManageSubscription}
                              >
                                <Show
                                  when={isManaging()}
                                  fallback={<T>Continue to Apple</T>}
                                >
                                  <Loader2 class="h-4 w-4 animate-spin" />
                                  <T>Opening</T>
                                </Show>
                              </Button>
                            </div>
                          </div>
                        </Show>
                      </Show>
                      <Button
                        class={cn("w-full", !hasSubscription() && "sm:w-auto")}
                        variant="outline"
                        disabled={isBusy()}
                        onClick={handleRestore}
                      >
                        <Show
                          when={isRestoring()}
                          fallback={
                            <>
                              <RotateCcw class="h-4 w-4" />
                              <T>Restore</T>
                            </>
                          }
                        >
                          <Loader2 class="h-4 w-4 animate-spin" />
                          <T>Restoring</T>
                        </Show>
                      </Button>
                    </div>

                    <Show when={shouldShowExternalSubscribeOption()}>
                      <Button
                        as="a"
                        href={DITTO_WEB_USAGE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="w-full"
                        variant="outline"
                      >
                        <ExternalLink class="h-4 w-4" />
                        <T>Subscribe on web</T>
                      </Button>
                    </Show>

                    <ApplePurchaseLegalCopy includePlanManagement />
                  </>
                }
              >
                <div class="flex flex-col gap-3 rounded-md border bg-background/60 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div class="font-medium text-foreground">
                      <T>Billing managed on the web</T>
                    </div>
                    <div class="mt-1 text-muted-foreground">
                      <T>Manage your existing subscription on the web.</T>
                    </div>
                  </div>
                  <Button
                    as="a"
                    href={DITTO_WEB_USAGE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="w-full sm:w-auto"
                    variant="outline"
                  >
                    <ExternalLink class="h-4 w-4" />
                    <T>Open web billing</T>
                  </Button>
                </div>
              </Show>
            </section>
          </Show>

          <section class="space-y-3" aria-labelledby="native-top-up-heading">
            <h3 id="native-top-up-heading" class="text-sm font-semibold">
              <T>Top up credits</T>
            </h3>
            <NativeCreditTopUpSection
              onPurchaseConfirmed={handleCreditTopUpConfirmed}
              showWebPurchaseLink={canShowExternalWebBilling()}
              footer={<ApplePurchaseLegalCopy />}
            />
          </section>
        </CardContent>
      </Card>
    </div>
  )
}

export default NativeRevenueCatBillingCard
