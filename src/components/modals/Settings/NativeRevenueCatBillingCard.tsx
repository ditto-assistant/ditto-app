import { includedUsage } from "./includedUsage"
import { queryData } from "@/lib/queryData"
import { useQuery } from "@tanstack/solid-query"
import {
  AlertCircle,
  Check,
  CreditCard,
  ExternalLink,
  Loader2,
  RotateCcw,
  Sparkles,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
} from "solid-js"
import { toast } from "@/lib/toast"
import {
  type BillingPlan,
  type BillingResources,
  getBillingPlans,
} from "@/api/billingResources"
import {
  refreshRevenueCatSubscription,
  type RevenueCatRefreshResponse,
} from "@/api/subscriptions"
import { Button } from "@/components/ui/button"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Skeleton } from "@/components/ui/skeleton"
import { useAppStorefront } from "@/hooks/useAppStorefront"
import { useAuth } from "@/hooks/useAuth"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { useUser } from "@/hooks/useUser"
import { msg, T, type TranslateFn, useT, Var } from "@/i18n"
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
import { isNativeAndroidPlatform } from "@/lib/platform"
import { isPayAsYouGoPlan, v5PlanDisplayName } from "@/lib/planTierNames"
import {
  getRevenueCatEntitlementId,
  getRevenueCatOwnershipConflictMessage,
  getRevenueCatStoreName,
  hasRevenueCatCancelledRenewal,
  isRevenueCatOwnershipConflict,
  isRevenueCatPurchaseCancelled,
  loadRevenueCatCustomerInfo,
  loadRevenueCatPlans,
  type NativeBillingPeriod,
  type NativePurchasePlan,
  type NativeV5PlanKey,
  preflightRevenueCatSubscriptionPurchase,
  purchaseRevenueCatPlan,
  resolveActiveNativeV5Plan,
  resolveNativeV5PlanKeyForProduct,
  restoreRevenueCatPurchases,
  revenueCatProductIdsMatch,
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
    return getRevenueCatOwnershipConflictMessage()
  }
  return error instanceof Error ? error.message : fallback
}

function isActiveSubscriptionStatus(
  status: string | null | undefined
): boolean {
  return status === "active" || status === "trialing"
}

