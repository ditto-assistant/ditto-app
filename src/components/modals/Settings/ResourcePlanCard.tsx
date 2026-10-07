import { useQuery } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  on,
  Show,
} from "solid-js"
import {
  allowanceQuantity,
  billedSeatQuantity,
  type BillingPlans,
  capacityQuantity,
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
  assignBusinessSeat,
  confirmSpaceAddon,
  confirmSubscriptionChange,
  getResourceSubscription,
  previewResourceCheckout,
  previewSpaceAddon,
  previewSubscriptionChange,
  type ResourceSubscription,
  type SpaceAddonQuote,
  startResourceCheckout,
  type SubscriptionChange,
  type SubscriptionChangeQuote,
} from "@/api/resourceSubscriptions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { V2SettingsGroup } from "@/components/v2/V2SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { useCompanyMembers } from "@/hooks/useCompanies"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { isNativePlatform } from "@/lib/platform"
import { getErrorCode, hasErrorStatus } from "@/types/errors"
import { resourceBillingLabel } from "./ResourceUsageCard"
import BillingPriceSummary from "./BillingPriceSummary"

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`
const date = (value: string) => (value ? new Date(value).toLocaleString() : "")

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
  const [planKey, setPlanKey] = createSignal(
    props.companyId ? "business" : "solo"
  )
  const [seats, setSeats] = createSignal("1")
  const [interval, setInterval] = createSignal<"month" | "year">("month")
  const [effective, setEffective] = createSignal<"renewal" | "immediate">(
    "renewal"
  )
  const [quote, setQuote] = createSignal<SubscriptionChangeQuote>()
  const [consent, setConsent] = createSignal(false)
  const [paygConsent, setPaygConsent] = createSignal(false)
  const [paygQuote, setPaygQuote] = createSignal<PaygQuote>()
  const [paygQuoteExpired, setPaygQuoteExpired] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [needsBillingDetails, setNeedsBillingDetails] = createSignal(false)
  const [fundingUnavailable, setFundingUnavailable] = createSignal(false)
  const [fundingRecoveryIntent, setFundingRecoveryIntent] = createSignal<
    "subscription" | "deposit"
  >("subscription")
  const [needsPaymentReconciliation, setNeedsPaymentReconciliation] =
    createSignal(false)
  const [spaceQuantity, setSpaceQuantity] = createSignal("0")
  const [spaceQuote, setSpaceQuote] = createSignal<SpaceAddonQuote>()
  const [spaceConsent, setSpaceConsent] = createSignal(false)
  const [flexSelected, setFlexSelected] = createSignal(false)
  let flexSection: HTMLElement | undefined
  let subscriptionForm: HTMLFormElement | undefined
  let identity = ""
  let subscriptionInitialized = false
  let selectionRestored = false
  createEffect(() => {
    const next = `${user()?.uid ?? ""}:${props.companyId ?? "personal"}`
    if (next !== identity) {
      identity = next
      setSubscription(undefined)
      setMembers([])
      setQuote(undefined)
      setConsent(false)
      setPaygConsent(false)
      setPaygQuote(undefined)
      setPaygQuoteExpired(false)
      setBusy(false)
      setNeedsBillingDetails(false)
      setFundingUnavailable(false)
      setFundingRecoveryIntent("subscription")
      setNeedsPaymentReconciliation(false)
      setSpaceQuote(undefined)
      setSpaceConsent(false)
      setSpaceQuantity("0")
      subscriptionInitialized = false
      selectionRestored = false
      setPlanKey(props.companyId ? "business" : "solo")
      setSeats("1")
      setInterval("month")
      setEffective("renewal")
      setFlexSelected(false)
      try {
        const saved = JSON.parse(
          sessionStorage.getItem(`ditto.billingSelection:${next}`) ?? "null"
        )
        if (
          saved &&
          Number.isFinite(saved.savedAt) &&
          Date.now() - saved.savedAt >= 0 &&
          Date.now() - saved.savedAt < 3_600_000 &&
          ["solo", "pro", "business"].includes(saved.planKey) &&
          /^\d+$/.test(saved.seats)
        ) {
          setPlanKey(saved.planKey)
          setSeats(saved.seats)
          setFlexSelected(saved.flex === true)
          selectionRestored = true
        }
      } catch {
        /* A stored selection is optional; authoritative billing stays on the server. */
      }
    }
  })
  createEffect(() => {
    if (plansQuery.isSuccess && plansQuery.data) {
      setCatalog(plansQuery.data)
      props.onCatalogReady?.(plansQuery.data.enabled)
    }
  })
  createEffect(() => {
    if (
      hasErrorStatus(subscriptionQuery.error, 401) ||
      hasErrorStatus(subscriptionQuery.error, 403)
    )
      setSubscription(undefined)
    else if (subscriptionQuery.isSuccess && subscriptionQuery.data) {
      const current = subscriptionQuery.data
      setSubscription(current)
      if (!subscriptionInitialized) {
        subscriptionInitialized = true
        if (current.price.interval) setInterval(current.price.interval)
        if (
          !selectionRestored &&
          ["solo", "pro", "business"].includes(current.planKey)
        )
          setPlanKey(current.planKey)
        if (!selectionRestored && current.paidSeats > 0)
          setSeats(
            String(Math.max(current.paidSeats, target()?.minimumSeats ?? 1))
          )
        setSpaceQuantity(String(current.extraSpaceSlots ?? 0))
      }
    }
  })
  createEffect(() => {
    if (
      hasErrorStatus(membersQuery.error, 401) ||
      hasErrorStatus(membersQuery.error, 403)
    )
      setMembers([])
    else if (membersQuery.isSuccess && membersQuery.data)
      setMembers(
        membersQuery.data.members.filter((member) => member.status === "active")
      )
  })
  const target = createMemo(() =>
    catalog()?.plans.find((plan) => plan.planKey === planKey())
  )
  const flexible = () => catalog()?.billingModel === "flexible_credits"
  const paygPlan = () =>
    catalog()?.plans.find((plan) => plan.purchaseType === "deposit")
  const paygQuery = useQuery(() => ({
    queryKey: ["paygBilling", user()?.uid],
    queryFn: getPayg,
    retry: false,
    staleTime: 15_000,
    enabled: !!user()?.uid && !props.companyId && !!paygPlan(),
  }))
  const seatPlan = () =>
    !!target()?.perSeat || (target()?.includedSeats ?? 1) > 1
  createEffect(() => {
    if (flexible() && interval() !== "month") setInterval("month")
  })
  createEffect(
    on(
      () => target()?.minimumSeats,
      (minimum) => {
        const count = billedSeatQuantity(seats())
        if (minimum && count !== null && count < minimum)
          setSeats(String(minimum))
      }
    )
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
    !(props.companyId && flexible() && !resources.snapshot()?.ownerFunded) &&
    manager() &&
    !busy() &&
    !plansQuery.isError &&
    !subscriptionQuery.isError &&
    !fundingUnavailable() &&
    !needsPaymentReconciliation() &&
    !resources.snapshot()?.wallet.paymentHold
  const ready = () => purchaseReady() && !retainedCanceledPeriod()
  const retainedCanceledPeriod = () =>
    subscription()?.status === "canceled" &&
    Date.parse(subscription()!.periodEnd) > Date.now()
  const paid = () =>
    !!subscription() &&
    (retainedCanceledPeriod() ||
      !["free", "canceled", "unavailable", "none"].includes(
        subscription()!.status
      ))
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
  const paygActionReady = () =>
    purchaseReady() &&
    paygEligible() &&
    paygQuery.isSuccess &&
    paygQuery.data.available &&
    !paygQuery.data.activated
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
      if (code === "billing_details_required") {
        setNeedsBillingDetails(true)
        await prepareFunding()
      } else if (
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
    if (!paygActionReady() || !paygConsent() || !paygQuote()) return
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
      const session = await startPaygCheckout(authorizedQuote.quoteId)
      if (owner === identity) {
        if (import.meta.env.VITE_SIMULATOR) {
          const { showDemoHandoff } = await import("@/simulator/demoHandoff")
          if (owner === identity) showDemoHandoff()
          return
        }
        window.location.assign(session.url)
      }
    } catch (error) {
      if (owner !== identity) return
      const code = getErrorCode(error)
      if (code === "billing_details_required") {
        setNeedsBillingDetails(true)
        await prepareFunding()
      } else if (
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
    const count = seatPlan() ? billedSeatQuantity(seats()) : 1
    return next && count && count >= next.minimumSeats
      ? {
          planKey: next.planKey,
          paidSeats: count,
          interval: interval(),
          effective: effective(),
        }
      : undefined
  }
  const resetQuote = () => {
    setQuote(undefined)
    setConsent(false)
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
      if (owner === identity) {
        setEffective(result.effective)
        setQuote(result)
      }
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
    if (!next || !ready() || !consent()) return
    const owner = identity
    setFundingRecoveryIntent("subscription")
    setBusy(true)
    try {
      if (!paid()) {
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
        if (getErrorCode(error) === "billing_details_required") {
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
  const prepareFunding = async () => {
    const owner = identity
    setBusy(true)
    try {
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
        /* Storage restrictions must not prevent billing setup. */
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
          selected.interval !== next.interval ||
          selected.effective !== next.effective
        )
          return
        setEffective(result.effective)
        setQuote(result)
      } else if (depositRecovery) {
        const result = await previewPaygDeposit()
        if (owner !== identity || fundingRecoveryIntent() !== "deposit") return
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
  const validSpaceQuantity = () =>
    Number.isSafeInteger(Number(spaceQuantity())) &&
    Number(spaceQuantity()) >= 0 &&
    /^\d+$/.test(spaceQuantity())
  const changeSpaces = async () => {
    if (!ready() || !validSpaceQuantity()) return
    const quantity = Number(spaceQuantity())
    const owner = identity
    setBusy(true)
    try {
      const current = spaceQuote()
      if (
        !current ||
        current.quantity !== quantity ||
        Date.parse(current.expiresAt) <= Date.now()
      ) {
        const result = await previewSpaceAddon(quantity, props.companyId)
        if (owner === identity) {
          setSpaceQuote(result)
          setSpaceConsent(false)
        }
      } else if (spaceConsent()) {
        const result = await confirmSpaceAddon(
          quantity,
          current.quoteId,
          props.companyId
        )
        if (owner !== identity) return
        if (result.url) window.location.assign(result.url)
        else if (result.invoiceUrl) window.location.assign(result.invoiceUrl)
        else {
          setSpaceQuote(undefined)
          setSpaceConsent(false)
          await subscriptionQuery.refetch()
          await resources.query.refetch()
        }
      }
    } catch (error) {
      if (owner === identity) {
        if (getErrorCode(error) === "billing_details_required") {
          setNeedsBillingDetails(true)
          await prepareFunding()
        } else if (getErrorCode(error) === "subscription_payment_hold")
          setNeedsPaymentReconciliation(true)
        else if (
          getErrorCode(error) === "funding_policy_unavailable" ||
          getErrorCode(error) === "unsupported_payment_rail"
        )
          setFundingUnavailable(true)
        else
          notifyError(error, t, {
            operation: t(msg("Unable to change extra space slots")),
            where: "Settings › Billing",
          })
      }
    } finally {
      if (owner === identity) setBusy(false)
    }
  }
  const toggleSeat = async (member: CompanyMember, assigned: boolean) => {
    if (!props.companyId || !ready()) return
    const owner = identity
    setBusy(true)
    try {
      await assignBusinessSeat(props.companyId, member.userUid, assigned)
      if (owner === identity) {
        await subscriptionQuery.refetch()
        await resources.query.refetch()
      }
    } catch (error) {
      if (owner === identity)
        notifyError(error, t, {
          operation: t(msg("Unable to update this member's license")),
          where: "Settings › Organization billing",
        })
    } finally {
      if (owner === identity) setBusy(false)
    }
  }
  const rowKeys = createMemo(() =>
    Array.from(
      new Set(
        catalog()?.plans.flatMap((plan) =>
          plan.resources
            .filter(
              (resource) =>
                resource.resource !== "object_storage" &&
                (!flexible() || resource.resource === "inference")
            )
            .map((resource) => resource.resource)
        ) ?? []
      )
    )
  )
  const capacityKeys = createMemo(() =>
    Array.from(
      new Set(
        catalog()?.plans.flatMap((plan) =>
          plan.capacities.map((capacity) => capacity.resource)
        ) ?? []
      )
    )
  )
  const multiplier = (perSeat: boolean) =>
    perSeat ? (billedSeatQuantity(seats()) ?? 1) : 1
  const overCapacity = createMemo(() => {
    const next = target()
    return (resources.snapshot()?.capacities ?? []).filter((current) => {
      const limit = next?.capacities.find(
        (capacity) => capacity.resource === current.resource
      )
      return (
        !!next &&
        !(
          target()?.purchaseType === "deposit" &&
          current.resource === "managed_object_bytes"
        ) &&
        (limit === undefined
          ? current.used + current.reserved > 0
          : limit.limit >= 0 &&
            current.used + current.reserved >
              limit.limit * multiplier(limit.perSeat))
      )
    })
  })
  return (
    <V2SettingsGroup
      title={<T>Plans and licenses</T>}
      description={
        <Show
          when={flexible()}
          fallback={
            <T>
              Compare included resources, concurrent capacities and funded
              feature access. Business resources pool across purchased seats.
            </T>
          }
        >
          <Show
            when={paygPlan()}
            fallback={
              <T>
                One flexible credit allowance covers inference, memory, voice
                and tools. Pro includes an org and four total seats sharing the
                same allowance.
              </T>
            }
          >
            <T>
              Usage spends credits. Subscriptions include a monthly allowance;
              Flex uses wallet credits from a one-time deposit. Pro includes an
              org and four total seats sharing the same allowance.
            </T>
          </Show>
        </Show>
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
              <p class="text-sm font-medium">
                <Show
                  when={current().legacy}
                  fallback={
                    <span>
                      {resources.snapshot()?.planName ?? current().planKey}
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
                      fallback={<T>Price unavailable</T>}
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
                <Show
                  when={
                    current().planKey === "business" ||
                    (current().includedSeats ?? 1) > 1
                  }
                >
                  {" "}
                  ·{" "}
                  <T>
                    <Var>{current().paidSeats}</Var> total licensed seats
                  </T>
                </Show>
              </p>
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
              <Show when={manager()}>
                <Show
                  when={
                    props.companyId &&
                    flexible() &&
                    !resources.snapshot()?.ownerFunded
                  }
                >
                  <p role="status" class="text-sm">
                    <Show
                      when={paygPlan()}
                      fallback={
                        <T>
                          Start Pro or Business from your personal billing, then
                          authorize this org to use your shared credits. An
                          unbound org cannot purchase a separate wallet
                          subscription.
                        </T>
                      }
                    >
                      <T>
                        Start Pro from your personal billing, then authorize
                        this org to use your shared credits. An unbound org
                        cannot purchase a separate wallet subscription.
                      </T>
                    </Show>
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
                    resources.snapshot()?.status === "active" &&
                    !subscription()?.legacy &&
                    !flexible()
                  }
                >
                  <form
                    class="space-y-3 border-t pt-3"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void changeSpaces()
                    }}
                  >
                    <label class="block text-sm">
                      <T>Total extra space slots</T>
                      <Input
                        type="number"
                        min="0"
                        step="1"
                        value={spaceQuantity()}
                        onInput={(event) => {
                          setSpaceQuantity(event.currentTarget.value)
                          setSpaceQuote(undefined)
                          setSpaceConsent(false)
                        }}
                      />
                    </label>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Each extra space is $5 per month plus applicable tax.
                        Additions become available after payment. Reductions
                        take effect at the add-on renewal. Slots do not add
                        memory capacity.
                      </T>
                    </p>
                    <Show when={spaceQuote()}>
                      {(current) => (
                        <>
                          <p>
                            <T>
                              Payment preview:{" "}
                              <Var>{money(current().amountDueCents)}</Var>.
                              Monthly price before tax:{" "}
                              <Var>{money(current().monthlyAmountCents)}</Var>.
                              Effective <Var>{date(current().effectiveAt)}</Var>
                              . Quote expires{" "}
                              <Var>{date(current().expiresAt)}</Var>.
                            </T>
                          </p>
                          <label class="flex items-start gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={spaceConsent()}
                              onChange={(event) =>
                                setSpaceConsent(event.currentTarget.checked)
                              }
                            />
                            <T>
                              I authorize this recurring space add-on change and
                              the displayed payment.
                            </T>
                          </label>
                        </>
                      )}
                    </Show>
                    <Button
                      type="submit"
                      disabled={
                        !ready() ||
                        !validSpaceQuantity() ||
                        (!!spaceQuote() && !spaceConsent())
                      }
                    >
                      <Show
                        when={spaceQuote()}
                        fallback={<T>Preview extra spaces</T>}
                      >
                        <T>Confirm extra spaces</T>
                      </Show>
                    </Button>
                  </form>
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
                <Show when={needsBillingDetails()}>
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
                <Show when={!props.companyId && paygPlan()}>
                  <div
                    class="grid grid-cols-1 gap-3 sm:grid-cols-3"
                    role="group"
                    aria-label={t(msg("Choose a Ditto plan"))}
                  >
                    <For
                      each={plans().plans.filter(
                        (plan) =>
                          plan.purchaseType === "deposit" ||
                          ["solo", "pro"].includes(plan.planKey)
                      )}
                    >
                      {(plan) => {
                        const deposit = () => plan.purchaseType === "deposit"
                        const selected = () =>
                          deposit()
                            ? flexSelected()
                            : !flexSelected() && planKey() === plan.planKey
                        return (
                          <button
                            type="button"
                            disabled={busy()}
                            aria-pressed={selected()}
                            class="flex min-h-44 flex-col items-start gap-2 rounded-2xl border p-4 text-left transition-colors hover:border-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            classList={{
                              "border-foreground bg-muted": selected(),
                            }}
                            onClick={() => {
                              const changingPlan = planKey() !== plan.planKey
                              const changingSelection = deposit()
                                ? !flexSelected()
                                : flexSelected() || changingPlan
                              setFlexSelected(deposit())
                              if (changingSelection) resetQuote()
                              if (deposit())
                                flexSection?.scrollIntoView?.({
                                  block: "nearest",
                                  behavior: "smooth",
                                })
                              else {
                                if (changingPlan) {
                                  setPlanKey(plan.planKey)
                                  setSeats(String(plan.minimumSeats))
                                }
                                queueMicrotask(() =>
                                  subscriptionForm?.scrollIntoView?.({
                                    block: "nearest",
                                    behavior: "smooth",
                                  })
                                )
                              }
                            }}
                          >
                            <strong class="text-base">{plan.name}</strong>
                            <span class="text-xl font-semibold tracking-tight">
                              {deposit() &&
                              plan.depositAmountCents === undefined
                                ? "—"
                                : money(
                                    deposit()
                                      ? plan.depositAmountCents!
                                      : plan.monthlyAmountCents
                                  )}
                              <span class="ml-1 text-xs font-normal text-muted-foreground">
                                {deposit()
                                  ? t(msg("one time"))
                                  : t(msg("/ month"))}
                              </span>
                            </span>
                            <span class="text-xs text-muted-foreground">
                              {deposit()
                                ? t(
                                    msg(
                                      "Pay as you go. No monthly subscription."
                                    )
                                  )
                                : t(
                                    msg(
                                      "{{amount}} of usage credits each month"
                                    ),
                                    {
                                      amount: money(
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
                            <span class="text-xs text-muted-foreground">
                              {deposit()
                                ? t(
                                    msg(
                                      "5 GB storage quota; retention uses credits."
                                    )
                                  )
                                : t(msg("{{amount}} GB included storage"), {
                                    amount:
                                      (plan.includedRetentionBytes ?? 0) /
                                      1_000_000_000,
                                  })}
                            </span>
                            <span class="mt-auto text-xs font-medium">
                              {selected()
                                ? t(msg("Selected"))
                                : t(msg("Choose {{plan}}"), {
                                    plan: plan.name,
                                  })}
                            </span>
                          </button>
                        )
                      }}
                    </For>
                  </div>
                </Show>
                <Show when={!props.companyId && paygPlan()}>
                  <section
                    ref={(element) => {
                      flexSection = element
                    }}
                    class="space-y-3 border-t pt-3"
                  >
                    <h4 class="font-medium">
                      <T>Flex</T>
                    </h4>
                    <BillingPriceSummary
                      plan={paygPlan()!}
                      // Flex is an account deposit; its quote has no licensed-seat quantity.
                      seats={1}
                      creditUnitsPerUSD={plans().creditUnitsPerUSD}
                    />
                    <p class="text-sm">
                      <T>
                        A one-time deposit of{" "}
                        <Var>
                          {paygPlan()?.depositAmountCents === undefined
                            ? "—"
                            : money(paygPlan()!.depositAmountCents!)}
                        </Var>{" "}
                        activates Flex after payment settles. Usage and storage
                        consume credits. There is no recurring subscription to
                        cancel; auto-top-up is optional.
                      </T>
                    </p>
                    <p class="text-sm">
                      <T>
                        Flex starts with a 5 GB storage quota. Retention above
                        the free 1 GB allowance consumes credits each month.
                        Storage beyond the quota is available with funded
                        credits and spending consent; the quota does not include
                        free retention of all 5 GB.
                      </T>
                    </p>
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
                      when={paygQuery.isSuccess && paygQuery.data.activated}
                    >
                      <p role="status">
                        <T>
                          Your Flex deposit is settled. Existing credits remain
                          in your wallet when you choose a subscription.
                        </T>
                      </p>
                    </Show>
                    <Show
                      when={
                        paygEligible() &&
                        (!paygQuery.isSuccess || !paygQuery.data.activated) &&
                        !paygQuery.isError
                      }
                    >
                      <Show
                        when={paygQuery.isSuccess && !paygQuery.data.available}
                      >
                        <p role="status">
                          <T>Flex payments are being prepared.</T>
                        </p>
                      </Show>
                      <Show when={paygQuoteExpired()}>
                        <p role="status">
                          <T>
                            The Flex quote expired. Preview the deposit again.
                          </T>
                        </p>
                      </Show>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setFlexSelected(true)
                          if (needsBillingDetails()) void prepareFunding()
                          else void previewPayg()
                        }}
                        disabled={!paygActionReady()}
                      >
                        <Show
                          when={busy()}
                          fallback={
                            <Show
                              when={needsBillingDetails()}
                              fallback={<T>Preview Flex deposit</T>}
                            >
                              <T>Add billing details and continue</T>
                            </Show>
                          }
                        >
                          <T>Preparing payment…</T>
                        </Show>
                      </Button>
                      <Show when={needsBillingDetails()}>
                        <p role="status" class="text-sm">
                          <T>
                            First, save your billing address and card with
                            Stripe. You will review the $5 deposit and net
                            credits before paying. Auto-top-up stays off.
                          </T>
                        </p>
                      </Show>
                      <Show when={paygQuote()}>
                        {(payment) => (
                          <>
                            <p role="status" class="text-sm">
                              <T>
                                Deposit:{" "}
                                <Var>{money(payment().depositAmountCents)}</Var>
                                . Payment total including tax:{" "}
                                <Var>{money(payment().grossCents)}</Var>.
                                Payment fee reserve:{" "}
                                <Var>{money(payment().feeReserveCents)}</Var>.
                                Net usage credits:{" "}
                                <Var>
                                  {money(
                                    payment().creditUnits /
                                      (plans().creditUnitsPerUSD / 100)
                                  )}
                                </Var>
                                . Quote expires{" "}
                                <Var>{date(payment().expiresAt)}</Var>.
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
                                  I authorize the quoted one-time Flex payment
                                  and accept the disclosed fee reserve and net
                                  usage credits. Auto-top-up remains off unless
                                  I enable it.
                                </T>
                              </span>
                            </label>
                            <Button
                              onClick={() => void purchasePayg()}
                              disabled={
                                !purchaseReady() ||
                                !paygConsent() ||
                                !paygQuery.isSuccess ||
                                !paygQuery.data.available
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
                <Show when={!flexSelected()}>
                  <form
                    ref={(element) => {
                      subscriptionForm = element
                    }}
                    class="space-y-3 border-t pt-3"
                    onSubmit={(event) => {
                      event.preventDefault()
                      if (needsBillingDetails()) void prepareFunding()
                      else if (flexSelected()) void previewPayg()
                      else if (paid() && !quote()) void preview()
                      else void purchase()
                    }}
                  >
                    <label
                      class={
                        paygPlan() && !props.companyId
                          ? "sr-only focus-within:not-sr-only"
                          : "block text-sm"
                      }
                    >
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
                        <For
                          each={plans().plans.filter(
                            (plan) =>
                              plan.monthlyAmountCents > 0 &&
                              (flexible()
                                ? !props.companyId ||
                                  ["pro", "business"].includes(plan.planKey)
                                : plan.payerScope ===
                                  (props.companyId ? "company" : "personal"))
                          )}
                        >
                          {(plan) => (
                            <option value={plan.planKey}>{plan.name}</option>
                          )}
                        </For>
                      </select>
                    </label>
                    <Show
                      when={
                        !flexible() || subscription()?.price.interval === "year"
                      }
                    >
                      <label class="block text-sm">
                        <T>Billing interval</T>
                        <select
                          class="mt-1 w-full rounded-md border bg-background p-2"
                          value={interval()}
                          onChange={(e) => {
                            setInterval(
                              e.currentTarget.value as "month" | "year"
                            )
                            setEffective("renewal")
                            resetQuote()
                          }}
                        >
                          <option value="month">{t(msg("Monthly"))}</option>
                          <Show when={!flexible()}>
                            <option value="year">{t(msg("Annually"))}</option>
                          </Show>
                        </select>
                      </label>
                    </Show>
                    <Show when={!flexible()}>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Annual billing charges twelve monthly prices for the
                          year. Resource allowances still reset monthly;
                          capacities remain concurrent.
                        </T>
                      </p>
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
                          aria-invalid={invalidSeats()}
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
                          when={flexible()}
                          fallback={
                            <T>
                              Monthly usage, object storage and retained-memory
                              capacity multiply by paid seats. Spaces, sites,
                              endpoints and app slots stay fixed for the
                              organization. Replacing a member does not
                              replenish consumed resources.
                            </T>
                          }
                        >
                          <Show
                            when={!target()?.perSeat}
                            fallback={
                              <T>
                                Each licensed seat costs{" "}
                                <Var>
                                  {money(target()?.monthlyAmountCents ?? 0)}
                                </Var>{" "}
                                per month and includes{" "}
                                <Var>
                                  {money(
                                    ((target()?.resources.find(
                                      (resource) =>
                                        resource.resource === "inference" &&
                                        resource.quantityUnit === "credit_unit"
                                    )?.included ?? 0) /
                                      (catalog()?.creditUnitsPerUSD ?? 1)) *
                                      100
                                  )}
                                </Var>{" "}
                                of shared usage. Replacing a member does not
                                replenish credits.
                              </T>
                            }
                          >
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
                                {money(
                                  ((target()?.additionalSeatCreditUnits ?? 0) /
                                    (catalog()?.creditUnitsPerUSD ?? 1)) *
                                    100
                                )}
                              </Var>{" "}
                              of shared usage. Replacing a member does not
                              replenish credits.
                            </T>
                          </Show>
                        </Show>
                      </p>
                    </Show>
                    <Show
                      when={
                        flexible() &&
                        target() &&
                        billedSeatQuantity(seats()) !== null
                      }
                    >
                      <BillingPriceSummary
                        plan={target()!}
                        seats={billedSeatQuantity(seats())!}
                        creditUnitsPerUSD={plans().creditUnitsPerUSD}
                      />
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
                    <Show when={paid()}>
                      <label class="block text-sm">
                        <T>When to change</T>
                        <select
                          class="mt-1 w-full rounded-md border bg-background p-2"
                          value={effective()}
                          onChange={(e) => {
                            setEffective(
                              e.currentTarget.value as "renewal" | "immediate"
                            )
                            resetQuote()
                          }}
                        >
                          <option value="renewal">
                            {t(msg("At the next renewal (recommended)"))}
                          </option>
                          <option value="immediate">
                            {t(msg("Immediately, with an upgrade quote"))}
                          </option>
                        </select>
                      </label>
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
                    <Show when={quote()}>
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
                    <Show when={!paid() || !!quote()}>
                      <label class="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={consent()}
                          onChange={(e) => setConsent(e.currentTarget.checked)}
                        />
                        <span>
                          <T>
                            I have reviewed the price, resource limits and
                            timing, and authorize this voluntary subscription
                            change. Existing purchased credits and financial
                            history remain with their payer. Retired plans
                            remain unchanged until you choose to switch.
                          </T>
                        </span>
                      </label>
                    </Show>
                    <Button
                      type="submit"
                      disabled={
                        !ready() ||
                        !change() ||
                        ((!!quote() || !paid()) && !consent())
                      }
                    >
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
                    </Button>
                    <Show when={needsBillingDetails()}>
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
              <div class="overflow-x-auto">
                <table class="w-full text-left text-sm">
                  <caption class="sr-only">
                    <T>Ditto plan resource comparison</T>
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col" class="p-2">
                        <T>Resource</T>
                      </th>
                      <For each={plans().plans}>
                        {(plan) => (
                          <th scope="col" class="p-2">
                            <span class="block">{plan.name}</span>
                            <span class="block font-normal">
                              <Show
                                when={plan.purchaseType === "deposit"}
                                fallback={
                                  <Show
                                    when={plan.purchaseType === "free"}
                                    fallback={
                                      <>
                                        {money(plan.monthlyAmountCents)} /{" "}
                                        <T>month</T>
                                      </>
                                    }
                                  >
                                    <T>Free</T>
                                  </Show>
                                }
                              >
                                {plan.depositAmountCents === undefined
                                  ? "—"
                                  : money(plan.depositAmountCents)}{" "}
                                · <T>one-time deposit</T>
                              </Show>
                              <Show when={plan.perSeat}>
                                {" "}
                                / <T>seat</T>
                              </Show>
                            </span>
                          </th>
                        )}
                      </For>
                    </tr>
                  </thead>
                  <tbody>
                    <Show when={flexible()}>
                      <tr class="border-t">
                        <th scope="row" class="p-2 font-normal">
                          <T>Included seats</T>
                        </th>
                        <For each={plans().plans}>
                          {(plan) => (
                            <td class="p-2">{plan.includedSeats ?? 1}</td>
                          )}
                        </For>
                      </tr>
                    </Show>
                    <For each={rowKeys()}>
                      {(key) => (
                        <tr class="border-t">
                          <th scope="row" class="p-2 font-normal">
                            {flexible() && key === "inference"
                              ? paygPlan()
                                ? t(msg("Monthly included usage credits"))
                                : t(msg("Flexible usage allowance"))
                              : resourceBillingLabel(key, t)}
                          </th>
                          <For each={plans().plans}>
                            {(plan) => {
                              const resource = () =>
                                plan.resources.find(
                                  (row) => row.resource === key
                                )
                              return (
                                <td class="p-2">
                                  {resource() &&
                                  plan.purchaseType !== "free" &&
                                  plan.purchaseType !== "deposit"
                                    ? allowanceQuantity(
                                        resource()!,
                                        plans().creditUnitsPerUSD
                                      ).toLocaleString()
                                    : "—"}
                                  <Show
                                    when={
                                      key === "inference" &&
                                      plan.purchaseType !== "free" &&
                                      plan.purchaseType !== "deposit"
                                    }
                                  >
                                    {" "}
                                    <T>USD face value</T>
                                  </Show>
                                  <Show when={plan.perSeat}>
                                    {" "}
                                    / <T>seat</T>
                                  </Show>
                                </td>
                              )
                            }}
                          </For>
                        </tr>
                      )}
                    </For>
                    <Show when={paygPlan()}>
                      <tr class="border-t">
                        <th scope="row" class="p-2 font-normal">
                          <T>Included storage retention (GB)</T>
                        </th>
                        <For each={plans().plans}>
                          {(plan) => (
                            <td class="p-2">
                              {plan.includedRetentionBytes === undefined
                                ? "—"
                                : (
                                    plan.includedRetentionBytes / 1_000_000_000
                                  ).toLocaleString()}
                            </td>
                          )}
                        </For>
                      </tr>
                    </Show>
                    <For each={capacityKeys()}>
                      {(key) => (
                        <tr class="border-t">
                          <th scope="row" class="p-2 font-normal">
                            {paygPlan() && key === "managed_object_bytes"
                              ? t(msg("Initial storage quota (GB)"))
                              : resourceBillingLabel(key, t)}
                          </th>
                          <For each={plans().plans}>
                            {(plan) => {
                              const capacity = () =>
                                plan.capacities.find(
                                  (row) => row.resource === key
                                )
                              return (
                                <td class="p-2">
                                  {capacity()
                                    ? capacityQuantity(
                                        key,
                                        capacity()!.limit
                                      ).toLocaleString()
                                    : "—"}
                                  <Show when={capacity()?.perSeat}>
                                    {" "}
                                    / <T>seat</T>
                                  </Show>
                                  <Show
                                    when={
                                      plan.payerScope === "company" &&
                                      !capacity()?.perSeat
                                    }
                                  >
                                    {" "}
                                    / <T>organization</T>
                                  </Show>
                                </td>
                              )
                            }}
                          </For>
                        </tr>
                      )}
                    </For>
                    <For
                      each={
                        (flexible()
                          ? [
                              "review",
                              "customDomains",
                              "remoteControl",
                              "manualModels",
                              "paidChatConnections",
                            ]
                          : [
                              "review",
                              "customDomains",
                              "remoteControl",
                            ]) as Array<
                          | "review"
                          | "customDomains"
                          | "remoteControl"
                          | "manualModels"
                          | "paidChatConnections"
                        >
                      }
                    >
                      {(feature) => (
                        <tr class="border-t">
                          <th scope="row" class="p-2 font-normal">
                            {feature === "review"
                              ? t(
                                  msg(
                                    "Review: unlimited connected repositories"
                                  )
                                )
                              : feature === "customDomains"
                                ? t(msg("Custom domains within resource slots"))
                                : feature === "remoteControl"
                                  ? t(msg("Remote control"))
                                  : feature === "manualModels"
                                    ? t(msg("Manual model selection"))
                                    : t(msg("Chat connections"))}
                          </th>
                          <For each={plans().plans}>
                            {(plan) => (
                              <td class="p-2">
                                {plan.features[feature]
                                  ? t(msg("Included"))
                                  : t(msg("Not included"))}
                              </td>
                            )}
                          </For>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
              <Show when={paygPlan()}>
                <p class="text-sm">
                  <T>
                    Storage quotas are starting thresholds. Retention above the
                    included amount consumes usage credits each month; paid
                    plans can exceed the quota with funded storage overage,
                    spending consent and budget. Free starts with $1 in usage
                    credits, with up to $4 more earned through onboarding. These
                    credits do not reset monthly.
                  </T>
                </p>
              </Show>
              <p class="text-xs text-muted-foreground">
                <Show
                  when={flexible()}
                  fallback={
                    <T>
                      Review consumes funded inference and bounded execution.
                      Repository connections do not include unlimited runtime.
                      Standard saves have bounded input and processing; large
                      memories may consume multiple quoted units. Storage
                      overage is $0.02 per decimal GB-month.
                    </T>
                  }
                >
                  <T>
                    Chat, Review, workflow executions and memory operations use
                    the shared credit allowance. Underlying embeddings are
                    included in their parent operation, with one charge. Storage
                    retention and workflow capacity remain separate limits.
                  </T>
                </Show>
              </p>
              <Show when={!flexible()}>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Additional space slots are $5 each month and do not add
                    indexed-memory capacity. Additional published-site slots are
                    planned at $5 each month, subject to hosting availability.
                    Site slots do not include unlimited hosting, compute or
                    bandwidth.
                  </T>
                </p>
              </Show>
              <Show when={!props.companyId}>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Org work draws from the owner's shared allowance and
                    credits, subject to org and member spending limits. Paying
                    for org usage never shares personal Main memories with the
                    org.
                  </T>
                </p>
              </Show>
            </>
          )}
        </Show>
        <Show
          when={
            props.companyId &&
            ["business", "pro"].includes(subscription()?.planKey ?? "")
          }
        >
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
                      (subscription()?.billingModel === "flexible_credits" &&
                        subscription()?.fundingOwnerUID === member.userUid) ||
                      (!subscription()?.assignedMemberUIDs.includes(
                        member.userUid
                      ) &&
                        (subscription()?.assignedSeats ?? 0) >=
                          (subscription()?.paidSeats ?? 0))
                    }
                    onChange={(event) =>
                      void toggleSeat(member, event.currentTarget.checked)
                    }
                  />
                  <span>{member.name || member.email || member.userUid}</span>
                </label>
              )}
            </For>
          </div>
        </Show>
      </div>
    </V2SettingsGroup>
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
