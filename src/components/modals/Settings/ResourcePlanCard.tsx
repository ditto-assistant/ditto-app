import { accountKeyPart } from "@/lib/accountStorage"
import { includedUsage } from "./includedUsage"
import { deepData, queryData } from "@/lib/queryData"
import { useLocation } from "@solidjs/router"
import { useQuery } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Show,
} from "solid-js"
import {
  billedSeatQuantity,
  type BillingPlans,
  getBillingPlans,
} from "@/api/billingResources"
import { setupCreditFunding } from "@/api/buyTokens"
import { type CompanyMember } from "@/api/companies"
import {
  getPayg,
  type PaygQuote,
  paygRefill,
  paygRefillConsent,
  previewPaygDeposit,
  startPaygCheckout,
} from "@/api/payg"
import {
  assignOrgSeat,
  confirmSubscriptionChange,
  getResourceSubscription,
  previewResourceCheckout,
  previewSubscriptionChange,
  type ResourceSubscription,
  startHostedSubscription,
  startResourceCheckout,
  type SubscriptionChange,
  type SubscriptionChangeQuote,
} from "@/api/resourceSubscriptions"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Input } from "@/components/ui/input"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { useCompanyMembers } from "@/hooks/useCompanies"
import { FLAG_WEEKLY_SUBSCRIPTION_LIMITS } from "@/api/features"
import { useCachedFeature } from "@/hooks/useFeatures"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { msg, T, useT, Var } from "@/i18n"
import { formatCreditAmount, formatCredits } from "@/lib/billingFormat"
import { resourcePlanDisplayName } from "@/lib/planTierNames"
import { notifyError } from "@/lib/errors"
import { isNativePlatform } from "@/lib/platform"
import { getErrorCode, hasErrorStatus } from "@/types/errors"
import { displayedCapacity, resourceBillingLabel } from "./ResourceUsageCard"
import BillingPriceSummary from "./BillingPriceSummary"

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`
// Whole dollars where exact, as heyditto.ai/pricing writes them ($19, not $19.00).
const planPrice = (cents: number) =>
  cents % 100 === 0 ? `$${cents / 100}` : money(cents)
const PAYG_LIMIT_MAX_CENTS = 1_000_000
const date = (value: string) => (value ? new Date(value).toLocaleString() : "")
// The org owner's Pro plan, with its included and extra seats, funds an org.
const planChoices = (companyId?: string) =>
  companyId ? ["pro"] : ["solo", "pro"]

const WebResourcePlanCard: Component<{
  companyId?: string
  canManage?: boolean
  onCatalogReady?: (enabled: boolean) => void
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const resources = useResourceBilling(() => props.companyId)
  const weeklyLimitsOn = useCachedFeature(FLAG_WEEKLY_SUBSCRIPTION_LIMITS)
  const plansQuery = useQuery(() => ({
    queryKey: ["resourceBillingPlans", user()?.uid],
    queryFn: getBillingPlans,
    retry: false,
    staleTime: 60_000,
    enabled: !!user()?.uid,
  }))
  const subscriptionQuery = useQuery(() => ({
    queryKey: [
      "resourceSubscription",
      user()?.uid,
      props.companyId ?? "personal",
    ],
    queryFn: () => getResourceSubscription(props.companyId),
    retry: false,
    staleTime: 15_000,
    enabled: !!user()?.uid && (props.canManage ?? !props.companyId),
  }))
  const membersQuery = useCompanyMembers(() => props.companyId ?? "")
  const [catalog, setCatalog] = createSignal<BillingPlans>()
  const [subscription, setSubscription] = createSignal<ResourceSubscription>()
  const [members, setMembers] = createSignal<CompanyMember[]>([])
  const [planKey, setPlanKey] = createSignal(planChoices(props.companyId)[0]!)
  const [seats, setSeats] = createSignal("1")
  const [quote, setQuote] = createSignal<SubscriptionChangeQuote>()
  const [consent, setConsent] = createSignal(false)
  const [paygConsent, setPaygConsent] = createSignal(false)
  const [paygMonthlyLimit, setPaygMonthlyLimit] = createSignal("100")
  const paygLimitValidationID = createUniqueId()
  // The refill terms a Flex deposit authorizes. Checkout sends exactly these,
  // so the consent text must read them rather than repeat the numbers.
  const paygTerms = () => paygRefill(paygQuote())
  const paygChargeCents = () => paygTerms().amountCents + paygTerms().feeCents
  const paygLimitMinCents = () => paygTerms().minimumBudgetCents
  const paygLimitError = () => {
    const raw = paygMonthlyLimit().trim()
    const limit = Number(raw)
    const cents = Math.round(limit * 100)
    if (
      !raw ||
      !Number.isFinite(limit) ||
      Math.abs(limit * 100 - cents) >= 0.000001
    ) {
      return t(msg("Enter a valid dollar amount (up to 2 decimal places)."))
    }
    if (cents < paygLimitMinCents()) {
      return t(msg("Monthly refill cap must be at least {{min}}."), {
        min: money(paygLimitMinCents()),
      })
    }
    if (cents > PAYG_LIMIT_MAX_CENTS) {
      return t(msg("Monthly refill cap must be {{max}} or less."), {
        max: money(PAYG_LIMIT_MAX_CENTS),
      })
    }
    return null
  }
  const paygLimitCents = () => {
    if (paygLimitError()) return 0
    return Math.round(Number(paygMonthlyLimit().trim()) * 100)
  }
  const [paygQuote, setPaygQuote] = createSignal<PaygQuote>()
  const [quoteError, setQuoteError] = createSignal("")
  const [paygQuoteExpired, setPaygQuoteExpired] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [needsBillingDetails, setNeedsBillingDetails] = createSignal(false)
  const [fundingUnavailable, setFundingUnavailable] = createSignal(false)
  const [fundingRecoveryIntent, setFundingRecoveryIntent] = createSignal<
    "subscription" | "deposit"
  >("subscription")
  const [needsPaymentReconciliation, setNeedsPaymentReconciliation] =
    createSignal(false)
  const [flexSelected, setFlexSelected] = createSignal(false)
  const [reviewingPlan, setReviewingPlan] = createSignal(false)
  const [hasReviewedPlan, setHasReviewedPlan] = createSignal(false)
  const [pendingRestoredFlex, setPendingRestoredFlex] = createSignal<boolean>()
  // During an in-app redirect the router updates before browser history.
  const location = useLocation()
  const landingChoice = new URLSearchParams(location.search).get("plan")
  let reviewFromPricing =
    location.pathname === "/settings/usage" &&
    (landingChoice === "plus" || landingChoice === "pro")
  let identity = ""
  let subscriptionInitialized = false
  let selectionRestored = false
  let revealRestoredReview = false
  createEffect(
    () => ({
      next: `${accountKeyPart(user()?.uid ?? "")}:${props.companyId ?? "personal"}`,
      companyId: props.companyId,
    }),
    ({ next, companyId }) => {
      if (next !== identity) {
        identity = next
        setSubscription(undefined)
        setMembers([])
        setQuote(undefined)
        setQuoteError("")
        setConsent(false)
        setPaygConsent(false)
        setPaygMonthlyLimit("100")
        setPaygQuote(undefined)
        setPaygQuoteExpired(false)
        setBusy(false)
        setNeedsBillingDetails(false)
        setFundingUnavailable(false)
        setFundingRecoveryIntent("subscription")
        setNeedsPaymentReconciliation(false)
        subscriptionInitialized = false
        selectionRestored = false
        revealRestoredReview = false
        setPlanKey(planChoices(companyId)[0]!)
        setSeats("1")
        setFlexSelected(false)
        setReviewingPlan(false)
        setHasReviewedPlan(false)
        setPendingRestoredFlex(undefined)
        if (reviewFromPricing && !companyId && user()?.uid) {
          reviewFromPricing = false
          setPlanKey(landingChoice === "plus" ? "solo" : "pro")
          setPendingRestoredFlex(false)
          selectionRestored = true
          return
        }
        try {
          const saved = JSON.parse(
            sessionStorage.getItem(`ditto.billingSelection:${next}`) ?? "null"
          )
          if (
            saved &&
            Number.isFinite(saved.savedAt) &&
            Date.now() - saved.savedAt >= 0 &&
            Date.now() - saved.savedAt < 3_600_000 &&
            planChoices(companyId).includes(saved.planKey) &&
            typeof saved.seats === "string" &&
            billedSeatQuantity(saved.seats) !== null
          ) {
            setPlanKey(saved.planKey)
            setSeats(saved.seats)
            setPendingRestoredFlex(saved.flex === true)
            selectionRestored = true
            sessionStorage.removeItem(`ditto.billingSelection:${next}`)
          }
        } catch {
          /* A stored selection is optional; authoritative billing stays on the server. */
        }
      }
    }
  )
  createEffect(
    () => deepData(queryData(plansQuery)),
    (plans) => {
      if (plans) {
        setCatalog(plans)
        props.onCatalogReady?.(plans.enabled)
      }
    }
  )
  createEffect(
    () => ({
      error: subscriptionQuery.error,
      current: deepData(queryData(subscriptionQuery)),
      companyId: props.companyId,
    }),
    ({ error, current, companyId }) => {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
        setSubscription(undefined)
      else if (current) {
        setSubscription(current)
        if (!subscriptionInitialized) {
          subscriptionInitialized = true
          if (
            !selectionRestored &&
            planChoices(companyId).includes(current.planKey)
          )
            setPlanKey(current.planKey)
          if (!selectionRestored && current.paidSeats > 0)
            setSeats(
              String(Math.max(current.paidSeats, target()?.minimumSeats ?? 1))
            )
        }
      }
    }
  )
  createEffect(
    () => ({
      error: membersQuery.error,
      data: deepData(queryData(membersQuery)),
    }),
    ({ error, data }) => {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
        setMembers([])
      else if (data)
        setMembers(data.members.filter((member) => member.status === "active"))
    }
  )
  const target = createMemo(() =>
    catalog()?.plans.find((plan) => plan.planKey === planKey())
  )
  const selectablePlans = createMemo(() =>
    (catalog()?.plans ?? []).filter(
      (plan) =>
        plan.monthlyAmountCents > 0 &&
        planChoices(props.companyId).includes(plan.planKey)
    )
  )
  createEffect(
    () => ({
      choices: selectablePlans(),
      selected: planKey(),
      current: subscription(),
    }),
    ({ choices, selected, current }) => {
      if (
        choices.length &&
        !choices.some((plan) => plan.planKey === selected)
      ) {
        selectionRestored = false
        revealRestoredReview = false
        const currentPlan = choices.find(
          (plan) => plan.planKey === current?.planKey
        )
        const fallback = currentPlan ?? choices[0]!
        setPlanKey(fallback.planKey)
        setSeats(
          String(
            currentPlan && current && current.paidSeats > 0
              ? current.paidSeats
              : (fallback.minimumSeats ?? 1)
          )
        )
        resetQuote()
      }
    }
  )
  const paygPlan = () =>
    catalog()?.plans.find((plan) => plan.purchaseType === "deposit")
  // Pay as you go is the $0/month starter plan (Free + Flex unified into one
  // honest choice, leaving exactly three plans: Pay as you go, Plus, and Pro).
  const paygTierName = () => t(msg("Pay as you go"))
  const paygQuery = useQuery(() => ({
    queryKey: ["paygBilling", user()?.uid],
    queryFn: getPayg,
    retry: false,
    staleTime: 15_000,
    enabled: !!user()?.uid && !props.companyId && !!paygPlan(),
  }))
  const guidedSelection = () => !props.companyId && !!paygPlan()
  // Capability comes from the serving backend, allowing a safe rolling deploy.
  const hostedSubscriptions = () =>
    catalog()?.hostedSubscriptions === true &&
    (noRecurringContract() ||
      ((target()?.planKey === "pro" || target()?.planKey === "solo") &&
        (billedSeatQuantity(seats()) ?? Infinity) <= 30_000 &&
        subscription()?.price.available !== false &&
        subscription()?.price.interval === "month"))
  const seatPlan = () => (target()?.includedSeats ?? 1) > 1
  createEffect(
    () => target()?.minimumSeats,
    (minimum) => {
      const count = billedSeatQuantity(seats())
      if (minimum && count !== null && count < minimum)
        setSeats(String(minimum))
    }
  )
  const manager = () =>
    (props.canManage ?? !props.companyId) &&
    (!props.companyId ||
      !resources.snapshot()?.ownerFunded ||
      resources.snapshot()?.fundingOwnerUID === user()?.uid)
  const purchaseReady = () =>
    !!resources.snapshot() &&
    !resources.query.isError &&
    !!catalog()?.enabled &&
    !!subscription()?.available &&
    !(props.companyId && !resources.snapshot()?.ownerFunded) &&
    manager() &&
    !busy() &&
    !plansQuery.isError &&
    !subscriptionQuery.isError &&
    !fundingUnavailable() &&
    !needsPaymentReconciliation() &&
    !resources.snapshot()?.wallet.paymentHold
  const isNativeManaged = () => subscription()?.status === "native"
  const ready = () => purchaseReady() && !retainedCanceledPeriod()
  const retainedCanceledPeriod = () =>
    subscription()?.status === "canceled" &&
    Date.parse(subscription()!.periodEnd) > Date.now()
  // A plan paid for by locked alpha has no billing contract to change: buying
  // one starts a normal checkout, which then replaces it.
  const paid = () =>
    !!subscription() &&
    !subscription()!.alphaLock &&
    (retainedCanceledPeriod() ||
      ![
        "free",
        "canceled",
        "unavailable",
        "none",
        "incomplete_expired",
      ].includes(subscription()!.status))
  const noRecurringContract = () => {
    const current = subscription()
    return (
      !!current &&
      !current.legacy &&
      (current.status === "none" ||
        current.alphaLock ||
        current.status === "incomplete_expired" ||
        (current.status === "canceled" &&
          new Date(current.periodEnd).getTime() <= Date.now()))
    )
  }
  const paygEligible = () =>
    !subscription()?.legacy &&
    (noRecurringContract() || retainedCanceledPeriod())
  createEffect(
    () => ({
      savedFlex: pendingRestoredFlex(),
      catalog: catalog(),
      settled: subscriptionQuery.isSuccess || subscriptionQuery.isError,
      eligible: guidedSelection() && paygEligible(),
    }),
    ({ savedFlex, catalog, settled, eligible }) => {
      if (savedFlex === undefined || !catalog || !settled) return
      revealRestoredReview = true
      setFlexSelected(savedFlex && eligible)
      setReviewingPlan(true)
      setHasReviewedPlan(true)
      setPendingRestoredFlex(undefined)
    }
  )
  const paygActionReady = () =>
    purchaseReady() &&
    paygEligible() &&
    paygQuery.isSuccess &&
    queryData(paygQuery)?.available &&
    !queryData(paygQuery)?.activated
  const previewPayg = async () => {
    if (!paygActionReady()) return
    const owner = identity
    setFundingRecoveryIntent("deposit")
    setBusy(true)
    setPaygConsent(false)
    setPaygQuote(undefined)
    setPaygQuoteExpired(false)
    try {
      const result = await previewPaygDeposit()
      if (owner === identity) setPaygQuote(result)
    } catch (error) {
      if (owner !== identity) return
      const code = getErrorCode(error)
      if (
        code === "funding_policy_unavailable" ||
        code === "unsupported_payment_rail"
      )
        setFundingUnavailable(true)
      else if (code === "subscription_payment_hold")
        setNeedsPaymentReconciliation(true)
      else
        notifyError(error, t, {
          operation: t(msg("Unable to preview the Flex deposit")),
          where: "Settings › Billing",
        })
    } finally {
      if (owner === identity) setBusy(false)
    }
  }
  const purchasePayg = async () => {
    if (
      !paygActionReady() ||
      !paygConsent() ||
      !paygQuote() ||
      !paygLimitCents()
    )
      return
    const authorizedQuote = paygQuote()!
    if (new Date(authorizedQuote.expiresAt).getTime() <= Date.now()) {
      setPaygQuote(undefined)
      setPaygConsent(false)
      setPaygQuoteExpired(true)
      return
    }
    const owner = identity
    setFundingRecoveryIntent("deposit")
    setBusy(true)
    try {
      const session = await startPaygCheckout(
        authorizedQuote.quoteId,
        paygRefillConsent(paygRefill(authorizedQuote), paygLimitCents())
      )
      if (owner === identity) {
        if (import.meta.env.VITE_SIMULATOR) {
          const { showDemoHandoff } = await import("@/simulator/demoHandoff")
          if (owner === identity) showDemoHandoff()
          return
        }
        const checkoutUrl = new URL(session.url)
        if (checkoutUrl.protocol !== "https:")
          throw new Error("The checkout URL is unavailable")
        window.location.assign(checkoutUrl.href)
      }
    } catch (error) {
      if (owner !== identity) return
      const code = getErrorCode(error)
      if (
        code === "funding_policy_unavailable" ||
        code === "unsupported_payment_rail"
      )
        setFundingUnavailable(true)
      else if (code === "subscription_payment_hold")
        setNeedsPaymentReconciliation(true)
      else
        notifyError(error, t, {
          operation: t(msg("Unable to prepare the Flex deposit")),
          where: "Settings › Billing",
        })
      setPaygQuote(undefined)
      setPaygConsent(false)
    } finally {
      if (owner === identity) setBusy(false)
    }
  }
  const seatValidationID = createUniqueId()
  const invalidSeats = () => {
    const count = billedSeatQuantity(seats())
    return seatPlan() && (!count || count < (target()?.minimumSeats ?? 1))
  }
  const change = (): SubscriptionChange | undefined => {
    const next = target()
    const count = seatPlan()
      ? billedSeatQuantity(seats())
      : (next?.minimumSeats ?? 1)
    return next && count && count >= next.minimumSeats
      ? {
          planKey: next.planKey,
          paidSeats: count,
          interval: "month",
          // Plan changes always take effect at the next renewal.
          effective: "renewal",
        }
      : undefined
  }
  const resetQuote = () => {
    setQuoteError("")
    setQuote(undefined)
    setConsent(false)
  }
  const resetPlanReview = () => {
    resetQuote()
    setPaygQuote(undefined)
    setPaygConsent(false)
    setPaygQuoteExpired(false)
  }
  const preview = async () => {
    const next = change()
    if (!next || !ready()) return
    const owner = identity
    setFundingRecoveryIntent("subscription")
    setBusy(true)
    resetQuote()
    try {
      const result = await previewSubscriptionChange(next, props.companyId)
      if (owner === identity) setQuote(result)
    } catch (error) {
      if (owner !== identity) return
      const code = getErrorCode(error)
      if (code === "billing_details_required") setNeedsBillingDetails(true)
      else if (
        code === "funding_policy_unavailable" ||
        code === "unsupported_payment_rail"
      )
        setFundingUnavailable(true)
      else if (code === "subscription_payment_hold")
        setNeedsPaymentReconciliation(true)
      else
        notifyError(error, t, {
          operation: t(msg("Unable to preview this plan change")),
          where: "Settings › Billing",
        })
    } finally {
      if (owner === identity) setBusy(false)
    }
  }
  const purchase = async () => {
    const next = change()
    const hosted = hostedSubscriptions()
    if (!next || !ready() || (!hosted && !consent())) return
    const owner = identity
    setFundingRecoveryIntent("subscription")
    setBusy(true)
    try {
      if (hosted) {
        setQuoteError("")
        rememberSelection(owner)
        if (import.meta.env.VITE_SIMULATOR) {
          const { showDemoHandoff } = await import("@/simulator/demoHandoff")
          if (owner === identity) showDemoHandoff()
          return
        }
        const session = await startHostedSubscription(
          next.planKey,
          next.paidSeats,
          props.companyId,
          next.interval
        )
        if (owner === identity) window.location.assign(session.url)
      } else if (!paid()) {
        const session = await startResourceCheckout(
          next.planKey,
          next.paidSeats,
          props.companyId,
          next.interval
        )
        if (owner !== identity) return
        if (import.meta.env.VITE_SIMULATOR) {
          const { showDemoHandoff } = await import("@/simulator/demoHandoff")
          if (owner === identity) showDemoHandoff()
          return
        }
        window.location.assign(session.url)
      } else {
        const currentQuote = quote()
        if (
          currentQuote?.expiresAt &&
          Date.parse(currentQuote.expiresAt) <= Date.now()
        ) {
          resetQuote()
          setQuoteError(
            t(
              msg(
                "This quote expired. Preview the plan change again before confirming."
              )
            )
          )
          return
        }
        if (
          !currentQuote ||
          currentQuote.planKey !== next.planKey ||
          currentQuote.paidSeats !== next.paidSeats ||
          currentQuote.effective !== next.effective ||
          currentQuote.interval !== next.interval
        ) {
          resetQuote()
          setQuoteError(
            t(
              msg(
                "The selected plan changed. Preview the plan change again before confirming."
              )
            )
          )
          return
        }
        const result = await confirmSubscriptionChange(
          next,
          currentQuote.quoteId,
          props.companyId
        )
        if (owner !== identity) return
        setSubscription(result.subscription)
        resetQuote()
        if (result.invoiceUrl) window.location.assign(result.invoiceUrl)
        else {
          await subscriptionQuery.refetch()
          await resources.query.refetch()
        }
      }
    } catch (error) {
      if (owner === identity) {
        if (!hosted && getErrorCode(error) === "billing_details_required") {
          setNeedsBillingDetails(true)
          await prepareFunding()
        } else if (getErrorCode(error) === "subscription_payment_hold")
          setNeedsPaymentReconciliation(true)
        else if (
          getErrorCode(error) === "funding_policy_unavailable" ||
          getErrorCode(error) === "unsupported_payment_rail"
        )
          setFundingUnavailable(true)
        else {
          resetQuote()
          if (hosted)
            setQuoteError(
              t(
                msg(
                  "Stripe did not open. Check your current plan and receipts before trying again. If this continues, send feedback from the account menu."
                )
              )
            )
          notifyError(error, t, {
            operation: t(msg("Unable to change the subscription")),
            where: "Settings › Billing",
          })
        }
      }
    } finally {
      if (owner === identity) setBusy(false)
    }
  }
  const rememberSelection = (owner: string) => {
    try {
      sessionStorage.setItem(
        `ditto.billingSelection:${owner}`,
        JSON.stringify({
          planKey: planKey(),
          seats: seats(),
          flex: flexSelected(),
          savedAt: Date.now(),
        })
      )
    } catch {
      /* Storage restrictions must not prevent the Stripe handoff. */
    }
  }
  const prepareFunding = async () => {
    const owner = identity
    setBusy(true)
    try {
      rememberSelection(owner)
      if (import.meta.env.VITE_SIMULATOR) {
        const { showDemoHandoff } = await import("@/simulator/demoHandoff")
        if (owner === identity) showDemoHandoff()
        return
      }
      const result = await setupCreditFunding(props.companyId)
      if (owner === identity) window.location.assign(result.url)
    } catch (error) {
      if (owner === identity)
        notifyError(error, t, {
          operation: t(msg("Unable to prepare billing details")),
          where: "Settings › Billing",
        })
    } finally {
      if (owner === identity) setBusy(false)
    }
  }
  // Successful reads only prove wallet reconciliation. Address and economics
  // readiness require a fresh, noncharging preview for the selected purchase.
  const retryBilling = async () => {
    if (busy() || !manager() || !catalog()?.enabled) return
    const owner = identity
    const expectedPayer = resources.snapshot()
    if (!expectedPayer) return
    setBusy(true)
    resetQuote()
    setPaygQuote(undefined)
    setPaygConsent(false)
    try {
      const [current, wallet] = await Promise.all([
        subscriptionQuery.refetch(),
        resources.query.refetch(),
      ])
      if (owner !== identity) return
      const fresh = wallet.data
      if (
        !current.isSuccess ||
        !current.data?.available ||
        !wallet.isSuccess ||
        !fresh?.enabled ||
        fresh.payerScope !== expectedPayer.payerScope ||
        fresh.payerId !== expectedPayer.payerId
      )
        return
      if (fresh.wallet.paymentHold) return
      setNeedsPaymentReconciliation(false)
      if (!needsBillingDetails() && !fundingUnavailable()) return
      // Hosted checkout rechecks policy when the next session is opened.
      // Never re-enter the old saved-card preview after a Stripe handoff error.
      if (hostedSubscriptions() && fundingRecoveryIntent() === "subscription") {
        setNeedsBillingDetails(false)
        setFundingUnavailable(false)
        return
      }
      const depositRecovery =
        !props.companyId &&
        !!paygPlan() &&
        paygEligible() &&
        (fundingRecoveryIntent() === "deposit" || retainedCanceledPeriod())
      if (retainedCanceledPeriod() && !depositRecovery) return
      if (depositRecovery) setFundingRecoveryIntent("deposit")
      if (paid() && !depositRecovery) {
        const next = change()
        if (!next) return
        const result = await previewSubscriptionChange(next, props.companyId)
        const selected = change()
        if (
          owner !== identity ||
          result.planKey !== next.planKey ||
          result.paidSeats !== next.paidSeats ||
          result.interval !== next.interval ||
          selected?.planKey !== next.planKey ||
          selected.paidSeats !== next.paidSeats ||
          selected.interval !== next.interval
        )
          return
        setQuote(result)
      } else if (depositRecovery) {
        const result = await previewPaygDeposit()
        if (owner !== identity || fundingRecoveryIntent() !== "deposit") return
        setPaygQuoteExpired(false)
        setPaygQuote(result)
      } else if (noRecurringContract()) {
        const next = change()
        const planVersion = target()?.planVersion
        if (!next || !planVersion) return
        const result = await previewResourceCheckout(
          next.planKey,
          next.paidSeats,
          props.companyId,
          next.interval,
          planVersion
        )
        const selected = change()
        if (
          owner !== identity ||
          !result.ready ||
          result.payerScope !== fresh.payerScope ||
          result.payerId !== fresh.payerId ||
          result.planVersion !== planVersion ||
          result.planKey !== next.planKey ||
          result.paidSeats !== next.paidSeats ||
          result.interval !== next.interval ||
          selected?.planKey !== next.planKey ||
          selected.paidSeats !== next.paidSeats ||
          selected.interval !== next.interval ||
          target()?.planVersion !== planVersion
        )
          return
      } else return
      const latestPayer = resources.snapshot()
      if (
        latestPayer?.payerScope !== fresh.payerScope ||
        latestPayer.payerId !== fresh.payerId ||
        latestPayer.wallet.paymentHold
      )
        return
      setNeedsBillingDetails(false)
      setFundingUnavailable(false)
    } catch (error) {
      if (owner !== identity) return
      const code = getErrorCode(error)
      if (code === "billing_details_required") setNeedsBillingDetails(true)
      else if (
        code === "funding_policy_unavailable" ||
        code === "unsupported_payment_rail"
      )
        setFundingUnavailable(true)
      else if (code === "subscription_payment_hold")
        setNeedsPaymentReconciliation(true)
      else
        notifyError(error, t, {
          operation: t(msg("Unable to verify billing")),
          where: "Settings › Billing",
        })
    } finally {
      if (owner === identity) setBusy(false)
    }
  }
  const toggleSeat = async (member: CompanyMember, assigned: boolean) => {
    if (!props.companyId || !ready()) return
    const owner = identity
    setBusy(true)
    try {
      await assignOrgSeat(props.companyId, member.userUid, assigned)
      if (owner === identity) {
        await subscriptionQuery.refetch()
        await resources.query.refetch()
      }
    } catch (error) {
      if (owner === identity) {
        if (getErrorCode(error) === "billing_details_required") {
          setNeedsBillingDetails(true)
          notifyError(error, t, {
            operation: t(
              msg("Add billing details, then update this member's license")
            ),
            where: "Settings › Organization billing",
          })
        } else
          notifyError(error, t, {
            operation: t(msg("Unable to update this member's license")),
            where: "Settings › Organization billing",
          })
      }
    } finally {
      if (owner === identity) setBusy(false)
    }
  }
  const overCapacity = createMemo(() => {
    const next = target()
    return (resources.snapshot()?.capacities ?? []).filter((current) => {
      const limit = next?.capacities.find(
        (capacity) => capacity.resource === current.resource
      )
      return (
        !!next &&
        displayedCapacity(current.resource) &&
        (limit === undefined
          ? current.used + current.reserved > 0
          : limit.limit >= 0 &&
            current.used + current.reserved >
              limit.limit * (limit.perSeat ? (change()?.paidSeats ?? 1) : 1))
      )
    })
  })
  const fundingOwnerName = () => {
    const uid = resources.snapshot()?.fundingOwnerUID
    const member = members().find((candidate) => candidate.userUid === uid)
    return member?.name || member?.email || t(msg("the org owner"))
  }
  return (
    <SettingsGroup
      title={props.companyId ? <T>Plans and seats</T> : <T>Plans</T>}
      description={
        <T>
          Connect chat apps on your device for free. AI replies use credits.
          Monthly plans include usage and higher limits.
        </T>
      }
    >
      <div class="space-y-4 p-4">
        <Show when={plansQuery.isError || subscriptionQuery.isError}>
          <p role="alert">
            <T>
              Plan information could not be verified. Subscription changes stay
              disabled.
            </T>
          </p>
          <Button
            variant="outline"
            onClick={() => {
              void plansQuery.refetch()
              void subscriptionQuery.refetch()
            }}
          >
            <T>Try again</T>
          </Button>
        </Show>
        <Show
          when={
            props.companyId && !manager() ? resources.snapshot() : undefined
          }
        >
          {(current) => (
            <p role="status" class="text-sm">
              <Show
                when={current().ownerFunded}
                fallback={
                  <T>
                    This org is not funded yet. The org owner can start Pro from
                    their personal billing, fund this org and add seats for
                    members.
                  </T>
                }
              >
                <T>
                  This org is funded by the Pro plan of{" "}
                  <Var>{fundingOwnerName()}</Var>. Only they can upgrade the
                  plan or add seats.
                </T>
              </Show>
            </p>
          )}
        </Show>
        <Show when={subscription()}>
          {(current) => (
            <>
              <Show when={current().testOnlyEconomics}>
                <p role="status" class="text-sm">
                  <T>
                    Stripe test mode. Use test cards for billing payments. Some
                    resource usage remains unavailable during testing.
                  </T>
                </p>
              </Show>
              {/* With no plan to name, the line read "· Price unavailable"
                  on its own; leave it out instead, but keep the seat count. */}
              <Show
                when={
                  current().legacy ||
                  !!(resources.snapshot()?.planName || current().planKey)
                }
                fallback={
                  <Show when={(current().includedSeats ?? 1) > 1}>
                    <p class="text-sm font-medium">
                      <T>
                        <Var>{current().paidSeats}</Var> total licensed seats
                      </T>
                    </p>
                  </Show>
                }
              >
                <p class="text-sm font-medium">
                  <Show
                    when={current().legacy}
                    fallback={
                      <span>
                        {resourcePlanDisplayName(
                          {
                            planKey:
                              resources.snapshot()?.planKey ||
                              current().planKey,
                            planName:
                              resources.snapshot()?.planName ||
                              current().planKey,
                          },
                          t
                        )}
                      </span>
                    }
                  >
                    <T>Current legacy subscription</T>
                  </Show>{" "}
                  ·{" "}
                  <Show
                    when={
                      current().status === "none" ||
                      resources.snapshot()?.purchaseType === "free" ||
                      resources.snapshot()?.purchaseType === "deposit"
                    }
                    fallback={
                      <Show
                        when={
                          current().price.available !== false &&
                          !current().alphaLock
                        }
                        fallback={
                          <Show
                            when={current().status === "native"}
                            fallback={
                              <Show
                                when={current().alphaLock}
                                fallback={<T>Price unavailable</T>}
                              >
                                <T>Paid for by your locked alpha</T>
                              </Show>
                            }
                          >
                            {current().nativeStore === "google_play" ? (
                              <T>Managed through Google Play</T>
                            ) : current().nativeStore === "apple" ? (
                              <T>Managed through Apple</T>
                            ) : (
                              <T>Managed through mobile app store</T>
                            )}
                          </Show>
                        }
                      >
                        {money(current().price.amountCents)} /{" "}
                        {current().price.interval === "year"
                          ? t(msg("year"))
                          : t(msg("month"))}
                      </Show>
                    }
                  >
                    <T>No recurring subscription</T>
                  </Show>
                  <Show when={(current().includedSeats ?? 1) > 1}>
                    {" "}
                    ·{" "}
                    <T>
                      <Var>{current().paidSeats}</Var> total licensed seats
                    </T>
                  </Show>
                </p>
              </Show>
              <Show when={current().legacy}>
                <p class="text-sm">
                  <T>
                    Your current legacy price, flexible grants, purchased
                    balance and promised features remain unchanged unless you
                    voluntarily switch. Leaving a retired plan closes ordinary
                    self-service reentry; support can help correct an accidental
                    change.
                  </T>
                </p>
              </Show>
              <Show when={current().status === "native"}>
                <p role="status" class="text-sm">
                  {current().nativeStore === "google_play" ? (
                    <T>
                      You chose to manage billing through Google Play. Open
                      Ditto on Android or Google Play Subscriptions to make
                      changes to this plan.
                    </T>
                  ) : current().nativeStore === "apple" ? (
                    <T>
                      You chose to manage billing through Apple. Open Ditto on
                      iOS or Apple Subscriptions to make changes to this plan.
                    </T>
                  ) : (
                    <T>
                      You chose to manage billing through your mobile app store.
                      Open Ditto on that device or your app store subscriptions
                      to make changes to this plan.
                    </T>
                  )}
                </p>
              </Show>
              <Show when={current().pendingChange}>
                {(pending) => (
                  <p role="status" class="text-sm">
                    <T>
                      Scheduled change: <Var>{pending().planKey}</Var> with{" "}
                      <Var>{pending().paidSeats}</Var> seats at{" "}
                      <Var>{date(pending().effectiveAt)}</Var>.
                    </T>
                  </p>
                )}
              </Show>
            </>
          )}
        </Show>
        <Show
          when={catalog()}
          fallback={
            // Hold the cards' place, so the credits section below does not
            // jump off the screen when they arrive.
            <Show
              when={
                !props.companyId &&
                (plansQuery.isLoading || plansQuery.isSuccess)
              }
            >
              <div
                class="grid grid-cols-1 gap-3 pt-12 sm:grid-cols-3"
                aria-hidden="true"
              >
                <For each={["free", "solo", "pro"]}>
                  {() => <Skeleton class="h-50 rounded-xl" />}
                </For>
              </div>
            </Show>
          }
        >
          {(plans) => (
            <>
              <Show when={!plans().enabled}>
                <p role="status" class="text-sm">
                  <T>
                    The new plans are being prepared. This comparison does not
                    change your current subscription or activate new allowances.
                  </T>
                </p>
              </Show>
              <Show when={manager() && !isNativeManaged()}>
                <Show
                  when={props.companyId && !resources.snapshot()?.ownerFunded}
                >
                  <p role="status" class="text-sm">
                    <T>
                      Start Pro from your personal billing, then authorize this
                      org to use your shared usage. An unbound org cannot
                      purchase a separate wallet subscription.
                    </T>
                  </p>
                </Show>
                <Show
                  when={
                    resources.snapshot()?.wallet.paymentHold ||
                    needsPaymentReconciliation()
                  }
                >
                  <p role="alert">
                    <T>
                      A refunded or disputed payment needs reconciliation before
                      new paid work or plan purchases. Existing data remains
                      available for reading, export and deletion. You can still
                      manage or cancel existing subscriptions through billing
                      management.
                    </T>
                  </p>
                </Show>
                <Show
                  when={
                    needsBillingDetails() ||
                    fundingUnavailable() ||
                    needsPaymentReconciliation()
                  }
                >
                  <Button
                    variant="outline"
                    disabled={busy()}
                    onClick={retryBilling}
                  >
                    <T>Try again</T>
                  </Button>
                </Show>
                <Show
                  when={
                    needsBillingDetails() &&
                    (!hostedSubscriptions() ||
                      fundingRecoveryIntent() === "deposit")
                  }
                >
                  <p role="status">
                    <T>
                      Save your billing address and supported payment method
                      with Stripe, then return to review the subscription. This
                      does not enable automatic top-ups.
                    </T>
                  </p>
                  <Button disabled={busy()} onClick={prepareFunding}>
                    <T>Prepare billing details</T>
                  </Button>
                </Show>
                <Show when={fundingUnavailable()}>
                  <p role="alert">
                    <T>
                      Subscription purchases are paused because payment and tax
                      policy could not be verified. Your current subscription
                      remains unchanged.
                    </T>
                  </p>
                </Show>
                <Show when={guidedSelection()}>
                  <h4 class="mt-5 mb-2 font-medium">
                    <T>Choose a plan</T>
                  </h4>
                  <div
                    class="grid grid-cols-1 gap-3 sm:grid-cols-3"
                    role="radiogroup"
                    aria-label={t(msg("Choose a Ditto plan"))}
                  >
                    <For
                      each={plans().plans.filter(
                        (plan) =>
                          plan.purchaseType === "deposit" ||
                          ["solo", "pro"].includes(plan.planKey)
                      )}
                    >
                      {(plan, index) => {
                        const currentId = createUniqueId()
                        const priceId = createUniqueId()
                        const usageId = createUniqueId()
                        const detailsId = createUniqueId()
                        const deposit = () => plan.purchaseType === "deposit"
                        const displayName = () =>
                          deposit() ? paygTierName() : plan.name
                        const depositCreditUnits = () =>
                          plan.depositAmountCents === undefined
                            ? undefined
                            : Math.round(
                                (plan.depositAmountCents / 100) *
                                  plans().creditUnitsPerUSD
                              )
                        const isCurrent = () => {
                          if (
                            subscription()?.legacy ||
                            resources.snapshot()?.status === "legacy"
                          )
                            return false
                          const currentKey =
                            resources.snapshot()?.planKey ||
                            subscription()?.planKey
                          if (deposit())
                            return (
                              currentKey === "free" || currentKey === "payg"
                            )
                          return currentKey === plan.planKey
                        }
                        const lastReviewed = () =>
                          hasReviewedPlan() &&
                          reviewingPlan() &&
                          (deposit()
                            ? flexSelected()
                            : !flexSelected() && planKey() === plan.planKey)
                        return (
                          <button
                            type="button"
                            disabled={busy()}
                            aria-label={displayName()}
                            aria-describedby={[
                              isCurrent() && currentId,
                              priceId,
                              usageId,
                              detailsId,
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            role="radio"
                            aria-checked={lastReviewed() ? "true" : "false"}
                            tabindex={
                              lastReviewed() ||
                              ((!hasReviewedPlan() || !reviewingPlan()) &&
                                index() === 0)
                                ? 0
                                : -1
                            }
                            onKeyDown={(event) => {
                              const step =
                                event.key === "ArrowRight" ||
                                event.key === "ArrowDown"
                                  ? 1
                                  : event.key === "ArrowLeft" ||
                                      event.key === "ArrowUp"
                                    ? -1
                                    : 0
                              if (
                                !step &&
                                event.key !== "Home" &&
                                event.key !== "End"
                              )
                                return
                              event.preventDefault()
                              if (busy()) return
                              const options = Array.from(
                                event.currentTarget
                                  .closest('[role="radiogroup"]')!
                                  .querySelectorAll<HTMLButtonElement>(
                                    '[role="radio"]'
                                  )
                              )
                              const current = options.indexOf(
                                event.currentTarget
                              )
                              const next =
                                event.key === "Home"
                                  ? 0
                                  : event.key === "End"
                                    ? options.length - 1
                                    : (current + step + options.length) %
                                      options.length
                              const option = options[next]
                              if (!option || option.disabled) return
                              option.focus()
                              option.click()
                            }}
                            class={[
                              "flex min-h-32 min-w-0 cursor-pointer flex-col items-start gap-2 rounded-xl border border-border bg-secondary/40 p-3.5 text-left transition-colors hover:border-foreground/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-4",
                              {
                                "border-foreground bg-muted/45 ring-1 ring-foreground":
                                  lastReviewed(),
                              },
                            ]}
                            onClick={() => {
                              if (lastReviewed()) return
                              const changingPlan = planKey() !== plan.planKey
                              resetPlanReview()
                              try {
                                sessionStorage.removeItem(
                                  `ditto.billingSelection:${identity}`
                                )
                              } catch {
                                /* Billing remains authoritative if optional storage is unavailable. */
                              }
                              setFundingRecoveryIntent(
                                deposit() ? "deposit" : "subscription"
                              )
                              setFlexSelected(deposit())
                              if (!deposit() && changingPlan) {
                                setPlanKey(plan.planKey)
                                setSeats(String(plan.minimumSeats))
                              }
                              setReviewingPlan(true)
                              setHasReviewedPlan(true)
                            }}
                          >
                            <div class="flex w-full items-center justify-between gap-2">
                              <strong class="min-w-0 text-base">
                                {displayName()}
                              </strong>
                              <Show when={isCurrent()}>
                                <span class="shrink-0 rounded-full border border-border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-foreground">
                                  <T>Current</T>
                                </span>
                                <span id={currentId} hidden>
                                  <T>Current plan</T>
                                </span>
                              </Show>
                            </div>
                            <span
                              id={priceId}
                              class="text-lg font-semibold tracking-tight tabular-nums sm:text-xl"
                            >
                              {planPrice(
                                deposit() ? 0 : plan.monthlyAmountCents
                              )}
                              <span class="ml-1 text-xs font-normal text-muted-foreground">
                                <T>/ month</T>
                              </span>
                            </span>
                            <span
                              id={usageId}
                              class="text-xs font-semibold text-foreground tabular-nums"
                            >
                              {deposit()
                                ? plan.depositAmountCents === undefined
                                  ? t(msg("Start free · add credits anytime"))
                                  : t(
                                      msg(
                                        "Start free · Optional {{credits}} starter pack ({{amount}})"
                                      ),
                                      {
                                        credits:
                                          formatCreditAmount(
                                            depositCreditUnits()
                                          ),
                                        amount: planPrice(
                                          plan.depositAmountCents
                                        ),
                                      }
                                    )
                                : includedUsage(plan, plans().plans, t)}
                            </span>
                            <span
                              id={detailsId}
                              class="text-xs text-muted-foreground"
                            >
                              {deposit()
                                ? t(
                                    msg(
                                      "Slack, Telegram and one review at a time are included for free."
                                    )
                                  )
                                : plan.planKey === "pro"
                                  ? (plan.includedSeats ?? 1) > 1
                                    ? t(
                                        msg(
                                          "{{seats}} seats included (extra seats {{price}}/mo each). Custom domains & manual models."
                                        ),
                                        {
                                          seats: plan.includedSeats ?? 1,
                                          price: planPrice(
                                            plan.additionalSeatAmountCents ?? 0
                                          ),
                                        }
                                      )
                                    : t(
                                        msg(
                                          "Custom domains, manual models & team seat options."
                                        )
                                      )
                                  : t(
                                      msg(
                                        "Parallel reviews, remote control and higher limits."
                                      )
                                    )}
                            </span>
                            <span class="mt-auto pt-1 whitespace-nowrap text-xs font-medium">
                              <Show
                                when={lastReviewed()}
                                fallback={
                                  isCurrent()
                                    ? t(msg("Manage"))
                                    : t(msg("Choose"))
                                }
                              >
                                <T>Selected</T>
                              </Show>
                            </span>
                          </button>
                        )
                      }}
                    </For>
                  </div>
                </Show>
                <span class="sr-only" role="status">
                  <Show when={guidedSelection() && reviewingPlan()}>
                    {t(msg("Review {{plan}}"), {
                      plan:
                        (flexSelected() ? paygTierName() : target()?.name) ??
                        "",
                    })}
                  </Show>
                </span>
                <Show when={guidedSelection() && reviewingPlan()}>
                  <div class="flex items-center justify-between gap-2 border-t pt-4">
                    <h4
                      class="text-sm font-semibold scroll-mt-16"
                      ref={(heading) => {
                        if (!revealRestoredReview) return
                        revealRestoredReview = false
                        requestAnimationFrame(() => {
                          if (heading.isConnected)
                            heading.scrollIntoView?.({ block: "start" })
                        })
                      }}
                    >
                      <T>
                        Review{" "}
                        <Var>
                          {flexSelected() ? paygTierName() : target()?.name}
                        </Var>
                      </T>
                    </h4>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setReviewingPlan(false)
                        resetPlanReview()
                      }}
                    >
                      <T>Close</T>
                    </Button>
                  </div>
                </Show>
                <Show
                  when={guidedSelection() && reviewingPlan() && flexSelected()}
                >
                  <section class="space-y-3">
                    <BillingPriceSummary
                      compact
                      hidePricingLink
                      plan={paygPlan()!}
                      // Pay as you go is an account starter pack; its quote has no seat quantity.
                      seats={1}
                      creditUnitsPerUSD={plans().creditUnitsPerUSD}
                    />
                    <Show when={paygQuery.isError}>
                      <p role="alert">
                        <T>
                          Pay-as-you-go payment eligibility could not be
                          verified.
                        </T>
                      </p>
                      <Button
                        variant="outline"
                        onClick={() => void paygQuery.refetch()}
                      >
                        <T>Refresh eligibility</T>
                      </Button>
                    </Show>
                    <Show
                      when={
                        paygQuery.isSuccess && queryData(paygQuery)?.activated
                      }
                    >
                      <p role="status">
                        <T>
                          Pay as you go is active on your account. Your credits
                          stay in your balance if you later switch to Plus or
                          Pro.
                        </T>
                      </p>
                    </Show>
                    <Show
                      when={
                        paygEligible() &&
                        (!paygQuery.isSuccess ||
                          !queryData(paygQuery)?.activated) &&
                        !paygQuery.isError
                      }
                    >
                      <Show
                        when={
                          paygQuery.isSuccess &&
                          !queryData(paygQuery)?.available
                        }
                      >
                        <p role="status">
                          <T>Pay-as-you-go payments are being prepared.</T>
                        </p>
                      </Show>
                      <Show when={paygQuoteExpired()}>
                        <p role="status">
                          <T>
                            The starter pack preview expired. Preview again to
                            continue.
                          </T>
                        </p>
                      </Show>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setFlexSelected(true)
                          void previewPayg()
                        }}
                        disabled={!paygActionReady()}
                      >
                        <Show
                          when={busy()}
                          fallback={<T>Preview starter pack</T>}
                        >
                          <T>Preparing payment…</T>
                        </Show>
                      </Button>
                      <Show when={paygQuote()}>
                        {(payment) => (
                          <>
                            <p role="status" class="text-sm">
                              <T>
                                Starter pack:{" "}
                                <Var>{money(payment().depositAmountCents)}</Var>
                                .
                              </T>{" "}
                              <Show
                                when={payment().taxCalculatedAtCheckout}
                                fallback={
                                  <T>
                                    Total with tax:{" "}
                                    <Var>{money(payment().grossCents)}</Var>.
                                  </T>
                                }
                              >
                                <T>Stripe adds any tax on the checkout page.</T>
                              </Show>{" "}
                              {/* Current quotes credit the full deposit; a
                                  quote made before that still shows its fee. */}
                              <Show when={payment().feeReserveCents > 0}>
                                <T>
                                  Payment fee held back:{" "}
                                  <Var>{money(payment().feeReserveCents)}</Var>.
                                </T>{" "}
                              </Show>
                              <T>
                                You get{" "}
                                <Var>
                                  {formatCredits(payment().creditUnits, t)}
                                </Var>
                                . This preview is valid until{" "}
                                <Var>{date(payment().expiresAt)}</Var>.
                              </T>
                            </p>
                            <label class="flex flex-col gap-1 text-sm">
                              <T>Monthly refill cap (USD)</T>
                              <Input
                                type="number"
                                min={paygLimitMinCents() / 100}
                                max="10000"
                                step="0.01"
                                required
                                value={paygMonthlyLimit()}
                                aria-invalid={
                                  paygLimitError() ? "true" : "false"
                                }
                                aria-describedby={
                                  paygLimitError()
                                    ? paygLimitValidationID
                                    : undefined
                                }
                                onInput={(event) => {
                                  setPaygMonthlyLimit(event.currentTarget.value)
                                  setPaygConsent(false)
                                }}
                              />
                            </label>
                            <Show when={paygLimitError()}>
                              {(error) => (
                                <p
                                  id={paygLimitValidationID}
                                  role="alert"
                                  class="text-sm text-destructive"
                                >
                                  {error()}
                                </p>
                              )}
                            </Show>
                            <p class="text-xs text-muted-foreground">
                              <T>
                                Must be at least{" "}
                                <Var>{money(paygLimitMinCents())}</Var> to cover
                                one{" "}
                                <Var>
                                  {formatCredits(
                                    (paygTerms().amountCents / 100) *
                                      plans().creditUnitsPerUSD,
                                    t
                                  )}
                                </Var>{" "}
                                (<Var>{planPrice(paygChargeCents())}</Var>)
                                refill plus tax.
                              </T>
                            </p>
                            <ul class="space-y-1 text-xs text-muted-foreground">
                              <li>
                                <T>
                                  Trigger: refills automatically when your
                                  balance drops below{" "}
                                  <Var>
                                    {formatCredits(
                                      (paygTerms().thresholdCents / 100) *
                                        plans().creditUnitsPerUSD,
                                      t
                                    )}
                                  </Var>
                                  .
                                </T>
                              </li>
                              <li>
                                <T>
                                  Refill size:{" "}
                                  <Var>
                                    {formatCredits(
                                      (paygTerms().amountCents / 100) *
                                        plans().creditUnitsPerUSD,
                                      t
                                    )}
                                  </Var>{" "}
                                  (<Var>{planPrice(paygChargeCents())}</Var>{" "}
                                  plus tax).
                                </T>
                                <Show when={paygTerms().feeCents > 0}>
                                  {" "}
                                  <T>
                                    Each charge includes a{" "}
                                    <Var>{money(paygTerms().feeCents)}</Var>{" "}
                                    processing fee, which adds no credits.
                                  </T>
                                </Show>
                              </li>
                              <li>
                                <T>
                                  Monthly cap: includes fees and tax and resets
                                  on the 1st of each month (UTC). Change or turn
                                  off anytime below.
                                </T>
                              </li>
                            </ul>
                            <label class="flex min-h-11 cursor-pointer items-start gap-2 text-sm">
                              <input
                                type="checkbox"
                                class="mt-1"
                                checked={paygConsent()}
                                onChange={(event) =>
                                  setPaygConsent(event.currentTarget.checked)
                                }
                              />
                              <span>
                                <T>
                                  I authorize the{" "}
                                  <Var>
                                    {planPrice(payment().depositAmountCents)}
                                  </Var>{" "}
                                  starter pack and let Ditto save my card for{" "}
                                  <Var>{planPrice(paygChargeCents())}</Var>{" "}
                                  auto-refills (plus tax) when my balance drops
                                  below{" "}
                                  <Var>
                                    {formatCredits(
                                      (paygTerms().thresholdCents / 100) *
                                        plans().creditUnitsPerUSD,
                                      t
                                    )}
                                  </Var>
                                  , up to my monthly refill cap including fees
                                  and tax.
                                </T>
                              </span>
                            </label>
                            <Button
                              onClick={() => void purchasePayg()}
                              disabled={
                                !purchaseReady() ||
                                !paygConsent() ||
                                !paygLimitCents() ||
                                !paygQuery.isSuccess ||
                                !queryData(paygQuery)?.available
                              }
                            >
                              <T>Continue to Checkout</T>
                            </Button>
                          </>
                        )}
                      </Show>
                    </Show>
                  </section>
                </Show>
                <Show
                  when={
                    !flexSelected() && (!guidedSelection() || reviewingPlan())
                  }
                >
                  <form
                    class="space-y-3"
                    onSubmit={(event) => {
                      event.preventDefault()
                      if (hostedSubscriptions()) void purchase()
                      else if (needsBillingDetails()) void prepareFunding()
                      else if (flexSelected()) void previewPayg()
                      else if (paid() && !quote()) void preview()
                      else void purchase()
                    }}
                  >
                    <Show
                      when={!guidedSelection() && selectablePlans().length > 1}
                    >
                      <label class="block text-sm">
                        <T>New plan</T>
                        <select
                          class="mt-1 w-full rounded-md border bg-background p-2"
                          value={planKey()}
                          onChange={(e) => {
                            const selected = plans().plans.find(
                              (plan) => plan.planKey === e.currentTarget.value
                            )
                            setFundingRecoveryIntent("subscription")
                            setPlanKey(e.currentTarget.value)
                            setSeats(String(selected?.minimumSeats ?? 1))
                            resetQuote()
                          }}
                        >
                          <For each={selectablePlans()}>
                            {(plan) => (
                              <option value={plan.planKey}>{plan.name}</option>
                            )}
                          </For>
                        </select>
                      </label>
                    </Show>
                    <Show when={seatPlan()}>
                      <label class="block text-sm">
                        <T>Total licensed seats</T>
                        <Input
                          type="number"
                          min={target()?.minimumSeats ?? 1}
                          step="1"
                          inputmode="numeric"
                          value={seats()}
                          aria-invalid={invalidSeats() ? "true" : "false"}
                          aria-describedby={
                            invalidSeats() ? seatValidationID : undefined
                          }
                          onInput={(e) => {
                            setSeats(e.currentTarget.value)
                            resetQuote()
                          }}
                        />
                      </label>
                      <Show when={invalidSeats()}>
                        <p
                          role="alert"
                          id={seatValidationID}
                          class="text-sm text-destructive"
                        >
                          <T>
                            Enter at least{" "}
                            <Var>{target()?.minimumSeats ?? 1}</Var> licensed
                            seats.
                          </T>
                        </p>
                      </Show>
                      <p class="text-xs text-muted-foreground">
                        <Show
                          when={weeklyLimitsOn()}
                          fallback={
                            <T>
                              <Var>{target()?.includedSeats ?? 1}</Var> seats
                              are included. Each additional seat costs{" "}
                              <Var>
                                {money(
                                  target()?.additionalSeatAmountCents ?? 0
                                )}
                              </Var>{" "}
                              per month and adds{" "}
                              <Var>
                                {formatCredits(
                                  target()?.additionalSeatCreditUnits ?? 0,
                                  t
                                )}
                              </Var>{" "}
                              of shared monthly allowance. Replacing a member
                              does not replenish credits.
                            </T>
                          }
                        >
                          <T>
                            <Var>{target()?.includedSeats ?? 1}</Var> seats are
                            included. Each additional seat costs{" "}
                            <Var>
                              {money(target()?.additionalSeatAmountCents ?? 0)}
                            </Var>{" "}
                            per month and adds to your shared weekly usage.
                            Replacing a member does not add more.
                          </T>
                        </Show>
                      </p>
                    </Show>
                    <Show when={change()}>
                      {(next) => (
                        <BillingPriceSummary
                          compact
                          hidePricingLink
                          plan={target()!}
                          plans={plans().plans}
                          seats={next().paidSeats}
                          creditUnitsPerUSD={plans().creditUnitsPerUSD}
                        />
                      )}
                    </Show>
                    <Show when={retainedCanceledPeriod()}>
                      <p role="status" class="text-sm">
                        <T>
                          Your paid period ends on{" "}
                          <Var>
                            {new Date(
                              subscription()!.periodEnd
                            ).toLocaleDateString()}
                          </Var>
                          . Plan changes are unavailable until then; you can
                          still buy credits.
                        </T>
                      </p>
                    </Show>
                    <Show when={overCapacity().length > 0}>
                      <p role="status" class="text-sm">
                        <T>
                          Some current resources exceed the selected capacity:{" "}
                          <Var>
                            {overCapacity()
                              .map((capacity) =>
                                resourceBillingLabel(capacity.resource, t)
                              )
                              .join(", ")}
                          </Var>
                          . Review the migration and grace period before
                          changing; data is not automatically deleted.
                        </T>
                      </p>
                    </Show>
                    <Show when={quoteError()}>
                      <p role="alert" class="text-sm">
                        {quoteError()}
                      </p>
                    </Show>
                    <Show when={!hostedSubscriptions() ? quote() : undefined}>
                      {(quoted) => (
                        <p role="status" class="text-sm">
                          <T>
                            Quoted amount due:{" "}
                            <Var>{money(quoted().amountDueCents)}</Var>.
                            Effective: <Var>{date(quoted().effectiveAt)}</Var>.
                            The quoted change includes applicable tax and
                            proration. Review and confirm within ten minutes; an
                            expired quote requires another preview.
                          </T>
                        </p>
                      )}
                    </Show>
                    <Show
                      when={!hostedSubscriptions() && (!paid() || !!quote())}
                    >
                      <label class="flex min-h-11 cursor-pointer items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          class="mt-1"
                          checked={consent()}
                          onChange={(e) => setConsent(e.currentTarget.checked)}
                        />
                        <span>
                          <T>
                            I have reviewed the price and timing, and authorize
                            this subscription. This change does not enable
                            auto-refill.
                          </T>
                        </span>
                      </label>
                    </Show>
                    <Button
                      type="submit"
                      disabled={
                        !ready() ||
                        !change() ||
                        (!hostedSubscriptions() &&
                          (!!quote() || !paid()) &&
                          !consent())
                      }
                    >
                      <Show
                        when={hostedSubscriptions()}
                        fallback={
                          <Show
                            when={paid() && !quote()}
                            fallback={
                              <Show
                                when={busy()}
                                fallback={
                                  <Show
                                    when={needsBillingDetails()}
                                    fallback={<T>Confirm and continue</T>}
                                  >
                                    <T>Add billing details and continue</T>
                                  </Show>
                                }
                              >
                                <T>Preparing payment…</T>
                              </Show>
                            }
                          >
                            <T>Preview plan change</T>
                          </Show>
                        }
                      >
                        <Show
                          when={busy()}
                          fallback={<T>Continue to Stripe</T>}
                        >
                          <T>Opening Stripe…</T>
                        </Show>
                      </Show>
                    </Button>
                    <Show when={hostedSubscriptions()}>
                      <p class="text-sm text-muted-foreground">
                        <T>
                          Ditto is billed by Omni Aura. Review your subscription
                          on Stripe. If asked for a Link code, you can choose
                          Pay without Link. Stripe shows any tax, proration and
                          the date your plan changes. Subscribing does not
                          enable automatic top-ups.
                        </T>
                      </p>
                    </Show>
                    <Show
                      when={!hostedSubscriptions() && needsBillingDetails()}
                    >
                      <p role="status" class="text-sm">
                        <T>
                          Stripe needs your billing address and card before
                          checkout. Your selected plan will be kept when you
                          return. Saving a card does not start a subscription or
                          enable auto-top-up.
                        </T>
                      </p>
                    </Show>
                  </form>
                </Show>
              </Show>
              <a
                href="https://heyditto.ai/pricing"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex min-h-11 items-center text-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <T>
                  Compare all plans on our pricing page (opens in a new tab)
                </T>
              </a>
            </>
          )}
        </Show>
        <Show when={props.companyId && subscription()?.planKey === "pro"}>
          <div class="space-y-3 border-t pt-3">
            <h4 class="text-sm font-medium">
              <T>Org member licenses</T>
            </h4>
            <p class="text-sm">
              <T>
                <Var>{subscription()?.assignedSeats ?? 0}</Var> full member
                licenses assigned out of{" "}
                <Var>{subscription()?.paidSeats ?? 0}</Var> total licensed
                seats. Invitations and members without a full license do not
                consume a seat.
              </T>
            </p>
            <Show when={membersQuery.isError}>
              <p role="alert">
                <T>
                  Members could not be loaded. License changes remain disabled.
                </T>
              </p>
            </Show>
            <For each={members()}>
              {(member) => (
                <label class="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={subscription()?.assignedMemberUIDs.includes(
                      member.userUid
                    )}
                    disabled={
                      !ready() ||
                      membersQuery.isError ||
                      subscription()?.fundingOwnerUID === member.userUid ||
                      (!subscription()?.assignedMemberUIDs.includes(
                        member.userUid
                      ) &&
                        (subscription()?.assignedSeats ?? 0) >=
                          (subscription()?.paidSeats ?? 0))
                    }
                    onChange={(event) => {
                      const assigned = event.currentTarget.checked
                      // Display the confirmed assignment until the server accepts it.
                      event.currentTarget.checked =
                        subscription()?.assignedMemberUIDs.includes(
                          member.userUid
                        ) ?? false
                      void toggleSeat(member, assigned)
                    }}
                  />
                  <span>{member.name || member.email || member.userUid}</span>
                </label>
              )}
            </For>
          </div>
        </Show>
      </div>
    </SettingsGroup>
  )
}

const ResourcePlanCard: Component<{
  companyId?: string
  canManage?: boolean
  onCatalogReady?: (enabled: boolean) => void
}> = (props) => (
  <Show when={!isNativePlatform()}>
    <WebResourcePlanCard {...props} />
  </Show>
)
export default ResourcePlanCard
