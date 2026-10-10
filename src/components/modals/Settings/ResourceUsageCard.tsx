import { type Component, createEffect, createSignal, For, Show } from "solid-js"
import {
  type BillingResources,
  dollarsToCreditUnits,
  updateResourceSpending,
} from "@/api/billingResources"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { V2SettingsGroup } from "@/components/v2/V2SettingsPrimitives"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { isNativePlatform } from "@/lib/platform"

export function resourceBillingLabel(
  key: string,
  t: ReturnType<typeof useT>
): string {
  switch (key) {
    case "active_workflow":
      return t(msg("Active workflows"))
    case "saved_workflow":
      return t(msg("Saved workflows"))
    case "company":
      return t(msg("Orgs"))
    case "space":
      return t(msg("Spaces"))
    case "published_site":
      return t(msg("Published sites"))
    case "inference_endpoint":
      return t(msg("Inference endpoints"))
    case "active_code_app":
      return t(msg("Active Code apps"))
    case "app":
      return t(msg("Developer-distribution apps"))
    case "teleport_capsule":
      return t(msg("Teleport capsules"))
    default:
      return key
  }
}
/** Storage is not billed or metered per plan, so its catalog capacity is not shown. */
export const displayedCapacity = (resource: string) =>
  resource !== "managed_object_bytes"

// Compare the displayed decimal exactly: float equality can collapse a nearby
// edited cap into the same value and authorize credit units the user did not enter.
function canonicalBudgetInput(value: string): string | null {
  const input = value.trim()
  if (input.length > 100 || !/^\d+(?:\.\d{1,18})?$/.test(input)) return null
  const [whole, fraction = ""] = input.split(".")
  const normalizedWhole = whole!.replace(/^0+(?=\d)/, "")
  const normalizedFraction = fraction.replace(/0+$/, "")
  return normalizedFraction
    ? `${normalizedWhole}.${normalizedFraction}`
    : normalizedWhole
}

