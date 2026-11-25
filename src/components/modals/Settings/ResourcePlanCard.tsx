import { deepData, queryData } from "@/lib/queryData"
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
import { Input } from "@/components/ui/input"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { useCompanyMembers } from "@/hooks/useCompanies"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { isNativePlatform } from "@/lib/platform"
import { getErrorCode, hasErrorStatus } from "@/types/errors"
import { displayedCapacity, resourceBillingLabel } from "./ResourceUsageCard"
import BillingPriceSummary from "./BillingPriceSummary"

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`
// Whole dollars where exact, as heyditto.ai/pricing writes them ($19, not $19.00).
const planPrice = (cents: number) =>
  cents % 100 === 0 ? `$${cents / 100}` : money(cents)
// 1_000_000_000 → "1B", the way heyditto.ai/pricing names credits.
const compactCredits = (units: number) =>
  new Intl.NumberFormat("en-US", { notation: "compact" }).format(units)
// The refill terms a Flex deposit authorizes. Checkout sends exactly these, so
// the consent text must read them rather than repeat the numbers.
const PAYG_REFILL_CENTS = 2500
const PAYG_REFILL_BELOW_CENTS = 200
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
  const plansQuery = useQuery(() => ({
    queryKey: ["resourceBillingPlans"],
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
  const paygLimitCents = () => {
    const limit = Number(paygMonthlyLimit())
    const cents = Math.round(limit * 100)
    return Number.isFinite(limit) &&
      Math.abs(limit * 100 - cents) < 0.000001 &&
      cents >= (paygQuote()?.minimumAutoTopupBudgetCents ?? 3250) &&
      cents <= 1000000
      ? cents
      : 0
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
  let identity = ""
  let subscriptionInitialized = false
  let selectionRestored = false
  createEffect(
    () => ({
      next: `${user()?.uid ?? ""}:${props.companyId ?? "personal"}`,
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
        setPlanKey(planChoices(companyId)[0]!)
        setSeats("1")
        setFlexSelected(false)
        setReviewingPlan(false)
        setHasReviewedPlan(false)
        setPendingRestoredFlex(undefined)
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
  // Free and Flex are one choice, as on heyditto.ai/pricing: Free becomes Flex
  // pay as you go after the first deposit (the server moves the payer from
  // free to payg). Plan keys stay separate in the API; the card says Free and
  // its review says Flex, the website's names for the two.
  const freeTierName = () => t(msg("Free"))
  const flexName = () => t(msg("Flex pay as you go"))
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
  const ready = () =>
    purchaseReady() && !retainedCanceledPeriod() && !isNativeManaged()
  const retainedCanceledPeriod = () =>
    subscription()?.status === "canceled" &&
    Date.parse(subscription()!.periodEnd) > Date.now()
  const paid = () =>
    !!subscription() &&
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
      const session = await startPaygCheckout(authorizedQuote.quoteId, {
        consent: true,
        amountCents: PAYG_REFILL_CENTS,
        thresholdCents: PAYG_REFILL_BELOW_CENTS,
        monthlyBudgetCents: paygLimitCents(),
      })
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
      title={<T>Plans and licenses</T>}
      description={
        <T>
          Start free, then pay as you go with Flex or choose a monthly plan. You
          review the price before paying.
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
                        {resources.snapshot()?.planName || current().planKey}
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
                        when={current().price.available !== false}
                        fallback={
                          <Show
                            when={current().status === "native"}
                            fallback={<T>Price unavailable</T>}
                          >
                            <T>Managed through Apple</T>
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
                  <T>
                    You chose to manage billing through Apple. Open Ditto on iOS
                    or Apple Subscriptions to make changes to this plan.
                  </T>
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
        <Show when={catalog()}>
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
                      org to use your shared credits. An unbound org cannot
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
                  <h4 class="font-medium">
                    <T>Choose a plan</T>
                  </h4>
                  <div
                    class="grid grid-cols-3 gap-2 sm:gap-3"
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
                        const deposit = () => plan.purchaseType === "deposit"
                        const lastReviewed = () =>
                          hasReviewedPlan() &&
                          (deposit()
                            ? flexSelected()
                            : !flexSelected() && planKey() === plan.planKey)
                        return (
                          <button
                            type="button"
                            disabled={busy()}
                            aria-label={t(msg("Choose {{plan}}"), {
                              plan: deposit() ? freeTierName() : plan.name,
                            })}
                            role="radio"
                            aria-checked={lastReviewed() ? "true" : "false"}
                            tabindex={
                              lastReviewed() ||
                              (!hasReviewedPlan() && index() === 0)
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
                              "flex cursor-pointer min-h-32 min-w-0 flex-col items-start gap-2 rounded-xl border border-foreground/50 bg-secondary p-1.5 text-left transition-colors hover:border-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-4",
                              {
                                "border-foreground bg-muted/30": lastReviewed(),
                              },
                            ]}
                            onClick={() => {
                              const changingPlan = planKey() !== plan.planKey
                              if (lastReviewed()) return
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
                            <strong class="text-base">
                              {deposit() ? freeTierName() : plan.name}
                            </strong>
                            <span class="text-base font-semibold tracking-tight sm:text-xl">
                              {planPrice(
                                deposit() ? 0 : plan.monthlyAmountCents
                              )}
                              <span class="block whitespace-nowrap text-xs font-normal text-muted-foreground">
                                {deposit()
                                  ? t(msg("to start"))
                                  : t(msg("/ month"))}
                              </span>
                            </span>
                            <span class="hidden text-xs text-muted-foreground sm:block">
                              {deposit()
                                ? plan.depositAmountCents === undefined
                                  ? t(msg("Optional Flex: pay as you go"))
                                  : t(
                                      msg(
                                        "Optional Flex: pay as you go after a {{amount}} deposit"
                                      ),
                                      {
                                        amount: planPrice(
                                          plan.depositAmountCents
                                        ),
                                      }
                                    )
                                : t(
                                    msg(
                                      "Includes {{amount}} of usage each month"
                                    ),
                                    {
                                      amount: planPrice(
                                        (plan.resources.find(
                                          (resource) =>
                                            resource.resource === "inference" &&
                                            resource.quantityUnit ===
                                              "credit_unit"
                                        )?.included ?? 0) /
                                          (plans().creditUnitsPerUSD / 100)
                                      ),
                                    }
                                  )}
                            </span>
                            <Show when={(plan.includedSeats ?? 1) > 1}>
                              <span class="hidden text-xs text-muted-foreground sm:block">
                                {t(
                                  msg(
                                    "{{seats}} seats included, extra seats {{price}} / month"
                                  ),
                                  {
                                    seats: plan.includedSeats ?? 1,
                                    price: planPrice(
                                      plan.additionalSeatAmountCents ?? 0
                                    ),
                                  }
                                )}
                              </span>
                            </Show>
                            <span class="mt-auto whitespace-nowrap text-xs font-medium">
                              <Show
                                when={lastReviewed()}
                                fallback={t(msg("Choose"))}
                              >
                                <T>Selected</T>
                              </Show>
                            </span>
                          </button>
                        )
                      }}
                    </For>
                  </div>
                  <p class="text-xs text-muted-foreground">
                    <T>
                      Usage is paid with credits:{" "}
                      <Var>{compactCredits(plans().creditUnitsPerUSD)}</Var>{" "}
                      credits = $1 of usage, so amounts here are shown in
                      dollars.
                    </T>
                  </p>
                </Show>
                <span class="sr-only" role="status">
                  <Show when={guidedSelection() && reviewingPlan()}>
                    {t(msg("Review {{plan}}"), {
                      plan:
                        (flexSelected() ? flexName() : target()?.name) ?? "",
                    })}
                  </Show>
                </span>
                <Show when={guidedSelection() && reviewingPlan()}>
                  <h4 class="border-t pt-4 text-sm font-medium">
                    <T>
                      Review{" "}
                      <Var>{flexSelected() ? flexName() : target()?.name}</Var>
                    </T>
                  </h4>
                </Show>
                <Show
                  when={guidedSelection() && reviewingPlan() && flexSelected()}
                >
                  <section class="space-y-3">
                    <BillingPriceSummary
                      compact
                      plan={paygPlan()!}
                      // Flex is an account deposit; its quote has no licensed-seat quantity.
                      seats={1}
                      creditUnitsPerUSD={plans().creditUnitsPerUSD}
                    />
                    <Show when={paygQuery.isError}>
                      <p role="alert">
                        <T>Flex payment eligibility could not be verified.</T>
                      </p>
                      <Button
                        variant="outline"
                        onClick={() => void paygQuery.refetch()}
                      >
                        <T>Refresh Flex eligibility</T>
                      </Button>
                    </Show>
                    <Show
                      when={
                        paygQuery.isSuccess && queryData(paygQuery)?.activated
                      }
                    >
                      <p role="status">
                        <T>
                          Flex is active on your account. Your credits stay in
                          your balance if you later choose Plus or Pro.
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
                          <T>Flex payments are being prepared.</T>
                        </p>
                      </Show>
                      <Show when={paygQuoteExpired()}>
                        <p role="status">
                          <T>
                            The deposit preview expired. Preview the deposit
                            again.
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
                          fallback={<T>Preview Flex deposit</T>}
                        >
                          <T>Preparing payment…</T>
                        </Show>
                      </Button>
                      <Show when={paygQuote()}>
                        {(payment) => (
                          <>
                            <p role="status" class="text-sm">
                              <T>
                                Deposit:{" "}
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
                                  {money(
                                    payment().creditUnits /
                                      (plans().creditUnitsPerUSD / 100)
                                  )}
                                </Var>{" "}
                                of usage credits. This preview is valid until{" "}
                                <Var>{date(payment().expiresAt)}</Var>.
                              </T>
                            </p>
                            <label class="flex flex-col gap-1 text-sm">
                              <T>Monthly limit for automatic refills (USD)</T>
                              <input
                                type="number"
                                min={
                                  (paygQuote()?.minimumAutoTopupBudgetCents ??
                                    3250) / 100
                                }
                                max="10000"
                                step="0.01"
                                required
                                value={paygMonthlyLimit()}
                                onInput={(event) => {
                                  setPaygMonthlyLimit(event.currentTarget.value)
                                  setPaygConsent(false)
                                }}
                                class="h-11 rounded-md border bg-background px-3"
                              />
                            </label>
                            <p class="text-sm text-muted-foreground">
                              <T>
                                The limit must be at least{" "}
                                <Var>
                                  {money(
                                    payment().minimumAutoTopupBudgetCents ??
                                      3250
                                  )}
                                </Var>
                                , enough for one{" "}
                                <Var>{planPrice(PAYG_REFILL_CENTS)}</Var> refill
                                plus tax.
                              </T>
                            </p>
                            <p class="text-sm">
                              <T>
                                After the{" "}
                                <Var>
                                  {planPrice(payment().depositAmountCents)}
                                </Var>{" "}
                                deposit, Ditto refills your credits
                                automatically: when your balance drops below{" "}
                                <Var>{planPrice(PAYG_REFILL_BELOW_CENTS)}</Var>,
                                it charges your card{" "}
                                <Var>{planPrice(PAYG_REFILL_CENTS)}</Var> plus
                                any tax and adds{" "}
                                <Var>{planPrice(PAYG_REFILL_CENTS)}</Var> of
                                credits. Tax never adds credits but counts
                                toward your monthly limit: a refill runs only if
                                its full charge fits in what is left of the
                                limit for this calendar month (UTC). You can
                                change the limit or turn refills off in Plans &
                                usage.
                              </T>
                            </p>
                            <label class="flex items-start gap-2 text-sm">
                              <input
                                type="checkbox"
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
                                  deposit and let Ditto save my card for{" "}
                                  <Var>{planPrice(PAYG_REFILL_CENTS)}</Var>{" "}
                                  automatic refills when my balance drops below{" "}
                                  <Var>
                                    {planPrice(PAYG_REFILL_BELOW_CENTS)}
                                  </Var>
                                  , up to my monthly limit including tax.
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
                              <T>Continue to Flex Checkout</T>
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
                        <T>
                          <Var>{target()?.includedSeats ?? 1}</Var> seats are
                          included. Each additional seat costs{" "}
                          <Var>
                            {money(target()?.additionalSeatAmountCents ?? 0)}
                          </Var>{" "}
                          per month and adds{" "}
                          <Var>
                            {money(
                              ((target()?.additionalSeatCreditUnits ?? 0) /
                                (catalog()?.creditUnitsPerUSD ?? 1)) *
                                100
                            )}
                          </Var>{" "}
                          of shared usage. Replacing a member does not replenish
                          credits.
                        </T>
                      </p>
                    </Show>
                    <Show when={change()}>
                      {(next) => (
                        <BillingPriceSummary
                          compact
                          plan={target()!}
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
                      <label class="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={consent()}
                          onChange={(e) => setConsent(e.currentTarget.checked)}
                        />
                        <span>
                          <T>
                            I have reviewed the price and timing, and authorize
                            this subscription. This change does not enable
                            auto-top-up.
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
                          Review and confirm your subscription on Stripe, where
                          you can enter your billing details. Stripe shows any
                          tax, proration and the date your plan changes.
                          Subscribing does not enable automatic top-ups.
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
