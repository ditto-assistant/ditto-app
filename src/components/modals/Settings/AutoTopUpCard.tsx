import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Component, createEffect, createSignal, Show } from "solid-js"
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
import { V2SettingsGroup } from "@/components/v2/V2SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { isNativePlatform } from "@/lib/platform"
import { notifyError } from "@/lib/errors"
import { hasErrorStatus } from "@/types/errors"

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`

/** Web only. Saving a Stripe payment method never enables automatic charges. */
const WebAutoTopUpCard: Component<{ companyId?: string }> = (props) => {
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
  let identity = ""
  createEffect(() => {
    const next = `${user()?.uid ?? ""}:${props.companyId ?? "personal"}`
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
    }
  })
  const adopt = (next: AutoTopUp) => {
    setConfig(next)
    if (!dirty()) {
      setAmount(String(next.amountCents / 100))
      setThreshold(String(next.thresholdCents / 100))
      setBudget(
        next.monthlyBudgetCents ? String(next.monthlyBudgetCents / 100) : ""
      )
    }
  }
  // Effect reads don't subscribe any outer Suspense boundary. Preserve drafts
  // on refresh; drop financial state immediately when identity/access changes.
  createEffect(() => {
    if (hasErrorStatus(query.error, 401) || hasErrorStatus(query.error, 403)) {
      setConfig(undefined)
      setConsent(false)
      setEditing(false)
      setAmount("25")
      setThreshold("5")
      setBudget("")
      setDirty(false)
    } else if (query.isSuccess && query.data) {
      adopt(query.data)
    }
  })
  const limits = () => ({
    amountCents: autoTopUpDollarsToCents(amount()),
    thresholdCents: autoTopUpDollarsToCents(threshold()),
    monthlyBudgetCents: autoTopUpDollarsToCents(budget()),
  })
  const updateDirty = () => {
    const current = config()
    const next = limits()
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
  const actionReady = () =>
    !!config() &&
    config()?.status !== "unavailable" &&
    !query.isError &&
    !query.isPending &&
    !busy()
  const report = (error: unknown) => {
    const displayed = notifyError(error, t, {
      operation: t(msg("Unable to update auto-top-up")),
      where: "Settings › Usage › Automatic credit top-ups",
    })
    setFailure(displayed.message)
  }
  const save = async (enable: boolean) => {
    if (!actionReady()) return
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
    setBusy(true)
    setFailure("")
    try {
      const updated = await updateAutoTopUp(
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
      // Keep the authoritative response with the payer that authorized it.
      queryClient.setQueryData(queryKey, updated)
      if (snapshot !== identity) return
      setDirty(false)
      setConsent(false)
      // The mutation response is authoritative; polling can refresh it later.
      adopt(updated)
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
      if (snapshot === identity) window.location.assign(session.url)
    } catch (error) {
      if (snapshot === identity) report(error)
    } finally {
      if (snapshot === identity) setBusy(false)
    }
  }
  const prefix = () => `auto-top-up-${props.companyId ?? "personal"}`
  return (
    <Show when={query.isError || config()?.status !== "unavailable"}>
      <V2SettingsGroup
        title={<T>Automatic credit top-ups</T>}
        description={
          <T>
            Automatically add credits when your balance runs low. Off until you
            opt in.
          </T>
        }
      >
        <div class="space-y-3 p-4">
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
          <Show when={config()?.status !== "unavailable" && config()}>
            {(current) => (
              <>
                <p role="status" class="text-sm">
                  <Show
                    when={current().pending || current().status === "pending"}
                    fallback={
                      <Show
                        when={current().status === "requires_action"}
                        fallback={
                          <Show
                            when={current().status === "failed"}
                            fallback={
                              <Show
                                when={current().status === "budget_exhausted"}
                                fallback={
                                  <Show
                                    when={current().enabled}
                                    fallback={<T>Auto-top-up is off.</T>}
                                  >
                                    <T>Auto-top-up is on.</T>
                                  </Show>
                                }
                              >
                                <T>
                                  Monthly auto-top-up budget reached. Increase
                                  your budget or buy credits manually.
                                </T>
                              </Show>
                            }
                          >
                            <T>
                              The automatic payment failed. Check your payment
                              method. Credits are added only after payment
                              succeeds.
                            </T>
                          </Show>
                        }
                      >
                        <T>
                          Your bank requires authentication. Update your payment
                          method in Stripe before enabling auto-top-up again.
                        </T>
                      </Show>
                    }
                  >
                    <T>
                      A top-up payment is pending. Credits are added after
                      payment succeeds. Disabling stops future charges; a
                      payment already in progress may still complete.
                    </T>
                  </Show>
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
                    aria-expanded={editing()}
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
                      fallback={<T>Configure auto-top-up</T>}
                    >
                      <T>Hide configuration</T>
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
                    <p class="text-sm text-muted-foreground">
                      <T>
                        Buy overage credits at face value when this balance
                        falls below your threshold, plus applicable tax. Your
                        monthly auto-top-up budget includes tax and resets at
                        the start of each calendar month in UTC.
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
                            updateDirty()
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
                            updateDirty()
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
                            updateDirty()
                          }}
                        />
                      </label>
                    </div>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        Each top-up must be $25–$1,000. Set a monthly budget
                        between one top-up and $10,000. The threshold cannot
                        exceed the top-up amount.
                      </T>
                    </p>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        The recharge budget limits new automatic purchases. It
                        does not cap spending from credits you already own. Set
                        a separate usage budget to limit execution.
                      </T>
                    </p>
                    <Show when={!current().enabled}>
                      <label class="flex items-start gap-2 text-sm">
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
                        type="button"
                        variant="outline"
                        disabled={!actionReady()}
                        onClick={() => void setup()}
                      >
                        <Show
                          when={current().paymentMethodReady}
                          fallback={<T>Set up payment method in Stripe</T>}
                        >
                          <T>Update payment method in Stripe</T>
                        </Show>
                      </Button>
                      <Button
                        type="submit"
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
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Save a reusable payment method in Stripe, then return
                          here to enable auto-top-up. Setting up a card does not
                          enable automatic charges.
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
      </V2SettingsGroup>
    </Show>
  )
}

const AutoTopUpCard: Component<{ companyId?: string }> = (props) => (
  <Show when={!isNativePlatform() && !import.meta.env.VITE_SIMULATOR}>
    <WebAutoTopUpCard companyId={props.companyId} />
  </Show>
)

export default AutoTopUpCard