const ResourceUsageCard: Component<{
  companyId?: string
  canManage?: boolean
}> = (props) => {
  const t = useT()
  const billing = useResourceBilling(() => props.companyId)
  const [budget, setBudget] = createSignal("")
  const [overage, setOverage] = createSignal(false)
  const [dirty, setDirty] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [draftSettings, setDraftSettings] = createSignal("")
  const settingsKey = (current = billing.snapshot()) => {
    return current
      ? JSON.stringify([
          current.payerScope,
          current.payerId,
          current.creditUnitsPerUSD,
          current.wallet.spendingBudgetCreditUnits,
          current.wallet.overageEnabled,
        ])
      : ""
  }
  const spendingConflict = () => dirty() && draftSettings() !== settingsKey()
  let payer = ""
  // Bumped on every payer change, so a save started before A->B->A is stale.
  let payerGeneration = 0
  createEffect(() => {
    const current = billing.snapshot()
    const nextPayer = current ? `${current.payerScope}:${current.payerId}` : ""
    if (nextPayer !== payer) {
      payer = nextPayer
      payerGeneration++
      setDirty(false)
      setBudget("")
      setOverage(false)
      setBusy(false)
    }
    if (current && !dirty()) {
      setDraftSettings(settingsKey())
      setBudget(
        String(
          current.wallet.spendingBudgetCreditUnits / current.creditUnitsPerUSD
        )
      )
      setOverage(current.wallet.overageEnabled)
    }
  })
  const budgetCreditUnits = () => {
    const current = billing.snapshot()
    const displayed = current
      ? String(
          current.wallet.spendingBudgetCreditUnits / current.creditUnitsPerUSD
        )
      : ""
    const canonical = canonicalBudgetInput(budget())
    if (
      current &&
      Number.isSafeInteger(current.wallet.spendingBudgetCreditUnits) &&
      (budget() === displayed ||
        (canonical !== null && canonical === canonicalBudgetInput(displayed)))
    )
      return current.wallet.spendingBudgetCreditUnits
    if (!current) return null
    const units = dollarsToCreditUnits(budget(), current.creditUnitsPerUSD)
    return units !== null && Number.isSafeInteger(units) ? units : null
  }
  const reloadLimits = async () => {
    if (busy() || !spendingConflict()) return
    const owner = payerGeneration
    const ownerPayer = payer
    setBusy(true)
    try {
      const result = await billing.query.refetch()
      const fresh = result?.data
      if (
        owner !== payerGeneration ||
        !result?.isSuccess ||
        !fresh ||
        `${fresh.payerScope}:${fresh.payerId}` !== ownerPayer ||
        settingsKey(fresh) !== settingsKey()
      )
        return
      setDirty(false)
    } catch (error) {
      if (owner === payerGeneration)
        notifyError(error, t, {
          operation: t(msg("Unable to reload current limits")),
          where: "Settings › Usage",
        })
    } finally {
      if (owner === payerGeneration) setBusy(false)
    }
  }
  const saveBudget = async () => {
    const current = billing.snapshot()
    const units = budgetCreditUnits()
    if (
      !current ||
      !current.enabled ||
      billing.query.isError ||
      busy() ||
      units === null ||
      spendingConflict()
    )
      return
    const owner = payerGeneration
    const savedBudget = budget()
    const savedOverage = overage()
    setBusy(true)
    try {
      await updateResourceSpending(
        {
          overageEnabled: savedOverage,
          spendingBudgetCreditUnits: units,
        },
        props.companyId
      )
      if (owner !== payerGeneration) return
      const result = await billing.query.refetch()
      if (owner !== payerGeneration) return
      const refreshed = result?.data
      const savedAsSent =
        !!refreshed &&
        refreshed.payerScope === current.payerScope &&
        refreshed.payerId === current.payerId &&
        refreshed.creditUnitsPerUSD === current.creditUnitsPerUSD &&
        refreshed.wallet.overageEnabled === savedOverage &&
        refreshed.wallet.spendingBudgetCreditUnits === units
      if (savedAsSent) {
        setDraftSettings(settingsKey(refreshed))
        if (budget() === savedBudget && overage() === savedOverage)
          setDirty(false)
      } else if (!result?.isSuccess) {
        // The save committed; adopt it as the baseline so a later refresh that
        // shows it is not mistaken for a change made elsewhere.
        setDraftSettings(
          settingsKey({
            ...current,
            wallet: {
              ...current.wallet,
              overageEnabled: savedOverage,
              spendingBudgetCreditUnits: units,
            },
          })
        )
        if (budget() === savedBudget && overage() === savedOverage)
          setDirty(false)
      } else if (
        result.isSuccess &&
        refreshed?.payerScope === current.payerScope &&
        refreshed?.payerId === current.payerId &&
        refreshed?.creditUnitsPerUSD === current.creditUnitsPerUSD
      ) {
        notifyError(
          new Error(
            "The refreshed spending settings did not match the saved budget."
          ),
          t,
          {
            operation: t(msg("Unable to save the usage budget")),
            where: "Settings › Usage",
          }
        )
      }
    } catch (error) {
      if (owner === payerGeneration)
        notifyError(error, t, {
          operation: t(msg("Unable to save the usage budget")),
          where: "Settings › Usage",
        })
    } finally {
      if (owner === payerGeneration) setBusy(false)
    }
  }
  const money = (current: BillingResources, value: number) =>
    `$${((Math.sign(value) * Math.round(Math.abs(value) / (current.creditUnitsPerUSD / 100))) / 100).toFixed(2)}`
  const ready = () =>
    !!billing.snapshot() && billing.snapshot()?.status !== "unavailable"
  return (
    <Show when={ready() || billing.query.isError}>
      <V2SettingsGroup
        title={<T>Flexible usage and spending</T>}
        description={
          <Show
            when={
              billing.snapshot()?.purchaseType === "free" ||
              billing.snapshot()?.purchaseType === "deposit"
            }
            fallback={
              <T>One shared credit allowance funds usage across resources.</T>
            }
          >
            <T>Your wallet funds usage. There is no monthly credit reset.</T>
          </Show>
        }
      >
        <div class="space-y-4 p-4">
          <Show when={billing.query.isError}>
            <p role="alert">
              <T>
                Resource usage could not be refreshed. Financial changes remain
                disabled.
              </T>
            </p>
            <Button
              variant="outline"
              onClick={() => void billing.query.refetch()}
            >
              <T>Try again</T>
            </Button>
          </Show>
          <Show when={billing.snapshot()}>
            {(current) => (
              <>
                <p class="text-sm font-medium">{current().planName}</p>
                <Show
                  when={
                    current().status === "payment_required" ||
                    current().status === "unfunded"
                  }
                >
                  <p role="alert" class="text-sm">
                    <T>
                      A paid plan is required before new funded work can run.
                      Existing data remains available for reading, export and
                      deletion.
                    </T>
                  </p>
                </Show>
                <Show when={current().status === "legacy"}>
                  <p class="text-sm">
                    <T>
                      Your legacy flexible credits and existing contract
                      continue. New pricing applies only after a voluntary plan
                      change.
                    </T>
                  </p>
                </Show>
                <Show when={current().wallet.paymentHold}>
                  <p role="alert">
                    <T>
                      A refunded or disputed payment needs reconciliation before
                      new funded work. Existing data remains available for
                      reading, export and deletion.
                    </T>
                  </p>
                </Show>
                <Show
                  when={
                    current().periodEnd &&
                    current().purchaseType !== "free" &&
                    current().purchaseType !== "deposit"
                  }
                >
                  <p class="text-xs text-muted-foreground">
                    <T>
                      This usage allowance period ends:{" "}
                      <Var>
                        {new Date(current().periodEnd).toLocaleString()}
                      </Var>
                      .
                    </T>
                  </p>
                </Show>
                <Show when={current().flexibleAllowance}>
                  {(allowance) => (
                    <div class="space-y-2 text-sm">
                      <h4 class="font-medium">
                        <T>Flexible usage allowance</T>
                      </h4>
                      <p>
                        <T>
                          <Var>{money(current(), allowance().used)}</Var> used
                          of <Var>{money(current(), allowance().granted)}</Var>.
                          Reserved:{" "}
                          <Var>{money(current(), allowance().reserved)}</Var>.
                          Remaining:{" "}
                          <Var>{money(current(), allowance().remaining)}</Var>.
                        </T>
                      </p>
                      <progress
                        class="h-2 w-full"
                        aria-label={t(msg("Flexible usage allowance"))}
                        max={allowance().granted || 1}
                        value={Math.min(
                          allowance().granted || 1,
                          allowance().used + allowance().reserved
                        )}
                      />
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Included credits are shared across inference, memory,
                          voice, tools and workflow execution. Memory embeddings
                          are part of the parent operation's charge.
                        </T>
                      </p>
                    </div>
                  )}
                </Show>
                <For
                  each={current().capacities.filter((capacity) =>
                    displayedCapacity(capacity.resource)
                  )}
                >
                  {(capacity) => (
                    <div class="space-y-1">
                      <div class="flex flex-wrap justify-between gap-2 text-sm">
                        <span>
                          {resourceBillingLabel(capacity.resource, t)}
                        </span>
                        <span>
                          {capacity.used.toLocaleString()} /{" "}
                          {capacity.limit < 0
                            ? t(msg("Unlimited"))
                            : capacity.limit.toLocaleString()}
                        </span>
                      </div>
                      <Show when={capacity.limit > 0}>
                        <progress
                          class="h-2 w-full"
                          aria-label={resourceBillingLabel(
                            capacity.resource,
                            t
                          )}
                          max={capacity.limit || 1}
                          value={Math.min(
                            capacity.limit || 1,
                            capacity.used + capacity.reserved
                          )}
                        />
                      </Show>
                      <Show when={capacity.graceUntil}>
                        <p class="text-xs text-muted-foreground">
                          <T>
                            Capacity grace ends{" "}
                            <Var>
                              {new Date(capacity.graceUntil!).toLocaleString()}
                            </Var>
                            . Reads, exports and deletion stay available.
                          </T>
                        </p>
                      </Show>
                    </div>
                  )}
                </For>
                <Show when={!props.companyId || !current().ownerFunded}>
                  <dl class="grid grid-cols-2 gap-2 text-sm">
                    <dt>
                      <T>Purchased-credit balance</T>
                    </dt>
                    <dd>{money(current(), current().wallet.balance)}</dd>
                    <dt>
                      <T>Reserved for running work</T>
                    </dt>
                    <dd>{money(current(), current().wallet.reserved)}</dd>
                    <dt>
                      <T>Available for new work</T>
                    </dt>
                    <dd>{money(current(), current().wallet.available)}</dd>
                    <Show when={current().wallet.debt > 0}>
                      <dt>
                        <T>Outstanding usage debt</T>
                      </dt>
                      <dd>{money(current(), current().wallet.debt)}</dd>
                    </Show>
                  </dl>
                </Show>
                <Show
                  when={
                    (props.canManage ?? !props.companyId) &&
                    !isNativePlatform() &&
                    current().enabled &&
                    current().purchaseType !== "free" &&
                    current().purchaseType !== "deposit" &&
                    !(props.companyId && current().ownerFunded)
                  }
                >
                  <form
                    class="space-y-3 border-t pt-3"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void saveBudget()
                    }}
                  >
                    <label class="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={overage()}
                        onChange={(e) => {
                          setOverage(e.currentTarget.checked)
                          setDirty(true)
                        }}
                      />
                      <span>
                        <T>
                          Allow purchased credits to fund usage after the
                          included allowance is exhausted
                        </T>
                      </span>
                    </label>
                    <label class="block text-sm">
                      <T>Monthly paid usage budget (USD)</T>
                      <Input
                        inputmode="decimal"
                        value={budget()}
                        onInput={(e) => {
                          setBudget(e.currentTarget.value)
                          setDirty(true)
                        }}
                      />
                    </label>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        This caps paid overage execution, including reserved
                        work. A $0 budget blocks paid overage while included
                        allowances remain available. The automatic recharge
                        budget separately caps new payment charges.
                      </T>
                    </p>
                    <Show when={spendingConflict()}>
                      <p role="alert" class="text-sm">
                        <T>
                          Spending settings changed elsewhere. Reload current
                          limits before saving.
                        </T>
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy()}
                        onClick={() => void reloadLimits()}
                      >
                        <T>Reload current limits</T>
                      </Button>
                    </Show>
                    <Button
                      type="submit"
                      disabled={
                        spendingConflict() ||
                        busy() ||
                        billing.query.isError ||
                        budgetCreditUnits() === null
                      }
                    >
                      <T>Save usage budget</T>
                    </Button>
                  </form>
                </Show>
              </>
            )}
          </Show>
        </div>
      </V2SettingsGroup>
    </Show>
  )
}

export default ResourceUsageCard
