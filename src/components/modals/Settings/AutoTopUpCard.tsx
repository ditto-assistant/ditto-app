import { queryData } from "@/lib/queryData"
import { ChevronDown, ChevronUp, CreditCard, ExternalLink } from "lucide-solid"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createSignal,
  deep,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  type AutoTopUp,
  autoTopUpDollarsToCents,
  getAutoTopUp,
  setupAutoTopUp,
  updateAutoTopUp,
  validAutoTopUpLimits,
} from "@/api/autoTopUp"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { isNativePlatform } from "@/lib/platform"
import { notifyError } from "@/lib/errors"
import {
  markAutoTopUpSetupHandoff,
  peekAutoTopUpSetupHandoff,
  takeAutoTopUpSetupHandoff,
} from "@/lib/billingHandoff"
import { hasErrorStatus } from "@/types/errors"

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`

/** Web only. Saving a Stripe payment method never enables automatic charges. */
type AutoTopUpCardProps = {
  companyId?: string
  /** Increment to open the setup form, e.g. from the post-subscribe offer. */
  openRequest?: number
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
    refetchInterval: 20_000,
  }))
  const [config, setConfig] = createSignal<AutoTopUp>()
  const [amount, setAmount] = createSignal("25")
  const [threshold, setThreshold] = createSignal("5")
  const [budget, setBudget] = createSignal("")
  const [consent, setConsent] = createSignal(false)
  const [editing, setEditing] = createSignal(false)
  const [dirty, setDirty] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [failure, setFailure] = createSignal("")
  // Turned off here while sales were paused: keep the card to confirm it.
  const [turnedOff, setTurnedOff] = createSignal(false)
  let identity = ""
  let root = undefined as HTMLDivElement | undefined
  createEffect(
    () => `${user()?.uid ?? ""}:${props.companyId ?? "personal"}`,
    (next) => {
      if (identity !== next) {
        identity = next
        setConfig(undefined)
        setAmount("25")
        setThreshold("5")
        setBudget("")
        setConsent(false)
        setEditing(false)
        setDirty(false)
        setFailure("")
        setBusy(false)
        setTurnedOff(false)
      }
    }
  )
  const adopt = (next: AutoTopUp, preserveDraft: boolean) => {
    setConfig(next)
    if (!preserveDraft) {
      setAmount(String(next.amountCents / 100))
      setThreshold(String(next.thresholdCents / 100))
      setBudget(
        next.monthlyBudgetCents ? String(next.monthlyBudgetCents / 100) : ""
      )
    }
  }
  // Effect reads don't subscribe any outer Suspense boundary. Preserve drafts
  // on refresh; drop financial state immediately when identity/access changes.
  createEffect(
    () => ({
      error: query.error,
      data: deep(queryData(query) ?? null) ?? undefined,
      scope: `${user()?.uid ?? ""}:${props.companyId ?? "personal"}`,
      dirty: dirty(),
    }),
    ({ error, data, dirty }) => {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setConfig(undefined)
        setConsent(false)
        setEditing(false)
        setAmount("25")
        setThreshold("5")
        setBudget("")
        setDirty(false)
      } else if (data) {
        adopt(data, dirty)
      }
    }
  )
  // Back from saving a card on Stripe: reopen the form at step 2 instead of a
  // collapsed card ("Return here to finish setup"). Decide on a read made
  // after the return, never on cached data from before the trip, and keep the
  // marker if that read fails.
  createEffect(
    () => `${user()?.uid ?? ""}:${props.companyId ?? "personal"}`,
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
  const updateDirty = (
    field: "amountCents" | "thresholdCents" | "monthlyBudgetCents",
    value: string
  ) => {
    const current = config()
    const next = { ...limits(), [field]: autoTopUpDollarsToCents(value) }
    setDirty(
      !current ||
        next.amountCents !== current.amountCents ||
        next.thresholdCents !== current.thresholdCents ||
        (next.monthlyBudgetCents ?? 0) !== (current.monthlyBudgetCents ?? 0)
    )
  }
  const valid = () => {
    const next = limits()
    return validAutoTopUpLimits(
      next.amountCents,
      next.thresholdCents,
      next.monthlyBudgetCents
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
    const queryKey = ["autoTopUp", user()?.uid, props.companyId ?? "personal"]
    const next = limits()
    if (
      enable &&
      (!valid() ||
        !config()?.paymentMethodReady ||
        (!config()?.enabled && !consent()))
    )
      return
    const wasPaused = paused()
    setBusy(true)
    setFailure("")
    try {
      const response = await updateAutoTopUp(
        enable
          ? {
              enabled: true,
              amountCents: next.amountCents!,
              thresholdCents: next.thresholdCents!,
              monthlyBudgetCents: next.monthlyBudgetCents!,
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
      if (snapshot !== identity) return
      setDirty(false)
      setConsent(false)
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
  return (
    <Show when={query.isError || !paused() || config()?.enabled || turnedOff()}>
      <SettingsGroup
        title={<T>Automatic credit top-ups</T>}
        description={
          <T>
            Automatically add credits when your balance runs low. Off until you
            opt in.
          </T>
        }
      >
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
                    <T>
                      Auto-top-up is off. No automatic charges will be made.
                    </T>
                  </p>
                }
              >
                <p role="status" class="text-sm">
                  <T>
                    Auto-top-up is paused while new billing purchases are
                    unavailable. No new automatic charges start; a payment
                    already in progress may still complete. Your setting stays
                    on and refills resume when purchases reopen. Turn it off to
                    stop them.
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
                        A top-up payment is pending. Credits are added after
                        payment succeeds. Disabling stops future charges; a
                        payment already in progress may still complete.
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
                        Monthly auto-top-up budget reached. Increase your budget
                        or buy credits manually.
                      </T>
                    </Match>
                    <Match when={current().status === "payment_hold"}>
                      <T>
                        Auto-top-up is paused because a recent payment was
                        refunded or disputed. You can still turn it off.
                      </T>
                    </Match>
                    <Match
                      when={current().status === "refill_migration_required"}
                    >
                      <T>
                        Your refill amount is below the current $25 minimum.
                        Raise the refill amount to keep auto-top-up running.
                      </T>
                    </Match>
                  </Switch>
                </p>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Automatic charges this month:{" "}
                    <Var>{dollars(current().monthlySpentCents)}</Var>. Pending
                    charges:{" "}
                    <Var>{dollars(current().monthlyReservedCents)}</Var>. Manual
                    purchases and your subscription are separate.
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
                          Opens Stripe to securely save your card. No charge
                          now. Return here to finish setup.
                        </T>
                      </p>
                    </div>
                    <h4 class="border-t pt-4 font-semibold">
                      <T>2. Choose your refill limits</T>
                    </h4>
                    <p class="text-sm text-muted-foreground">
                      <T>
                        When your balance falls below the threshold, add your
                        chosen amount. The monthly limit includes tax and resets
                        on the first day of each month (UTC).
                      </T>
                    </p>
                    <div class="grid gap-3 sm:grid-cols-3">
                      <label for={`${prefix()}-threshold`} class="text-sm">
                        <T>Balance threshold (USD)</T>
                        <Input
                          id={`${prefix()}-threshold`}
                          type="text"
                          inputmode="decimal"
                          value={threshold()}
                          onInput={(e) => {
                            setThreshold(e.currentTarget.value)
                            updateDirty("thresholdCents", e.currentTarget.value)
                          }}
                        />
                      </label>
                      <label for={`${prefix()}-amount`} class="text-sm">
                        <T>Top-up amount (USD)</T>
                        <Input
                          id={`${prefix()}-amount`}
                          type="text"
                          inputmode="decimal"
                          value={amount()}
                          onInput={(e) => {
                            setAmount(e.currentTarget.value)
                            updateDirty("amountCents", e.currentTarget.value)
                          }}
                        />
                      </label>
                      <label for={`${prefix()}-budget`} class="text-sm">
                        <T>Monthly auto-top-up budget (USD)</T>
                        <Input
                          id={`${prefix()}-budget`}
                          type="text"
                          inputmode="decimal"
                          value={budget()}
                          placeholder=""
                          onInput={(e) => {
                            setBudget(e.currentTarget.value)
                            updateDirty(
                              "monthlyBudgetCents",
                              e.currentTarget.value
                            )
                          }}
                        />
                      </label>
                    </div>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Top-ups must be $25–$1,000. Your monthly limit must
                        cover at least one top-up, up to $10,000.
                      </T>
                    </p>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        This limit caps what auto-top-up charges your card each
                        calendar month (UTC), tax included. A top-up runs only
                        if its full charge fits in what is left. Spending
                        credits already in your wallet is not limited.
                      </T>
                    </p>
                    <h4 class="border-t pt-4 font-semibold">
                      <Show
                        when={current().enabled}
                        fallback={<T>3. Turn on auto-top-up</T>}
                      >
                        <T>3. Save your changes</T>
                      </Show>
                    </h4>
                    <Show when={!current().enabled}>
                      <label class="flex min-h-11 cursor-pointer items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={consent()}
                          onChange={(e) => setConsent(e.currentTarget.checked)}
                          class="mt-1"
                        />
                        <span>
                          <T>
                            I authorize Ditto to charge my saved payment method
                            automatically, including while I am away, up to the
                            monthly budget I set.
                          </T>
                        </span>
                      </label>
                    </Show>
                    <div class="flex flex-wrap gap-2">
                      <Button
                        type="submit"
                        class="min-h-11 w-full sm:w-auto"
                        disabled={
                          !actionReady() ||
                          !valid() ||
                          !current().paymentMethodReady ||
                          (!current().enabled && !consent())
                        }
                      >
                        <Show
                          when={current().enabled}
                          fallback={<T>Enable auto-top-up</T>}
                        >
                          <T>Save auto-top-up limits</T>
                        </Show>
                      </Button>
                    </div>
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
      </SettingsGroup>
    </Show>
  )
}

const AutoTopUpCard: Component<AutoTopUpCardProps> = (props) => (
  <Show when={!isNativePlatform() && !import.meta.env.VITE_SIMULATOR}>
    <WebAutoTopUpCard
      companyId={props.companyId}
      openRequest={props.openRequest}
    />
  </Show>
)

export default AutoTopUpCard
