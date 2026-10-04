import { useQuery } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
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
  assignBusinessSeat,
  confirmSpaceAddon,
  confirmSubscriptionChange,
  getResourceSubscription,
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
  const [busy, setBusy] = createSignal(false)
  const [needsBillingDetails, setNeedsBillingDetails] = createSignal(false)
  const [fundingUnavailable, setFundingUnavailable] = createSignal(false)
  const [needsPaymentReconciliation, setNeedsPaymentReconciliation] =
    createSignal(false)
  const [spaceQuantity, setSpaceQuantity] = createSignal("0")
  const [spaceQuote, setSpaceQuote] = createSignal<SpaceAddonQuote>()
  const [spaceConsent, setSpaceConsent] = createSignal(false)
  let identity = ""
  let subscriptionInitialized = false
  createEffect(() => {
    const next = `${user()?.uid ?? ""}:${props.companyId ?? "personal"}`
    if (next !== identity) {
      identity = next
      setSubscription(undefined)
      setMembers([])
      setQuote(undefined)
      setConsent(false)
      setBusy(false)
      setNeedsBillingDetails(false)
      setFundingUnavailable(false)
      setNeedsPaymentReconciliation(false)
      setSpaceQuote(undefined)
      setSpaceConsent(false)
      setSpaceQuantity("0")
      subscriptionInitialized = false
      setPlanKey(props.companyId ? "business" : "solo")
      setSeats("1")
      setInterval("month")
      setEffective("renewal")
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
        setInterval(current.price.interval)
        if (["solo", "pro", "business"].includes(current.planKey))
          setPlanKey(current.planKey)
        if (props.companyId) setSeats(String(Math.max(1, current.paidSeats)))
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
  const manager = () => props.canManage ?? !props.companyId
  const ready = () =>
    !!catalog()?.enabled &&
    !!subscription()?.available &&
    manager() &&
    !busy() &&
    !plansQuery.isError &&
    !subscriptionQuery.isError &&
    !needsBillingDetails() &&
    !fundingUnavailable() &&
    !needsPaymentReconciliation() &&
    !resources.snapshot()?.wallet.paymentHold
  const paid = () =>
    !!subscription() &&
    !["free", "canceled", "unavailable", "none"].includes(
      subscription()!.status
    )
  const change = (): SubscriptionChange | undefined => {
    const next = target()
    const count = next?.perSeat ? billedSeatQuantity(seats()) : 1
    return next && count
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
    setBusy(true)
    resetQuote()
    try {
      const result = await previewSubscriptionChange(next, props.companyId)
      if (owner === identity) {
        setEffective(result.effective)
        setQuote(result)
      }
    } catch (error) {
      if (
        owner === identity &&
        getErrorCode(error) === "subscription_payment_hold"
      )
        setNeedsPaymentReconciliation(true)
      else if (owner === identity)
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
    setBusy(true)
    try {
      if (!paid()) {
        const session = await startResourceCheckout(
          next.planKey,
          next.paidSeats,
          props.companyId,
          next.interval
        )
        if (owner === identity) window.location.assign(session.url)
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
        )
          return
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
        if (getErrorCode(error) === "billing_details_required")
          setNeedsBillingDetails(true)
        else if (getErrorCode(error) === "subscription_payment_hold")
          setNeedsPaymentReconciliation(true)
        else if (
          getErrorCode(error) === "funding_policy_unavailable" ||
          getErrorCode(error) === "unsupported_payment_rail"
        )
          setFundingUnavailable(true)
        else
          notifyError(error, t, {
            operation: t(msg("Unable to change the subscription")),
            where: "Settings › Billing",
          })
      }
    } finally {
      if (owner === identity) setBusy(false)
    }
  }
  const prepareFunding = async () => {
    const owner = identity
    setBusy(true)
    try {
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
  const changeSpaces = async () => {
    const quantity = Number(spaceQuantity())
    if (
      !ready() ||
      !Number.isSafeInteger(quantity) ||
      quantity < 0 ||
      !/^\d+$/.test(spaceQuantity())
    )
      return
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
        if (getErrorCode(error) === "billing_details_required")
          setNeedsBillingDetails(true)
        else if (getErrorCode(error) === "subscription_payment_hold")
          setNeedsPaymentReconciliation(true)
        else if (getErrorCode(error) === "funding_policy_unavailable")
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
            .filter((resource) => resource.resource !== "object_storage")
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
        limit &&
        limit.limit >= 0 &&
        current.used + current.reserved >
          limit.limit * multiplier(limit.perSeat)
      )
    })
  })
  return (
    <V2SettingsGroup
      title={<T>Plans and licenses</T>}
      description={
        <T>
          Compare included resources, concurrent capacities and funded feature
          access. Business resources pool across purchased seats.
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
        <Show when={subscription()}>
          {(current) => (
            <>
              <Show when={current().testOnlyEconomics}>
                <p role="status" class="text-sm">
                  <T>
                    Stripe test mode. Use test cards for subscription payments.
                    Some resource usage remains unavailable during testing.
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
                · {money(current().price.amountCents)} /{" "}
                {current().price.interval === "year"
                  ? t(msg("year"))
                  : t(msg("month"))}
                <Show when={current().planKey === "business"}>
                  {" "}
                  ·{" "}
                  <T>
                    <Var>{current().paidSeats}</Var> purchased seats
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
                              {money(plan.monthlyAmountCents)} / <T>month</T>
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
                    <For each={rowKeys()}>
                      {(key) => (
                        <tr class="border-t">
                          <th scope="row" class="p-2 font-normal">
                            {resourceBillingLabel(key, t)}
                          </th>
                          <For each={plans().plans}>
                            {(plan) => {
                              const resource = () =>
                                plan.resources.find(
                                  (row) => row.resource === key
                                )
                              return (
                                <td class="p-2">
                                  {resource()
                                    ? allowanceQuantity(
                                        resource()!,
                                        plans().creditUnitsPerUSD
                                      ).toLocaleString()
                                    : "—"}
                                  <Show when={key === "inference"}>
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
                    <For each={capacityKeys()}>
                      {(key) => (
                        <tr class="border-t">
                          <th scope="row" class="p-2 font-normal">
                            {resourceBillingLabel(key, t)}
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
                        ["review", "customDomains", "remoteControl"] as const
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
                                : t(msg("Remote control"))}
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
              <p class="text-xs text-muted-foreground">
                <T>
                  Review consumes funded inference and bounded execution.
                  Repository connections do not include unlimited runtime.
                  Standard saves have bounded input and processing; large
                  memories may consume multiple quoted units. Storage overage is
                  $0.02 per decimal GB-month.
                </T>
              </p>
              <p class="text-xs text-muted-foreground">
                <T>
                  Additional space slots are $5 each month and do not add
                  indexed-memory capacity. Additional published-site slots are
                  planned at $5 each month, subject to hosting availability.
                  Site slots do not include unlimited hosting, compute or
                  bandwidth.
                </T>
              </p>
              <Show when={!props.companyId}>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Business subscriptions belong to an organization. Create or
                    select an organization to manage its plan in Organization
                    usage. Personal credits and resources stay personal until
                    explicitly transferred through supported ownership controls.
                  </T>
                </p>
              </Show>
              <Show when={manager()}>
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
                    !subscription()?.legacy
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
                      disabled={!ready() || (!!spaceQuote() && !spaceConsent())}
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
                <form
                  class="space-y-3 border-t pt-3"
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (paid() && !quote()) void preview()
                    else void purchase()
                  }}
                >
                  <label class="block text-sm">
                    <T>New plan</T>
                    <select
                      class="mt-1 w-full rounded-md border bg-background p-2"
                      value={planKey()}
                      onChange={(e) => {
                        setPlanKey(e.currentTarget.value)
                        resetQuote()
                      }}
                    >
                      <For
                        each={plans().plans.filter(
                          (plan) =>
                            plan.monthlyAmountCents > 0 &&
                            plan.payerScope ===
                              (props.companyId ? "company" : "personal")
                        )}
                      >
                        {(plan) => (
                          <option value={plan.planKey}>{plan.name}</option>
                        )}
                      </For>
                    </select>
                  </label>
                  <label class="block text-sm">
                    <T>Billing interval</T>
                    <select
                      class="mt-1 w-full rounded-md border bg-background p-2"
                      value={interval()}
                      onChange={(e) => {
                        setInterval(e.currentTarget.value as "month" | "year")
                        setEffective("renewal")
                        resetQuote()
                      }}
                    >
                      <option value="month">{t(msg("Monthly"))}</option>
                      <option value="year">{t(msg("Annually"))}</option>
                    </select>
                  </label>
                  <p class="text-xs text-muted-foreground">
                    <T>
                      Annual billing charges twelve monthly prices for the year.
                      Resource allowances still reset monthly; capacities remain
                      concurrent.
                    </T>
                  </p>
                  <Show when={target()?.perSeat}>
                    <label class="block text-sm">
                      <T>Purchased Business seats</T>
                      <Input
                        inputmode="numeric"
                        value={seats()}
                        onInput={(e) => {
                          setSeats(e.currentTarget.value)
                          resetQuote()
                        }}
                      />
                    </label>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Monthly usage, object storage and retained-memory
                        capacity multiply by paid seats. Spaces, sites,
                        endpoints and app slots stay fixed for the organization.
                        Replacing a member does not replenish consumed
                        resources.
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
                        . Review the migration and grace period before changing;
                        data is not automatically deleted.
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
                          I have reviewed the price, resource limits and timing,
                          and authorize this voluntary subscription change.
                          Existing purchased credits remain with their payer;
                          restricted resource grants cannot move into inference.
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
                      fallback={<T>Confirm and continue</T>}
                    >
                      <T>Preview plan change</T>
                    </Show>
                  </Button>
                </form>
              </Show>
            </>
          )}
        </Show>
        <Show when={props.companyId && subscription()?.planKey === "business"}>
          <div class="space-y-3 border-t pt-3">
            <h4 class="text-sm font-medium">
              <T>Business member licenses</T>
            </h4>
            <p class="text-sm">
              <T>
                <Var>{subscription()?.assignedSeats ?? 0}</Var> full member
                licenses assigned out of{" "}
                <Var>{subscription()?.paidSeats ?? 0}</Var> purchased seats.
                Invitations and members without a full license do not consume a
                seat.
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