function isSubscribed(user: ReturnType<typeof useUser>["data"] | undefined) {
  return (
    (user?.planTier ?? 0) > 0 ||
    isActiveSubscriptionStatus(user?.subscriptionStatus)
  )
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
  if (refresh.testActive === false) {
    patch.testPlanTier = 0
    patch.testSubscriptionStatus = "none"
  } else {
    if (hasOwnField(refresh, "testPlanTier")) {
      patch.testPlanTier = refresh.testPlanTier
    }
    if (hasOwnField(refresh, "testSubscriptionStatus")) {
      patch.testSubscriptionStatus = refresh.testSubscriptionStatus
    } else if (refresh.testActive === true) {
      patch.testSubscriptionStatus = "active"
    }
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

function normalizeNativeV5PlanKey(
  value: string | null | undefined
): NativeV5PlanKey | undefined {
  const normalized = value?.trim().toLowerCase()
  if (normalized === "solo" || normalized === "pro") return normalized
  return undefined
}

function isV5NativePlan(plan: NativePurchasePlan): boolean {
  return (
    plan.catalog === "v5" && (plan.planKey === "solo" || plan.planKey === "pro")
  )
}

function nativePlanDisplayName(plan: NativePurchasePlan): string {
  if (isV5NativePlan(plan) && plan.planKey) {
    return v5PlanDisplayName(plan.planKey)
  }
  return plan.title
}

function nativePlanRank(plan: NativePurchasePlan): number {
  if (isV5NativePlan(plan)) {
    return plan.planKey === "pro" ? 2 : 1
  }
  return plan.tierNumber
}

function formatNativePlanTokenGrant(
  plan: NativePurchasePlan,
  catalogPlans: BillingPlan[] | undefined,
  t: TranslateFn
): string | null {
  if (isV5NativePlan(plan)) {
    const offer = catalogPlans?.find((p) => p.planKey === plan.planKey)
    return offer && catalogPlans ? includedUsage(offer, catalogPlans, t) : null
  }
  if (plan.tierNumber <= 0) return null
  return formatSubscriptionTokenGrant(plan.tierNumber, plan.billingPeriod, t)
}

function refreshShowsActiveTestFlight(
  refresh: RevenueCatRefreshResponse | null
) {
  if (refresh?.testActive === true) return true
  if (refresh?.testActive === false) return false
  return (
    refresh?.testSubscriptionStatus === "active" ||
    refresh?.testSubscriptionStatus === "trialing" ||
    (refresh?.testPlanTier ?? 0) > 0
  )
}

function v5StateFromRefresh(
  refresh: RevenueCatRefreshResponse | null,
  isTestEnvironment: boolean
): {
  planKey?: NativeV5PlanKey
  testPlanKey?: NativeV5PlanKey
  testProductId?: string
} {
  const testActive =
    refresh?.testActive === true ||
    (isTestEnvironment && refreshShowsActiveTestFlight(refresh))
  return {
    planKey: refresh?.active
      ? normalizeNativeV5PlanKey(refresh.planKey)
      : undefined,
    testPlanKey: testActive
      ? normalizeNativeV5PlanKey(refresh?.testPlanKey)
      : undefined,
    testProductId: testActive ? refresh?.testProductId : undefined,
  }
}

type ReconcileAccountOptions = {
  expectedPlanKey?: NativeV5PlanKey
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
  if (billingPeriod === "monthly") return msg("Credits/month")
  if (billingPeriod === "yearly") return msg("Credits/year")
  return msg("Credits")
}

const NativePurchaseLegalCopy: Component<{
  includePlanManagement?: boolean
}> = (props) => (
  <Show
    when={isNativeAndroidPlatform()}
    fallback={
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
          class="font-medium text-primary underline-offset-4 underline hover:decoration-2"
        >
          <T>EULA</T>
        </a>{" "}
        <T>for iOS apps as well as Ditto's</T>{" "}
        <a
          href={TERMS_URL}
          target="_blank"
          rel="noopener noreferrer"
          class="font-medium text-primary underline-offset-4 underline hover:decoration-2"
        >
          <T>Terms</T>
        </a>{" "}
        <T>and</T>{" "}
        <a
          href={PRIVACY_URL}
          target="_blank"
          rel="noopener noreferrer"
          class="font-medium text-primary underline-offset-4 underline hover:decoration-2"
        >
          <T>Privacy Policy</T>
        </a>
        .
      </p>
    }
  >
    <p class="text-xs leading-5 text-muted-foreground">
      {props.includePlanManagement ? (
        <T>Google Play handles payment, plan changes, and cancellation.</T>
      ) : (
        <T>Google Play handles payment.</T>
      )}{" "}
      <T>By purchasing, you agree to Ditto's</T>{" "}
      <a
        href={TERMS_URL}
        target="_blank"
        rel="noopener noreferrer"
        class="font-medium text-primary underline-offset-4 underline hover:decoration-2"
      >
        <T>Terms</T>
      </a>{" "}
      <T>and</T>{" "}
      <a
        href={PRIVACY_URL}
        target="_blank"
        rel="noopener noreferrer"
        class="font-medium text-primary underline-offset-4 underline hover:decoration-2"
      >
        <T>Privacy Policy</T>
      </a>
      .
    </p>
  </Show>
)

function accountMatchesReconciliation(
  user: ReturnType<typeof useUser>["data"] | undefined,
  options: ReconcileAccountOptions,
  refresh: RevenueCatRefreshResponse | null,
  environment: BillingStoreEnvironment | null | undefined,
  resourceSnapshot: BillingResources | undefined
): "production" | "testflight" | null {
  if (options.expectedPlanKey) {
    const refreshPlanKey = normalizeNativeV5PlanKey(refresh?.planKey)
    const snapshotPlanKey =
      resourceSnapshot?.status === "active"
        ? normalizeNativeV5PlanKey(resourceSnapshot.planKey)
        : undefined
    if (
      (refresh?.active === true &&
        refreshPlanKey === options.expectedPlanKey) ||
      snapshotPlanKey === options.expectedPlanKey
    ) {
      return "production"
    }
    const refreshTestPlanKey = normalizeNativeV5PlanKey(refresh?.testPlanKey)
    if (
      isTestBillingEnvironment(environment) &&
      refreshShowsActiveTestFlight(refresh) &&
      refreshTestPlanKey === options.expectedPlanKey
    ) {
      return "testflight"
    }
    return null
  }

  if (
    refresh?.active === true &&
    normalizeNativeV5PlanKey(refresh.planKey) !== undefined
  ) {
    return "production"
  }
  if (
    isTestBillingEnvironment(environment) &&
    refreshShowsActiveTestFlight(refresh) &&
    normalizeNativeV5PlanKey(refresh?.testPlanKey) !== undefined
  ) {
    return "testflight"
  }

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
  const personalBilling = useResourceBilling()
  const resourcePlansQuery = useQuery(() => ({
    queryKey: ["resourceBillingPlans", authUser()?.uid],
    queryFn: getBillingPlans,
    enabled: !!authUser()?.uid,
    retry: false,
    staleTime: 60_000,
  }))
  const appStorefront = useAppStorefront()
  const [refreshAccountPatch, setRefreshAccountPatch] =
    createSignal<AccountPatch | null>(null)
  const [refreshV5State, setRefreshV5State] = createSignal<{
    planKey?: NativeV5PlanKey
    testPlanKey?: NativeV5PlanKey
    testProductId?: string
  }>({})
  const [billingEnvironment, setBillingEnvironment] = createSignal(
    getInitialBillingStoreEnvironment()
  )
  const account = () =>
    userQuery.isPending || userQuery.isError
      ? undefined
      : applyAccountPatch(queryData(userQuery), refreshAccountPatch())
  const isUserReady = (): boolean =>
    !userQuery.isPending && !userQuery.isError && !!account()
  const resourceSnapshot = () => personalBilling.snapshot()
  const versionedPlan = () => {
    const snapshot = resourceSnapshot()
    return snapshot?.billingModel === "flexible_credits" &&
      snapshot.status !== "legacy"
      ? snapshot
      : undefined
  }
  const hasV5Contract = () => {
    const snapshot = resourceSnapshot()
    return (
      !!snapshot &&
      snapshot.status !== "legacy" &&
      snapshot.status !== "unavailable" &&
      !!snapshot.planVersion &&
      snapshot.planVersion !== "legacy"
    )
  }
  const v5CatalogEnabled = () => queryData(resourcePlansQuery)?.enabled === true
  const resourceCatalogPlans = () => queryData(resourcePlansQuery)?.plans
  const activeV5PlanKey = (): NativeV5PlanKey | undefined => {
    const fromRefresh = refreshV5State().planKey
    if (fromRefresh) return fromRefresh
    const versioned = versionedPlan()
    if (versioned?.status === "active") {
      return normalizeNativeV5PlanKey(versioned.planKey)
    }
    return undefined
  }
  const hasActiveV5NativeSubscription = () =>
    !!activeV5PlanKey() &&
    (account()?.billingProvider === "revenuecat" || !!refreshV5State().planKey)
  const hasSubscription = () =>
    isSubscribed(account()) || hasActiveV5NativeSubscription()
  const hasStripeCustomer = () => !!account()?.stripeCustomerID
  const hasActiveWebBilling = () =>
    (hasStripeCustomer() &&
      account()?.billingProvider === "stripe" &&
      isActiveSubscriptionStatus(account()?.subscriptionStatus)) ||
    (!!activeV5PlanKey() &&
      !!account() &&
      account()?.billingProvider !== "revenuecat" &&
      !refreshV5State().planKey)
  const isLegacyNativeSubscriber = () =>
    (account()?.planTier ?? 0) > 0 ||
    resourceSnapshot()?.status === "legacy" ||
    (hasActiveTestFlightSubscription(account(), billingEnvironment()) &&
      (account()?.testPlanTier ?? 0) > 0)
  // Equivalent of web's DITTO-823 legacyAcquisition gate: never sell legacy
  // Spark/Strong/Hero tiers to an account that already has a v5 contract, while
  // still serving existing legacy subscribers and closed-catalog acquisition.
  const legacyAcquisition = () => {
    const snapshot = resourceSnapshot()
    if (!snapshot) return false
    if (hasV5Contract()) return false
    if (isLegacyNativeSubscriber()) return true
    if (v5CatalogEnabled()) return false
    return (
      snapshot.status === "legacy" ||
      snapshot.status === "unavailable" ||
      !snapshot.planVersion ||
      snapshot.planVersion === "legacy"
    )
  }
  const canSellV5Plans = () => {
    const catalog = queryData(resourcePlansQuery)
    if (!catalog) return hasV5Contract()
    return catalog.enabled || hasV5Contract()
  }
  const isAndroid = isNativeAndroidPlatform()
  const storeName = getRevenueCatStoreName()
  const isTestEnvironment = () =>
    !isAndroid && isTestBillingEnvironment(billingEnvironment())
  const canShowExternalWebBilling = () =>
    !isAndroid && appStorefront.isUSAppStorefront()
  const shouldShowTokenBalances = () => !hasActiveWebBilling()
  const balanceLabel = () =>
    shouldShowTokenBalances() ? t(msg("Credits")) : t(msg("Balance"))
  const testBalanceLabel = () =>
    shouldShowTokenBalances() ? t(msg("Test Credits")) : t(msg("Test Balance"))
  const formatVisibleBalance = (balance?: number) =>
    shouldShowTokenBalances()
      ? formatTokenBalance(balance, t)
      : formatDollarBalance(balance)
  const statusDisplayLabel = () => {
    const versioned = versionedPlan()
    const planKey = normalizeNativeV5PlanKey(versioned?.planKey)
    if (versioned && planKey && versioned.status !== "unavailable") {
      return versioned.status === "active"
        ? t(msg("{{tier}} · Active"), { tier: versioned.planName })
        : t(msg("{{tier}} · Payment needed"), { tier: versioned.planName })
    }
    if (
      versioned &&
      versioned.status !== "unavailable" &&
      isPayAsYouGoPlan(versioned.planKey)
    )
      return t(msg("Pay as you go"))
    return formatSubscriptionStatus(account()?.subscriptionStatus)
  }

  onSettled(() => {
    void loadBillingStoreEnvironment().then(setBillingEnvironment)
  })

  const canUseRevenueCatBilling = () =>
    !!authUser()?.uid && isUserReady() && !hasActiveWebBilling()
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

  const rawPlans = createMemo(() =>
    plansQuery.isPending ? [] : (queryData(plansQuery) ?? [])
  )
  const plans = createMemo(() =>
    rawPlans().filter((plan) =>
      isV5NativePlan(plan) ? canSellV5Plans() : legacyAcquisition()
    )
  )
  const customerInfo = createMemo(() =>
    customerInfoQuery.isPending || customerInfoQuery.isError
      ? null
      : (queryData(customerInfoQuery) ?? null)
  )
  const displayCustomerInfo = createMemo(() =>
    hasRevenueCatOwnershipConflict() ? null : customerInfo()
  )
  const activeV5CustomerPlan = createMemo(() =>
    resolveActiveNativeV5Plan(displayCustomerInfo())
  )
  const activeProductIds = createMemo(() => {
    const info = displayCustomerInfo()
    if (!info) return new Set<string>()
    return new Set(info.activeSubscriptions ?? [])
  })
  const hasActiveProductMatch = (productId: string) => {
    for (const activeId of activeProductIds()) {
      if (revenueCatProductIdsMatch(activeId, productId)) return true
    }
    return false
  }
  const hasAppleManagedSubscription = () =>
    hasSubscription() ||
    (!isAndroid &&
      hasActiveTestFlightSubscription(account(), billingEnvironment())) ||
    (isTestEnvironment() && !!refreshV5State().testPlanKey) ||
    activeProductIds().size > 0
  const shouldShowExternalSubscribeOption = () =>
    canShowExternalWebBilling() && !hasAppleManagedSubscription()
  const activePlan = createMemo<NativePurchasePlan | null>(() => {
    return (
      plans().find((plan) => hasActiveProductMatch(plan.productId)) ??
      rawPlans().find((plan) => hasActiveProductMatch(plan.productId)) ??
      null
    )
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
  const testV5PlanKey = (): NativeV5PlanKey | undefined =>
    refreshV5State().testPlanKey ??
    resolveNativeV5PlanKeyForProduct(refreshV5State().testProductId) ??
    (isTestEnvironment() ? activeV5CustomerPlan()?.planKey : undefined)
  const currentPlan = createMemo<NativePurchasePlan | null>(() => {
    const currentActivePlan = activePlan()
    if (currentActivePlan) return currentActivePlan

    // Like isCurrentPlan: Android resolves its current plan from the active Play
    // product, never from sandbox (license-tester) test-plan state.
    const currentTestV5Key = testV5PlanKey()
    if (
      !isAndroid &&
      (hasActiveTestFlightSubscription(account(), billingEnvironment()) ||
        !!currentTestV5Key) &&
      !hasSubscription()
    ) {
      if (currentTestV5Key) {
        return (
          plans().find(
            (plan) => isV5NativePlan(plan) && plan.planKey === currentTestV5Key
          ) ?? null
        )
      }
      const testPlanTier = account()?.testPlanTier ?? 0
      if (testPlanTier <= 0) return null
      return (
        plans().find(
          (plan) => !isV5NativePlan(plan) && plan.tierNumber === testPlanTier
        ) ?? null
      )
    }

    const activeV5Key = activeV5PlanKey() ?? activeV5CustomerPlan()?.planKey
    if (activeV5Key) {
      return (
        visiblePlans().find(
          (plan) => isV5NativePlan(plan) && plan.planKey === activeV5Key
        ) ??
        plans().find(
          (plan) => isV5NativePlan(plan) && plan.planKey === activeV5Key
        ) ??
        null
      )
    }

    if (displayCustomerInfo() || !hasSubscription()) return null

    const planTier = account()?.planTier ?? 0
    if (planTier <= 0) return null
    return (
      visiblePlans().find(
        (plan) => !isV5NativePlan(plan) && plan.tierNumber === planTier
      ) ??
      plans().find(
        (plan) => !isV5NativePlan(plan) && plan.tierNumber === planTier
      ) ??
      null
    )
  })
  const hasRevenueCatOnlySubscription = () =>
    currentPlan() !== null && !hasSubscription()
  const isPotentialScheduledPlanChange = (plan: NativePurchasePlan | null) => {
    const current = currentPlan()
    const planRank = plan ? nativePlanRank(plan) : 0
    const currentRank = current
      ? nativePlanRank(current)
      : hasAppleManagedSubscription()
        ? (account()?.planTier ?? account()?.testPlanTier ?? 0)
        : 0
    if (!plan || !hasAppleManagedSubscription() || currentRank <= 0) {
      return false
    }
    if (current && isV5NativePlan(plan) !== isV5NativePlan(current)) {
      return false
    }
    return (
      planRank < currentRank ||
      (planRank === currentRank &&
        (!current?.billingPeriod ||
          plan.billingPeriod !== current.billingPeriod))
    )
  }
  const isSameTierBillingPeriodChange = (plan: NativePurchasePlan | null) => {
    const current = currentPlan()
    return (
      !!plan &&
      !!current &&
      isV5NativePlan(plan) === isV5NativePlan(current) &&
      nativePlanRank(plan) === nativePlanRank(current) &&
      nativePlanRank(plan) > 0 &&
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
    if (hasActiveProductMatch(plan.productId)) return true
    // TestFlight test-plan state is iOS-only. Play license-tester purchases are
    // sandbox too, but Android must identify its current plan from the active
    // Play product so a plan change replaces the subscription.
    if (
      !isAndroid &&
      (hasActiveTestFlightSubscription(account(), billingEnvironment()) ||
        !!testV5PlanKey()) &&
      !hasSubscription()
    ) {
      return currentPlan()?.id === plan.id
    }
    if (isV5NativePlan(plan) && plan.planKey) {
      const currentV5Key = activeV5PlanKey() ?? activeV5CustomerPlan()?.planKey
      if (currentV5Key && plan.planKey === currentV5Key) {
        return currentPlan()?.id === plan.id
      }
      return false
    }
    if (displayCustomerInfo()) return false

    return (
      hasSubscription() &&
      plan.tierNumber > 0 &&
      plan.tierNumber === (account()?.planTier ?? 0)
    )
  }
  const subscriptionInfoForPlan = (plan: NativePurchasePlan | null) => {
    if (!plan) return null
    const subs = displayCustomerInfo()?.subscriptionsByProductIdentifier
    if (!subs) return null
    if (subs[plan.productId]) return subs[plan.productId]
    for (const [productId, info] of Object.entries(subs)) {
      if (revenueCatProductIdsMatch(productId, plan.productId)) return info
    }
    return null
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
  const testFlightStatusLabel = () => {
    const v5Key = testV5PlanKey()
    if (v5Key) {
      return `${v5PlanDisplayName(v5Key)} - TestFlight`
    }
    const plan = currentPlan()
    if (plan && !isV5NativePlan(plan)) {
      return `${plan.title} - TestFlight`
    }
    return formatTestFlightSubscriptionStatus(
      plan?.title,
      testFlightPlanTierNumber(account(), plan?.tierNumber)
    )
  }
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
      return isAndroid
        ? t(msg("Subscribe with Google Play"))
        : t(msg("Subscribe with Apple"))
    }

    const current = currentPlan()
    if (!current) return t(msg("Switch plan"))
    if (isSameTierBillingPeriodChange(plan)) return t(msg("Schedule change"))
    if (isV5NativePlan(plan) === isV5NativePlan(current)) {
      if (nativePlanRank(plan) > nativePlanRank(current)) {
        return t(msg("Upgrade plan"))
      }
      if (nativePlanRank(plan) < nativePlanRank(current)) {
        return t(msg("Schedule downgrade"))
      }
    }
    return t(msg("Switch plan"))
  }
  const primaryActionDisabled = () => {
    const plan = selectedPlan()
    return (
      isBusy() ||
      !isUserReady() ||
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
          isV5NativePlan(plan) === isV5NativePlan(currentSelection) &&
          (isV5NativePlan(plan)
            ? plan.planKey === currentSelection.planKey
            : plan.tierNumber === currentSelection.tierNumber)
      ) ?? plans().find((plan) => plan.billingPeriod === period)
    setSelectedPlanId(nextPlan?.id ?? null)
  }

  createEffect(
    () => {
      const plan = scheduledPlan()
      return (
        !!plan &&
        (!hasAppleManagedSubscription() ||
          hasActiveProductMatch(plan.productId))
      )
    },
    (clearScheduled) => {
      if (clearScheduled) setScheduledPlanId(null)
    }
  )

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
          setRefreshV5State(
            v5StateFromRefresh(latestRefresh, isTestEnvironment())
          )
          sawSuccessfulRefresh = true
        } catch (error) {
          if (isRevenueCatOwnershipConflict(error)) throw error
          lastError = error
        }

        const [result, billingResult] = await Promise.all([
          userQuery.refetch(),
          personalBilling.query.refetch().catch(() => ({
            data: resourceSnapshot(),
          })),
        ])
        const patchedAccount = applyAccountPatch(
          result.data,
          accountPatchFromRevenueCatRefresh(latestRefresh)
        )
        const match = accountMatchesReconciliation(
          patchedAccount,
          options,
          latestRefresh,
          billingEnvironment(),
          billingResult?.data ?? resourceSnapshot()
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
          setRefreshV5State(v5StateFromRefresh(refresh, isTestEnvironment()))
        } catch (error) {
          if (isRevenueCatOwnershipConflict(error)) throw error
          lastError = error
        }

        const [result] = await Promise.all([
          userQuery.refetch(),
          personalBilling.query.refetch().catch(() => undefined),
        ])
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

  createEffect(
    () => {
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

      return cancellationSignature
    },
    (cancellationSignature) => {
      if (!cancellationSignature) return
      setLastAutoSyncedCancellation(cancellationSignature)
      void reconcileAccountAfterManagement(true).catch((error) => {
        console.warn(
          "[RevenueCat] Unable to sync cancelled renewal with backend",
          error
        )
      })
    }
  )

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
        setRefreshV5State(
          v5StateFromRefresh(preflightRefresh, isTestEnvironment())
        )

        const preflightAccount = applyAccountPatch(
          startingAccount,
          preflightPatch
        )
        const hasPreflightV5Subscription =
          (preflightRefresh?.active === true &&
            normalizeNativeV5PlanKey(preflightRefresh.planKey) !== undefined) ||
          (isTestEnvironment() &&
            refreshShowsActiveTestFlight(preflightRefresh) &&
            normalizeNativeV5PlanKey(preflightRefresh?.testPlanKey) !==
              undefined)
        if (
          isSubscribed(preflightAccount) ||
          (!isAndroid &&
            hasActiveTestFlightSubscription(
              preflightAccount,
              billingEnvironment()
            )) ||
          hasPreflightV5Subscription
        ) {
          clearRevenueCatOwnershipConflict(appUserID)
          await Promise.all([
            customerInfoQuery.refetch(),
            userQuery.refetch(),
            personalBilling.query.refetch().catch(() => undefined),
          ])
          toast.success(
            isAndroid
              ? t(msg("Existing Google Play subscription restored"))
              : t(msg("Existing Apple subscription restored"))
          )
          return
        }
      }

      const resumingCurrentPlan = isCurrentPlan(plan) && isPlanEnding(plan)
      let currentActiveProductId: string | null = null
      if (isAndroid && !resumingCurrentPlan) {
        const activeIds = (displayCustomerInfo()?.activeSubscriptions ?? [])
          .map((id) => id.trim())
          .filter(Boolean)
        if (activeIds.length === 1) {
          const activeId = activeIds[0]!
          if (!revenueCatProductIdsMatch(activeId, plan.productId)) {
            currentActiveProductId = activeId
          }
        } else if (activeIds.length > 1) {
          const currentProductId = currentPlan()?.productId?.trim() || null
          const matched = currentProductId
            ? activeIds.filter((id) =>
                revenueCatProductIdsMatch(id, currentProductId)
              )
            : []
          if (matched.length === 1) {
            if (!revenueCatProductIdsMatch(matched[0]!, plan.productId)) {
              currentActiveProductId = matched[0]!
            }
          } else {
            throw new Error(
              "Multiple Google Play subscriptions are active on this account. Manage plan changes directly in Google Play Subscriptions."
            )
          }
        }
      }
      const purchase = currentActiveProductId
        ? await purchaseRevenueCatPlan(appUserID, plan.id, {
            oldProductIdentifier: currentActiveProductId,
            replacementMode: potentialScheduledPlanChange
              ? "deferred"
              : "immediate",
          })
        : await purchaseRevenueCatPlan(appUserID, plan.id)
      const scheduledPlanChange = potentialScheduledPlanChange
      if (scheduledPlanChange) setScheduledPlanId(plan.id)
      await customerInfoQuery.refetch()
      let confirmed: "production" | "testflight" | null = null
      const v5Purchase = isV5NativePlan(plan)
      try {
        confirmed = await reconcileAccount(
          v5Purchase
            ? {
                expectedPlanKey: scheduledPlanChange ? undefined : plan.planKey,
                requireRefreshSuccess: wasSubscribed,
                syncRevenueCatBeforeRefresh: true,
                syncRevenueCatReason: "purchase confirmation",
              }
            : {
                expectedPlanTier:
                  scheduledPlanChange || plan.tierNumber <= 0
                    ? undefined
                    : plan.tierNumber,
                minimumBalance: scheduledPlanChange
                  ? undefined
                  : (startingAccount?.balance ?? 0) + 1,
                minimumTestBalance: scheduledPlanChange
                  ? undefined
                  : (startingAccount?.testBalance ?? 0) + 1,
                requireRefreshSuccess: wasSubscribed,
                syncRevenueCatBeforeRefresh: true,
                syncRevenueCatReason: "purchase confirmation",
              }
        )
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

      if (v5Purchase) {
        if (!purchase.purchaseActive) {
          throw new Error(
            t(
              msg(
                "{{store}} completed the purchase, but Ditto could not confirm an active RevenueCat subscription yet. Tap Restore purchases or try again in a moment."
              ),
              { store: storeName }
            )
          )
        }
      } else if (!purchase.purchaseActive || !purchase.entitlementActive) {
        throw new Error(
          `${storeName} completed the purchase, but Ditto could not confirm an active RevenueCat subscription for the ${getRevenueCatEntitlementId()} entitlement yet. Tap Restore purchases or try again in a moment.`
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
      await showNativeSubscriptionManagement({
        managementURL: displayCustomerInfo()?.managementURL,
      })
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
            isAndroid
              ? t(
                  msg(
                    "Google Play confirmed cancellation. Ditto is still syncing your subscription status."
                  )
                )
              : t(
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
          ? "flex w-full flex-col gap-4"
          : "mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 md:p-6"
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
          <Show
            when={hasActiveWebBilling()}
            fallback={
              <Show
                when={isAndroid}
                fallback={
                  <T>
                    Subscribe with your Apple account, change plans, or manage
                    cancellation through Apple.
                  </T>
                }
              >
                <T>
                  Subscribe with your Google Play account, change plans, or
                  manage cancellation through Google Play.
                </T>
              </Show>
            }
          >
            <T>Your current balance is shown below.</T>
          </Show>
        }
      >
        <Show when={userQuery.isError}>
          <SettingsRow
            tone="warning"
            role="alert"
            title={<T>Billing profile unavailable</T>}
            description={
              <Show
                when={isAndroid}
                fallback={
                  <T>
                    Ditto could not verify your current Apple plan or balance.
                    Purchases stay disabled until the profile loads.
                  </T>
                }
              >
                <T>
                  Ditto could not verify your current Google Play plan or
                  balance. Purchases stay disabled until the profile loads.
                </T>
              </Show>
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
        <Show when={!hasActiveWebBilling()}>
          <SettingsRow
            title={<T>Status</T>}
            action={
              <Show
                when={!userQuery.isPending}
                fallback={<Skeleton class="h-4 w-20 rounded" />}
              >
                <span class="text-sm font-medium">
                  {userQuery.isError
                    ? t(msg("Unavailable"))
                    : statusDisplayLabel()}
                </span>
              </Show>
            }
          />
        </Show>
        <SettingsRow
          title={balanceLabel()}
          action={
            <Show
              when={!userQuery.isPending}
              fallback={<Skeleton class="h-4 w-16 rounded" />}
            >
              <span class="text-sm font-medium">
                {userQuery.isError
                  ? t(msg("Unavailable"))
                  : formatVisibleBalance(account()?.balance)}
              </span>
            </Show>
          }
        />
        <Show
          when={
            !isAndroid &&
            !hasActiveWebBilling() &&
            canShowTestFlightBillingFields(account(), billingEnvironment())
          }
        >
          <SettingsRow
            title={<T>Status - TestFlight</T>}
            tone="warning"
            action={
              <span class="text-sm font-medium">{testFlightStatusLabel()}</span>
            }
          />
        </Show>
        <Show
          when={
            !isAndroid &&
            !hasActiveWebBilling() &&
            hasVisibleTestBalance(account(), billingEnvironment())
          }
        >
          <SettingsRow
            title={testBalanceLabel()}
            tone="warning"
            action={
              <span class="text-sm font-medium">
                {formatVisibleBalance(account()?.testBalance)}
              </span>
            }
          />
        </Show>
      </SettingsGroup>

      <Show when={!hasActiveWebBilling() || canShowExternalWebBilling()}>
        <SettingsGroup title={<T>Subscription</T>} bodyClass="space-y-3 p-4">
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
                            activeV5PlanKey() ? (
                              <>{v5PlanDisplayName(activeV5PlanKey()!)}</>
                            ) : (
                              <T>
                                Plan tier: <Var>{account()?.planTier ?? 0}</Var>
                              </T>
                            )
                          }
                        >
                          {(plan) => (
                            <>
                              {nativePlanDisplayName(plan())} -{" "}
                              {plan().periodText}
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
                      !!testV5PlanKey() ||
                      hasRevenueCatOnlySubscription()) &&
                    !hasSubscription()
                  }
                >
                  <div class="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-3 text-sm">
                    <Sparkles class="mt-0.5 h-4 w-4 text-muted-foreground" />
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
                            testV5PlanKey() ? (
                              <>{v5PlanDisplayName(testV5PlanKey()!)}</>
                            ) : (
                              <T>
                                Plan tier:{" "}
                                <Var>{account()?.testPlanTier ?? 0}</Var>
                              </T>
                            )
                          }
                        >
                          {(plan) => (
                            <>
                              {nativePlanDisplayName(plan())} -{" "}
                              {plan().periodText}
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
                          <Show
                            when={isAndroid}
                            fallback={
                              <T>
                                You'll switch to{" "}
                                <Var>{nativePlanDisplayName(plan())}</Var> -{" "}
                                <Var>{plan().periodText}</Var> when your current
                                Apple subscription period ends.
                              </T>
                            }
                          >
                            <T>
                              You'll switch to{" "}
                              <Var>{nativePlanDisplayName(plan())}</Var> -{" "}
                              <Var>{plan().periodText}</Var> when your current
                              Google Play subscription period ends.
                            </T>
                          </Show>
                        </div>
                      </div>
                    </div>
                  )}
                </Show>

                <Show
                  when={!plansQuery.isPending}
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
                              RevenueCat could not load the current offering.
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
                          <T>Subscription plans are not available right now.</T>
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
                                  aria-pressed={isActive() ? "true" : "false"}
                                  onClick={() => selectBillingPeriod(tab.value)}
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
                                const statusLabel = () => planStatusLabel(plan)
                                const weeklyCredits = () =>
                                  isV5NativePlan(plan)
                                    ? resourceCatalogPlans()?.find(
                                        (candidate) =>
                                          candidate.planKey === plan.planKey
                                      )?.weeklyCreditUnits
                                    : undefined
                                const tokenGrantLabel = () => {
                                  return formatNativePlanTokenGrant(
                                    plan,
                                    resourceCatalogPlans(),
                                    t
                                  )
                                }
                                return (
                                  <button
                                    type="button"
                                    class={cn(
                                      "flex min-h-48 w-[min(78vw,18rem)] shrink-0 flex-col rounded-lg border bg-background/60 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-72",
                                      isSelected()
                                        ? "border-primary bg-primary/10 text-foreground"
                                        : "hover:bg-muted/45"
                                    )}
                                    onClick={() => setSelectedPlanId(plan.id)}
                                    disabled={isBusy() || !isUserReady()}
                                    aria-pressed={
                                      isSelected() ? "true" : "false"
                                    }
                                  >
                                    <div class="flex items-start justify-between gap-3">
                                      <div>
                                        <Show
                                          when={
                                            !isV5NativePlan(plan) &&
                                            plan.tierNumber > 0
                                          }
                                        >
                                          <div class="text-xs font-medium uppercase text-muted-foreground">
                                            <T>
                                              Legacy tier{" "}
                                              <Var>{plan.tierNumber}</Var>
                                            </T>
                                          </div>
                                        </Show>
                                        <div class="mt-1 text-sm font-semibold">
                                          {nativePlanDisplayName(plan)}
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
                                                  isV5NativePlan(plan)
                                                    ? msg("Included usage")
                                                    : tokenGrantHeading(
                                                        plan.billingPeriod
                                                      )
                                                )}
                                              </div>
                                              <div class="mt-0.5 text-sm font-semibold text-foreground">
                                                {tokenGrant()}
                                              </div>
                                              <Show when={weeklyCredits()}>
                                                <div class="mt-1 text-xs text-muted-foreground">
                                                  {t(
                                                    msg(
                                                      "Resets Monday at 00:00 UTC. Unused allowance expires. Purchased credits carry over."
                                                    )
                                                  )}
                                                </div>
                                              </Show>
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
                                                  ? "bg-muted text-foreground"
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
                                      {plan.description}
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
                                              ? t(msg("Subscription ending"))
                                              : hasActiveTestFlightSubscription(
                                                    account(),
                                                    billingEnvironment()
                                                  ) && !hasSubscription()
                                                ? t(msg("TestFlight active"))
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
                      ) : isAndroid ? (
                        <T>Opening Google Play</T>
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
                          disabled={isBusy() || !isUserReady()}
                          onClick={() => setIsConfirmingCancellation(true)}
                        >
                          <AlertCircle class="h-4 w-4" />
                          <T>Cancel subscription</T>
                        </Button>
                      }
                    >
                      <div class="w-full rounded-md border border-border bg-muted/40 p-3 text-sm sm:flex-1">
                        <div class="font-medium">
                          <T>Cancel subscription?</T>
                        </div>
                        <div class="mt-1 text-muted-foreground">
                          <Show
                            when={isAndroid}
                            fallback={
                              <T>
                                Apple will open a subscription sheet next. Your
                                plan remains active until Apple confirms
                                cancellation.
                              </T>
                            }
                          >
                            <T>
                              Google Play Subscriptions will open next. Your
                              plan remains active until Google Play confirms
                              cancellation.
                            </T>
                          </Show>
                        </div>
                        <div class="mt-3 flex flex-col gap-2 sm:flex-row">
                          <Button
                            class="w-full sm:w-auto"
                            variant="outline"
                            disabled={isManaging() || !isUserReady()}
                            onClick={() => setIsConfirmingCancellation(false)}
                          >
                            <T>Keep subscription</T>
                          </Button>
                          <Button
                            class="w-full sm:w-auto"
                            disabled={isBusy() || !isUserReady()}
                            onClick={handleManageSubscription}
                          >
                            <Show
                              when={isManaging()}
                              fallback={
                                <Show
                                  when={isAndroid}
                                  fallback={<T>Continue to Apple</T>}
                                >
                                  <T>Continue to Google Play</T>
                                </Show>
                              }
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
                    disabled={isBusy() || !isUserReady()}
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

                <NativePurchaseLegalCopy includePlanManagement />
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
        </SettingsGroup>
      </Show>

      <SettingsGroup title={<T>Top up credits</T>} bodyClass="p-4">
        <NativeCreditTopUpSection
          onPurchaseConfirmed={handleCreditTopUpConfirmed}
          showWebPurchaseLink={canShowExternalWebBilling()}
          footer={<NativePurchaseLegalCopy />}
        />
      </SettingsGroup>
    </div>
  )
}

export default NativeRevenueCatBillingCard
