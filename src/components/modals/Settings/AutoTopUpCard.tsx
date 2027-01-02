import { accountKeyPart } from "@/lib/accountStorage"
import { queryData } from "@/lib/queryData"
import {
  Check,
  ChevronDown,
  ChevronUp,
  CreditCard,
  ExternalLink,
} from "@/components/shell/AppIcons"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createSignal,
  deep,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js"
import {
  type AutoTopUp,
  autoTopUpDollarsToCents,
  autoTopUpSupportsFee,
  autoTopUpTerms,
  getAutoTopUp,
  setupAutoTopUp,
  updateAutoTopUp,
  validAutoTopUpAmount,
  validAutoTopUpLimits,
} from "@/api/autoTopUp"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { isNativePlatform } from "@/lib/platform"
import { notifyError } from "@/lib/errors"
import { invalidateBillingQueries } from "@/lib/invalidateBillingQueries"
import { isTerminalPollError } from "@/types/errors"
import {
  markAutoTopUpSetupHandoff,
  peekAutoTopUpSetupHandoff,
  takeAutoTopUpSetupHandoff,
} from "@/lib/billingHandoff"
import { hasErrorStatus } from "@/types/errors"

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`

const DEFAULT_THRESHOLD_CENTS = 500
const DEFAULT_AMOUNT_CENTS = 2500
// Where the server supports refills with a processing fee.
const DEFAULT_AMOUNT_WITH_FEE_CENTS = 500
const DEFAULT_MONTHLY_BUDGET_CENTS = 10_000
const DEFAULT_THRESHOLD_DOLLARS = String(DEFAULT_THRESHOLD_CENTS / 100)
const DEFAULT_AMOUNT_DOLLARS = String(DEFAULT_AMOUNT_CENTS / 100)
const DEFAULT_MONTHLY_BUDGET_DOLLARS = String(
  DEFAULT_MONTHLY_BUDGET_CENTS / 100
)

/** Sensible prefilled limits for accounts that have not configured auto-top-up yet. */
function baselineLimits(current: AutoTopUp) {
  const unconfigured = !current.enabled && current.monthlyBudgetCents === 0
  // An account nobody has configured still reports the stored $25 default.
  const amountCents =
    unconfigured && current.amountCents <= DEFAULT_AMOUNT_CENTS
      ? autoTopUpSupportsFee(current)
        ? DEFAULT_AMOUNT_WITH_FEE_CENTS
        : DEFAULT_AMOUNT_CENTS
      : current.amountCents
  const thresholdCents =
    unconfigured && current.thresholdCents === 0
      ? DEFAULT_THRESHOLD_CENTS
      : unconfigured
        ? Math.min(current.thresholdCents, amountCents)
        : current.thresholdCents
  const monthlyBudgetCents =
    current.monthlyBudgetCents > 0
      ? current.monthlyBudgetCents
      : unconfigured
        ? Math.max(DEFAULT_MONTHLY_BUDGET_CENTS, amountCents)
        : current.monthlyBudgetCents
  return { amountCents, thresholdCents, monthlyBudgetCents }
}

/** Web only. Saving a Stripe payment method never enables automatic charges. */
type AutoTopUpCardProps = {
  companyId?: string
  /** Increment to open the setup form, e.g. from the post-subscribe offer. */
  openRequest?: number
  /** Omit the outer SettingsGroup when nested inside the unified Credits section. */
  embedded?: boolean
}

const WebAutoTopUpCard: Component<AutoTopUpCardProps> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const query = useQuery(() => ({
    queryKey: ["autoTopUp", user()?.uid, props.companyId ?? "personal"],
    queryFn: () => getAutoTopUp(props.companyId),
    enabled: !!user()?.uid,
    staleTime: 15_000,
    retry: false,
    refetchInterval: (q) =>
      isTerminalPollError(q.state.error) ? false : 20_000,
  }))
  const [config, setConfig] = createSignal<AutoTopUp>()
  const [amount, setAmount] = createSignal(DEFAULT_AMOUNT_DOLLARS)
  const [threshold, setThreshold] = createSignal(DEFAULT_THRESHOLD_DOLLARS)
  const [budget, setBudget] = createSignal(DEFAULT_MONTHLY_BUDGET_DOLLARS)
  const [consent, setConsent] = createSignal(false)
  const [editing, setEditing] = createSignal(false)
  const [dirty, setDirty] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [failure, setFailure] = createSignal("")
  const [savedFeedback, setSavedFeedback] = createSignal<
    "" | "enabled" | "saved"
  >("")
  const [justChargedCents, setJustChargedCents] = createSignal(0)
  // Turned off here while sales were paused: keep the card to confirm it.
  const [turnedOff, setTurnedOff] = createSignal(false)
  let identity = ""
  let root = undefined as HTMLDivElement | undefined
  createEffect(
    () =>
      `${accountKeyPart(user()?.uid ?? "")}:${props.companyId ?? "personal"}`,
    (next) => {
      if (identity !== next) {
        identity = next
        setConfig(undefined)
        setAmount(DEFAULT_AMOUNT_DOLLARS)
        setThreshold(DEFAULT_THRESHOLD_DOLLARS)
        setBudget(DEFAULT_MONTHLY_BUDGET_DOLLARS)
        setConsent(false)
        setEditing(false)
        setDirty(false)
        setFailure("")
        setSavedFeedback("")
        setJustChargedCents(0)
        setBusy(false)
        setTurnedOff(false)
      }
    }
  )
  const adopt = (next: AutoTopUp, preserveDraft: boolean) => {
    setConfig(next)
    if (next.status === "failed" || next.status === "payment_hold") {
      setSavedFeedback("")
      setJustChargedCents(0)
    }
    if (!preserveDraft) {
      const defaults = baselineLimits(next)
      setAmount(String(defaults.amountCents / 100))
      setThreshold(String(defaults.thresholdCents / 100))
      setBudget(String(defaults.monthlyBudgetCents / 100))
    }
  }
  const refreshRelatedBilling = (uid: string | undefined) => {
    if (!uid) return
    void invalidateBillingQueries(
      queryClient,
      uid,
      props.companyId ? [props.companyId] : [],
      { exclude: ["autoTopUp"] }
    )
  }
  // Effect reads don't subscribe any outer Suspense boundary. Preserve drafts
  // on refresh; drop financial state immediately when identity/access changes.
  createEffect(
    () => ({
      error: query.error,
      data: deep(queryData(query) ?? null) ?? undefined,
      scope: `${accountKeyPart(user()?.uid ?? "")}:${props.companyId ?? "personal"}`,
      dirty: dirty(),
    }),
    ({ error, data, dirty }) => {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setConfig(undefined)
        setConsent(false)
        setEditing(false)
        setAmount(DEFAULT_AMOUNT_DOLLARS)
        setThreshold(DEFAULT_THRESHOLD_DOLLARS)
        setBudget(DEFAULT_MONTHLY_BUDGET_DOLLARS)
        setDirty(false)
        setSavedFeedback("")
        setJustChargedCents(0)
      } else if (data) {
        const previousSpent = untrack(() => config()?.monthlySpentCents)
        if (
          previousSpent !== undefined &&
          data.monthlySpentCents > previousSpent
        ) {
          refreshRelatedBilling(user()?.uid)
        }
        adopt(data, dirty)
      }
    }
  )
  // Back from saving a card on Stripe: reopen the form at step 2 instead of a
  // collapsed card ("Return here to finish setup"). Decide on a read made
  // after the return, never on cached data from before the trip, and keep the
  // marker if that read fails.
  createEffect(
    () =>
      `${accountKeyPart(user()?.uid ?? "")}:${props.companyId ?? "personal"}`,
    (scope) => {
      if (scope.startsWith(":") || !peekAutoTopUpSetupHandoff(scope)) return
      void query.refetch().then((result) => {
        if (scope !== identity || !result.isSuccess || !result.data) return
        if (!takeAutoTopUpSetupHandoff(scope)) return
        if (result.data.enabled || result.data.status === "unavailable") return
        setConsent(false)
        setEditing(true)
        queueMicrotask(() =>
          root?.scrollIntoView?.({ behavior: "smooth", block: "start" })
        )
      })
    }
  )
  const limits = () => ({
    amountCents: autoTopUpDollarsToCents(amount()),
    thresholdCents: autoTopUpDollarsToCents(threshold()),
    monthlyBudgetCents: autoTopUpDollarsToCents(budget()),
  })
  const terms = () => autoTopUpTerms(config(), limits().amountCents)
  const chargeCents = () => (limits().amountCents ?? 0) + terms().feeCents
  // Refills are on, and saving would charge something the payer has not
  // accepted: a first fee, or a different amount or fee. Ask again.
  const changesCharge = () => {
    const current = config()
    if (!current?.enabled || !terms().acceptFee) return false
    return (
      !current.processingFeeAccepted ||
      chargeCents() !== current.amountCents + (current.processingFeeCents ?? 0)
    )
  }
  // Save has something to do: an edited field, or a charge to agree to.
  const saveable = () => dirty() || changesCharge()
  // The authorization names the charge, so a different charge needs a new one,
  // whether the payer typed it or a refresh brought it.
  createEffect(chargeCents, () => {
    setConsent(false)
  })
  const updateDirty = (
    field: "amountCents" | "thresholdCents" | "monthlyBudgetCents",
    value: string
  ) => {
    const current = config()
    const base = current ? baselineLimits(current) : undefined
    const next = { ...limits(), [field]: autoTopUpDollarsToCents(value) }
    const isDirty =
      !base ||
      next.amountCents !== base.amountCents ||
      next.thresholdCents !== base.thresholdCents ||
      next.monthlyBudgetCents !== base.monthlyBudgetCents
    setDirty(isDirty)
    if (isDirty) {
      setSavedFeedback("")
      setJustChargedCents(0)
    }
  }
  const limitErrors = () => {
    const next = limits()
    const errors: {
      threshold?: string
      amount?: string
      budget?: string
    } = {}
    const { minimumCents, feeCents } = terms()
    if (!validAutoTopUpAmount(next.amountCents, minimumCents)) {
      errors.amount = t(
        msg("Refill amount must be a whole dollar from {{min}} to $1,000."),
        { min: `$${minimumCents / 100}` }
      )
    }
    if (next.thresholdCents === null || next.thresholdCents < 0) {
      errors.threshold = t(msg("Enter a balance threshold of $0 or more."))
    } else if (
      next.amountCents !== null &&
      next.thresholdCents > next.amountCents
    ) {
      errors.threshold = t(
        msg(
          "Threshold ({{threshold}}) cannot exceed refill amount ({{amount}})."
        ),
        {
          threshold: dollars(next.thresholdCents),
          amount: dollars(next.amountCents),
        }
      )
    }
    if (next.monthlyBudgetCents === null) {
      errors.budget = t(
        msg("Enter a valid monthly refill cap (up to $10,000).")
      )
    } else if (
      next.amountCents !== null &&
      next.monthlyBudgetCents < next.amountCents + feeCents
    ) {
      errors.budget =
        feeCents > 0
          ? t(
              msg(
                "Monthly refill cap must cover one refill with its processing fee ({{amount}})."
              ),
              { amount: dollars(next.amountCents + feeCents) }
            )
          : t(
              msg(
                "Monthly refill cap must be at least the refill amount ({{amount}})."
              ),
              { amount: dollars(next.amountCents) }
            )
    } else if (next.monthlyBudgetCents > 1_000_000) {
      errors.budget = t(msg("Monthly refill cap must be $10,000 or less."))
    }
    return errors
  }
  const valid = () => {
    const next = limits()
    return validAutoTopUpLimits(
      next.amountCents,
      next.thresholdCents,
      next.monthlyBudgetCents,
      terms()
    )
  }
  // "unavailable": billing sales are paused. No new refill starts, but the
  // stored consent is kept, so a payer who opted in must still see that and
  // be able to turn it off (the backend accepts enabled:false while paused;
  // DITTO-823 F2). Enabling, editing and payment setup wait for sales.
  const paused = () => config()?.status === "unavailable"
  const disableReady = () =>
    !!config() && !query.isError && !query.isPending && !busy()
  const actionReady = () => disableReady() && !paused()
  // An explicit request (the "Avoid future disruptions" offer) only opens the
  // form. Consent stays unchecked; enabling still needs the checkbox below.
  // Handle each request once, so polling refreshes never reset the form.
  let handledOpenRequest = 0
  createEffect(
    () => ({
      request: props.openRequest ?? 0,
      ready: !!config() && !paused(),
    }),
    ({ request, ready }) => {
      if (!request || request === handledOpenRequest || !ready) return
      handledOpenRequest = request
      setConsent(false)
      setEditing(true)
    }
  )
  const report = (error: unknown) => {
    const displayed = notifyError(error, t, {
      operation: t(msg("Unable to update auto-top-up")),
      where: "Settings › Usage › Automatic credit top-ups",
    })
    setFailure(displayed.message)
  }
  const save = async (enable: boolean) => {
    if (enable ? !actionReady() : !disableReady()) return
    const snapshot = identity
    const uid = user()?.uid
    const queryKey = ["autoTopUp", uid, props.companyId ?? "personal"]
    const next = limits()
    const { acceptFee } = terms()
    const wasEnabled = !!config()?.enabled
    const prevSpent = config()?.monthlySpentCents ?? 0
    if (
      enable &&
      (!valid() ||
        !config()?.paymentMethodReady ||
        (wasEnabled ? !saveable() : !consent()) ||
        (changesCharge() && !consent()))
    )
      return
    const wasPaused = paused()
    setBusy(true)
    setFailure("")
    setSavedFeedback("")
    setJustChargedCents(0)
    try {
      const response = await updateAutoTopUp(
        enable
          ? {
              enabled: true,
              amountCents: next.amountCents!,
              thresholdCents: next.thresholdCents!,
              monthlyBudgetCents: next.monthlyBudgetCents!,
              ...(acceptFee ? { acceptProcessingFee: true as const } : {}),
            }
          : { enabled: false },
        props.companyId
      )
      // The update response does not report the sales pause the settings
      // read did; keep it, so paused-only actions stay hidden.
      const updated: AutoTopUp =
        wasPaused && !enable ? { ...response, status: "unavailable" } : response
      // Keep the authoritative response with the payer that authorized it.
      queryClient.setQueryData(queryKey, updated)
      if (enable || updated.monthlySpentCents !== prevSpent) {
        refreshRelatedBilling(uid)
      }
      if (snapshot !== identity) return
      setDirty(false)
      setConsent(false)
      if (enable && updated.enabled) {
        setJustChargedCents(Math.max(0, updated.monthlySpentCents - prevSpent))
        setSavedFeedback(wasEnabled ? "saved" : "enabled")
      }
      if (wasPaused && !updated.enabled) setTurnedOff(true)
      // The mutation response is authoritative; polling can refresh it later.
      adopt(updated, false)
    } catch (error) {
      if (snapshot === identity) report(error)
    } finally {
      if (snapshot === identity) setBusy(false)
    }
  }
  const setup = async () => {
    if (!actionReady()) return
    const snapshot = identity
    setBusy(true)
    setFailure("")
    try {
      const session = await setupAutoTopUp(props.companyId)
      if (snapshot === identity) {
        markAutoTopUpSetupHandoff(snapshot)
        window.location.assign(session.url)
      }
    } catch (error) {
      if (snapshot === identity) report(error)
    } finally {
      if (snapshot === identity) setBusy(false)
    }
  }
  const prefix = () => `auto-top-up-${props.companyId ?? "personal"}`
  const authorization = () => (
    <label class="flex min-h-11 cursor-pointer items-start gap-2 text-sm">
      <input
        type="checkbox"
        checked={consent()}
        onChange={(e) => setConsent(e.currentTarget.checked)}
        class="mt-1"
      />
      <span>
        <Show
          when={terms().feeCents > 0}
          fallback={
            <T>
              I authorize Ditto to charge my saved payment method automatically,
              including while I am away, up to the monthly budget I set.
            </T>
          }
        >
          <T>
            I authorize Ditto to charge my saved payment method{" "}
            <Var>{dollars(chargeCents())}</Var> plus tax for each{" "}
            <Var>{dollars(limits().amountCents ?? 0)}</Var> refill
            automatically, including while I am away, up to the monthly budget I
            set.
          </T>
        </Show>
      </span>
    </label>
  )
  const innerContent = () => (
    <div ref={root} class="space-y-3 p-4">
      <Show when={query.isPending && !config()}>
        <p role="status">
          <T>Loading auto-top-up settings…</T>
        </p>
      </Show>
      <Show when={query.isError}>
        <p role="alert">
          <T>
            Auto-top-up settings are unavailable. Try again before making
            changes.
          </T>
        </p>
        <Button variant="outline" onClick={() => void query.refetch()}>
          <T>Try again</T>
        </Button>
      </Show>
      <Show when={paused() && config()}>
        {(current) => (
          <Show
            when={current().enabled}
            fallback={
              <p role="status" class="text-sm">
                <T>Auto-top-up is off. No automatic charges will be made.</T>
              </p>
            }
          >
            <p role="status" class="text-sm">
              <T>
                Auto-top-up is paused while new billing purchases are
                unavailable. No new automatic charges start; a payment already
                in progress may still complete. Your setting stays on and
                refills resume when purchases reopen. Turn it off to stop them.
              </T>
            </p>
            <Button
              type="button"
              variant="outline"
              class="min-h-11"
              disabled={!disableReady()}
              onClick={() => void save(false)}
            >
              <T>Disable auto-top-up</T>
            </Button>
          </Show>
        )}
      </Show>
      <Show when={!paused() && config()}>
        {(current) => (
          <>
            <p role="status" class="text-sm">
              <Switch
                fallback={
                  <Show
                    when={current().enabled}
                    fallback={<T>Auto-top-up is off.</T>}
                  >
                    <T>Auto-top-up is on.</T>
                  </Show>
                }
              >
                <Match
                  when={current().pending || current().status === "pending"}
                >
                  <T>
                    A top-up payment is pending. Credits are added after payment
                    succeeds. Disabling stops future charges; a payment already
                    in progress may still complete.
                  </T>
                </Match>
                <Match when={current().status === "requires_action"}>
                  <T>
                    Your bank requires authentication. Update your payment
                    method in Stripe before enabling auto-top-up again.
                  </T>
                </Match>
                <Match when={current().status === "failed"}>
                  <T>
                    The automatic payment failed. Check your payment method.
                    Credits are added only after payment succeeds.
                  </T>
                </Match>
                <Match when={current().status === "budget_exhausted"}>
                  <T>
                    Monthly auto-top-up budget reached. Increase your budget or
                    buy credits manually.
                  </T>
                </Match>
                <Match when={current().status === "payment_hold"}>
                  <T>
                    Auto-top-up is paused because a recent payment was refunded
                    or disputed. You can still turn it off.
                  </T>
                </Match>
                <Match when={current().status === "refill_migration_required"}>
                  <T>
                    Auto-top-up is off because your saved refill amount is below
                    the minimum. Check the amount and turn auto-top-up back on.
                  </T>
                </Match>
              </Switch>
            </p>
            <p class="text-xs text-muted-foreground">
              <T>
                Automatic charges this month:{" "}
                <Var>{dollars(current().monthlySpentCents)}</Var>. Pending
                charges: <Var>{dollars(current().monthlyReservedCents)}</Var>.
                Manual purchases and your subscription are separate.
              </T>
            </p>
            <div class="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                class="min-h-11"
                aria-expanded={editing() ? "true" : "false"}
                aria-controls={
                  editing() ? `${prefix()}-configuration` : undefined
                }
                disabled={busy()}
                onClick={() => {
                  setConsent(false)
                  setSavedFeedback("")
                  setJustChargedCents(0)
                  setEditing(!editing())
                }}
              >
                <Show
                  when={editing()}
                  fallback={<ChevronDown aria-hidden="true" />}
                >
                  <ChevronUp aria-hidden="true" />
                </Show>
                <Show
                  when={editing()}
                  fallback={
                    current().enabled ? (
                      <T>Edit auto-top-up</T>
                    ) : (
                      <T>Set up auto-top-up</T>
                    )
                  }
                >
                  <T>Close setup</T>
                </Show>
              </Button>
              <Show when={current().enabled}>
                <Button
                  type="button"
                  variant="outline"
                  class="min-h-11"
                  disabled={!actionReady()}
                  onClick={() => void save(false)}
                >
                  <T>Disable auto-top-up</T>
                </Button>
              </Show>
            </div>
            <Show when={editing()}>
              <form
                id={`${prefix()}-configuration`}
                class="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault()
                  void save(true)
                }}
              >
                <div class="space-y-2">
                  <h4 class="font-semibold">
                    <T>1. Add a payment method</T>
                  </h4>
                  <Show when={current().paymentMethodReady}>
                    <p role="status" class="text-sm">
                      <T>Payment method saved.</T>
                    </p>
                  </Show>
                  <Button
                    type="button"
                    variant={
                      current().paymentMethodReady ? "outline" : "default"
                    }
                    class="min-h-11 w-full sm:w-auto"
                    disabled={!actionReady()}
                    onClick={() => void setup()}
                  >
                    <CreditCard aria-hidden="true" />
                    <Show
                      when={current().paymentMethodReady}
                      fallback={<T>Add payment method</T>}
                    >
                      <T>Change payment method</T>
                    </Show>
                    <ExternalLink aria-hidden="true" />
                  </Button>
                  <p class="text-sm text-muted-foreground">
                    <T>
                      Opens Stripe to securely save your card. No charge now.
                      Return here to finish setup.
                    </T>
                  </p>
                </div>
                <h4 class="border-t pt-4 font-semibold">
                  <T>2. Choose your refill limits</T>
                </h4>
                <p class="text-sm text-muted-foreground">
                  <T>
                    When your balance falls below the threshold, add your chosen
                    amount. The monthly limit includes fees and tax and resets
                    on the first day of each month (UTC).
                  </T>
                </p>
                <div
                  class="grid items-end gap-3 sm:grid-cols-3"
                  data-testid="auto-top-up-limits-grid"
                >
                  <label
                    for={`${prefix()}-threshold`}
                    class="flex flex-col gap-1.5 text-sm"
                  >
                    <span>
                      <T>Balance threshold (USD)</T>
                    </span>
                    <Input
                      id={`${prefix()}-threshold`}
                      type="text"
                      inputmode="decimal"
                      value={threshold()}
                      aria-invalid={limitErrors().threshold ? "true" : "false"}
                      aria-describedby={
                        limitErrors().threshold
                          ? `${prefix()}-threshold-error`
                          : undefined
                      }
                      onInput={(e) => {
                        setThreshold(e.currentTarget.value)
                        updateDirty("thresholdCents", e.currentTarget.value)
                      }}
                    />
                  </label>
                  <label
                    for={`${prefix()}-amount`}
                    class="flex flex-col gap-1.5 text-sm"
                  >
                    <span>
                      <T>Top-up amount (USD)</T>
                    </span>
                    <Input
                      id={`${prefix()}-amount`}
                      type="text"
                      inputmode="decimal"
                      value={amount()}
                      aria-invalid={limitErrors().amount ? "true" : "false"}
                      aria-describedby={
                        limitErrors().amount
                          ? `${prefix()}-amount-error`
                          : undefined
                      }
                      onInput={(e) => {
                        setAmount(e.currentTarget.value)
                        updateDirty("amountCents", e.currentTarget.value)
                      }}
                    />
                  </label>
                  <label
                    for={`${prefix()}-budget`}
                    class="flex flex-col gap-1.5 text-sm"
                  >
                    <span>
                      <T>Monthly refill cap (USD)</T>
                    </span>
                    <Input
                      id={`${prefix()}-budget`}
                      type="text"
                      inputmode="decimal"
                      value={budget()}
                      placeholder={DEFAULT_MONTHLY_BUDGET_DOLLARS}
                      aria-invalid={limitErrors().budget ? "true" : "false"}
                      aria-describedby={
                        limitErrors().budget
                          ? `${prefix()}-budget-error`
                          : undefined
                      }
                      onInput={(e) => {
                        setBudget(e.currentTarget.value)
                        updateDirty("monthlyBudgetCents", e.currentTarget.value)
                      }}
                    />
                  </label>
                </div>
                <Show
                  when={
                    limitErrors().threshold ||
                    limitErrors().amount ||
                    limitErrors().budget
                  }
                >
                  <div class="space-y-1 text-xs text-destructive" role="alert">
                    <Show when={limitErrors().threshold}>
                      {(err) => (
                        <p id={`${prefix()}-threshold-error`}>{err()}</p>
                      )}
                    </Show>
                    <Show when={limitErrors().amount}>
                      {(err) => <p id={`${prefix()}-amount-error`}>{err()}</p>}
                    </Show>
                    <Show when={limitErrors().budget}>
                      {(err) => <p id={`${prefix()}-budget-error`}>{err()}</p>}
                    </Show>
                  </div>
                </Show>
                <Show
                  when={
                    autoTopUpSupportsFee(current()) &&
                    validAutoTopUpAmount(
                      limits().amountCents,
                      terms().minimumCents
                    )
                  }
                >
                  <p class="text-sm" data-testid="auto-top-up-charge">
                    <T>
                      Each refill:{" "}
                      <Var>{dollars(limits().amountCents ?? 0)}</Var> of
                      credits, <Var>{dollars(chargeCents())}</Var> charged each
                      time, plus tax.
                    </T>{" "}
                    <Show
                      when={terms().feeCents > 0}
                      fallback={
                        <T>
                          Your refills have no processing fee. Changing the
                          top-up amount adds one.
                        </T>
                      }
                    >
                      <T>
                        The charge includes a{" "}
                        <Var>{dollars(terms().feeCents)}</Var> processing fee,
                        which adds no credits.
                      </T>
                    </Show>
                  </p>
                </Show>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Top-ups must be whole dollars from{" "}
                    <Var>{`$${terms().minimumCents / 100}`}</Var> to $1,000.
                    Your monthly limit must cover at least one top-up, up to
                    $10,000.
                  </T>
                </p>
                <p class="text-xs text-muted-foreground">
                  <T>
                    This limit caps what auto-top-up charges your card each
                    calendar month (UTC), fees and tax included. A top-up runs
                    only if its full charge fits in what is left. Spending
                    credits already in your wallet is not limited.
                  </T>
                </p>
                <Show
                  when={current().enabled}
                  fallback={
                    <>
                      <h4 class="border-t pt-4 font-semibold">
                        <T>3. Turn on auto-top-up</T>
                      </h4>
                      {authorization()}
                      <div class="flex flex-wrap gap-2">
                        <Button
                          type="submit"
                          class="min-h-11 w-full sm:w-auto"
                          disabled={
                            !actionReady() ||
                            !valid() ||
                            !current().paymentMethodReady ||
                            !consent()
                          }
                        >
                          <T>Enable auto-top-up</T>
                        </Button>
                      </div>
                    </>
                  }
                >
                  <div class="space-y-3 border-t pt-4">
                    <h4 class="font-semibold">
                      <T>3. Auto-top-up active</T>
                    </h4>
                    <Show
                      when={saveable()}
                      fallback={
                        <p
                          role="status"
                          data-testid="auto-top-up-saved-status"
                          class="flex items-start gap-2 text-sm text-foreground"
                        >
                          <Check
                            aria-hidden="true"
                            class="mt-0.5 h-4 w-4 shrink-0 text-primary"
                          />
                          <span>
                            <Switch
                              fallback={
                                <T>
                                  Auto-top-up is active with these saved limits.
                                  Edit any field above to make changes.
                                </T>
                              }
                            >
                              <Match
                                when={
                                  savedFeedback() === "enabled" &&
                                  (current().pending ||
                                    current().status === "pending")
                                }
                              >
                                <T>
                                  Auto-top-up is active and your limits are
                                  saved. A top-up payment is now in progress.
                                </T>
                              </Match>
                              <Match
                                when={
                                  savedFeedback() === "enabled" &&
                                  justChargedCents() > 0
                                }
                              >
                                <T>
                                  Auto-top-up is active and your limits are
                                  saved. Charged{" "}
                                  <Var>{dollars(justChargedCents())}</Var> to
                                  top up your balance.
                                </T>
                              </Match>
                              <Match when={savedFeedback() === "enabled"}>
                                <T>
                                  Auto-top-up is active and your limits are
                                  saved.
                                </T>
                              </Match>
                              <Match
                                when={
                                  savedFeedback() === "saved" &&
                                  (current().pending ||
                                    current().status === "pending")
                                }
                              >
                                <T>
                                  Changes saved. A top-up payment is now in
                                  progress.
                                </T>
                              </Match>
                              <Match
                                when={
                                  savedFeedback() === "saved" &&
                                  justChargedCents() > 0
                                }
                              >
                                <T>
                                  Changes saved. Charged{" "}
                                  <Var>{dollars(justChargedCents())}</Var> to
                                  top up your balance.
                                </T>
                              </Match>
                              <Match when={savedFeedback() === "saved"}>
                                <T>Changes saved.</T>
                              </Match>
                            </Switch>
                          </span>
                        </p>
                      }
                    >
                      <Show when={changesCharge()}>{authorization()}</Show>
                      <div class="flex flex-wrap gap-2">
                        <Button
                          type="submit"
                          class="min-h-11 w-full sm:w-auto"
                          disabled={
                            !actionReady() ||
                            !valid() ||
                            !current().paymentMethodReady ||
                            (changesCharge() && !consent())
                          }
                        >
                          <T>Save changes</T>
                        </Button>
                      </div>
                    </Show>
                  </div>
                </Show>
                <Show when={!current().paymentMethodReady}>
                  <p class="text-sm text-muted-foreground">
                    <T>
                      Add a payment method in step 1 before turning on
                      auto-top-up.
                    </T>
                  </p>
                </Show>
              </form>
            </Show>
          </>
        )}
      </Show>
      <Show when={failure()}>
        <p role="alert">{failure()}</p>
      </Show>
    </div>
  )
  return (
    <Show when={query.isError || !paused() || config()?.enabled || turnedOff()}>
      <Show when={!props.embedded} fallback={innerContent()}>
        <SettingsGroup
          title={<T>Automatic credit top-ups</T>}
          description={
            <T>
              Automatically add credits when your balance runs low. Off until
              you opt in.
            </T>
          }
        >
          {innerContent()}
        </SettingsGroup>
      </Show>
    </Show>
  )
}

const AutoTopUpCard: Component<AutoTopUpCardProps> = (props) => (
  <Show when={!isNativePlatform() && !import.meta.env.VITE_SIMULATOR}>
    <WebAutoTopUpCard
      companyId={props.companyId}
      openRequest={props.openRequest}
      embedded={props.embedded}
    />
  </Show>
)

export default AutoTopUpCard
