import { type Component, createEffect, createSignal, For, Show } from "solid-js"
import {
  type BillingResources,
  capacityQuantity,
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
    case "inference":
      return t(msg("Inference credits"))
    case "active_workflow":
      return t(msg("Active workflows"))
    case "saved_workflow":
      return t(msg("Saved workflows"))
    case "company":
      return t(msg("Orgs"))
    case "voice":
      return t(msg("Voice minutes"))
    case "memory_save":
      return t(msg("Standard memory saves"))
    case "memory_read":
      return t(msg("Memory retrieval units"))
    case "tool_action":
      return t(msg("Independent tool actions"))
    case "object_storage":
      return t(msg("Object storage (GB-month)"))
    case "managed_object_bytes":
      return t(msg("Storage (GB)"))
    case "indexed_memories":
      return t(msg("Retained indexed-memory units"))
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
export function resourceQuantityText(
  resource: string,
  unit: string,
  value: number,
  creditUnitsPerUSD: number
): string {
  if (unit === "credit_unit")
    return `$${(value / creditUnitsPerUSD).toFixed(2)}`
  const quantity =
    unit === "active_second" ? value / 60 : capacityQuantity(resource, value)
  return quantity.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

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
  const hasRetainedMemoryCapacity = () => {
    const current = billing.snapshot()
    return [...(current?.capacities ?? []), ...(current?.resources ?? [])].some(
      (resource) => resource.resource === "indexed_memories"
    )
  }
  const capacitySummary = () =>
    t(
      hasRetainedMemoryCapacity()
        ? msg(
            "Storage, retained memories and workflows have separate capacity limits."
          )
        : msg("Storage and workflows have separate capacity limits.")
    )
  const capacityTiming = () =>
    t(
      hasRetainedMemoryCapacity()
        ? msg(
            "Storage, retained memories and workflow limits are concurrent capacities."
          )
        : msg("Storage and workflow limits are concurrent capacities.")
    )
  const [budget, setBudget] = createSignal("")
  const [overage, setOverage] = createSignal(false)
  const [hosting, setHosting] = createSignal(false)
  const [hostingDirty, setHostingDirty] = createSignal(false)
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
          current.wallet.hostingSpendEnabled,
        ])
      : ""
  }
  const spendingConflict = () => dirty() && draftSettings() !== settingsKey()
  let payer = ""
  createEffect(() => {
    const current = billing.snapshot()
    const nextPayer = current ? `${current.payerScope}:${current.payerId}` : ""
    if (nextPayer !== payer) {
      payer = nextPayer
      setDirty(false)
      setBudget("")
      setOverage(false)
      setHosting(false)
      setHostingDirty(false)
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
      setHosting(current.wallet.hostingSpendEnabled ?? false)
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
    return current
      ? dollarsToCreditUnits(budget(), current.creditUnitsPerUSD)
      : null
  }
  const hostingControlVisible = () =>
    billing.snapshot()?.status === "active" &&
    billing.snapshot()?.wallet.hostingSpendEnabled !== undefined
  const invalidHostingConsent = () =>
    hostingDirty() &&
    hostingControlVisible() &&
    hosting() &&
    (!overage() || budgetCreditUnits() === 0)
  const reloadLimits = async () => {
    if (busy() || !spendingConflict()) return
    const owner = payer
    setBusy(true)
    try {
      const result = await billing.query.refetch()
      const fresh = result?.data
      if (
        owner !== payer ||
        !result?.isSuccess ||
        !fresh ||
        `${fresh.payerScope}:${fresh.payerId}` !== owner ||
        settingsKey(fresh) !== settingsKey()
      )
        return
      setHostingDirty(false)
      setDirty(false)
    } catch (error) {
      if (owner === payer)
        notifyError(error, t, {
          operation: t(msg("Unable to reload current limits")),
          where: "Settings › Usage",
        })
    } finally {
      if (owner === payer) setBusy(false)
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
      invalidHostingConsent() ||
      spendingConflict()
    )
      return
    const owner = payer
    const savedBudget = budget()
    const savedOverage = overage()
    const savedHosting = hosting()
    const saveHosting =
      hostingControlVisible() &&
      (hostingDirty() || !savedOverage || units === 0)
    setBusy(true)
    try {
      await updateResourceSpending(
        {
          overageEnabled: savedOverage,
          spendingBudgetCreditUnits: units,
          ...(saveHosting
            ? { hostingSpendEnabled: savedHosting && savedOverage && units > 0 }
            : {}),
        },
        props.companyId
      )
      if (owner !== payer) return
      const result = await billing.query.refetch()
      if (owner !== payer) return
      const refreshed = result?.data
      const savedAsSent =
        !!refreshed &&
        refreshed.payerScope === current.payerScope &&
        refreshed.payerId === current.payerId &&
        refreshed.creditUnitsPerUSD === current.creditUnitsPerUSD &&
        refreshed.wallet.overageEnabled === savedOverage &&
        refreshed.wallet.spendingBudgetCreditUnits === units &&
        (!saveHosting ||
          (refreshed.wallet.hostingSpendEnabled ?? false) ===
            (savedHosting && savedOverage && units > 0))
      if (savedAsSent) {
        setDraftSettings(settingsKey(refreshed))
        if (
          budget() === savedBudget &&
          overage() === savedOverage &&
          hosting() === savedHosting
        ) {
          setHostingDirty(false)
          setDirty(false)
        }
      } else if (
        result?.isSuccess &&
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
      if (owner === payer)
        notifyError(error, t, {
          operation: t(msg("Unable to save the usage budget")),
          where: "Settings › Usage",
        })
    } finally {
      if (owner === payer) setBusy(false)
    }
  }
  const money = (current: BillingResources, value: number) =>
    `$${((Math.sign(value) * Math.round(Math.abs(value) / (current.creditUnitsPerUSD / 100))) / 100).toFixed(2)}`
  const ready = () =>
    !!billing.snapshot() && billing.snapshot()?.status !== "unavailable"
  return (
    <Show when={ready() || billing.query.isError}>
      <V2SettingsGroup
        title={
          billing.snapshot()?.billingModel === "flexible_credits" ? (
            <T>Flexible usage and spending</T>
          ) : (
            <T>Resource allowances and overage</T>
          )
        }
        description={
          <Show
            when={billing.snapshot()?.billingModel === "flexible_credits"}
            fallback={
              <T>
                Included resource buckets stay separate. Purchased credits fund
                authorized overage across resources.
              </T>
            }
          >
            <Show
              when={
                billing.snapshot()?.purchaseType === "free" ||
                billing.snapshot()?.purchaseType === "deposit"
              }
              fallback={
                <T>
                  One shared credit allowance funds usage across resources.
                  <Var>{capacitySummary()}</Var>
                </T>
              }
            >
              <T>
                Your wallet funds usage. There is no monthly credit reset.
                <Var>{capacitySummary()}</Var>
              </T>
            </Show>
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
                <p class="text-sm font-medium">
                  {current().planName}
                  <Show when={current().payerScope === "company"}>
                    {" "}
                    ·{" "}
                    <T>
                      <Var>{current().paidSeats}</Var> paid seats, pooled
                    </T>
                  </Show>
                </p>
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
                      . <Var>{capacityTiming()}</Var>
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
                  each={current().resources.filter(
                    (resource) =>
                      resource.resource !== "object_storage" &&
                      current().billingModel !== "flexible_credits"
                  )}
                >
                  {(resource) => (
                    <div class="space-y-1">
                      <div class="flex flex-wrap justify-between gap-2 text-sm">
                        <span>
                          {resourceBillingLabel(resource.resource, t)}
                        </span>
                        <span>
                          <T>
                            <Var>
                              {resourceQuantityText(
                                resource.resource,
                                resource.quantityUnit,
                                resource.used,
                                current().creditUnitsPerUSD
                              )}
                            </Var>{" "}
                            used of{" "}
                            <Var>
                              {resourceQuantityText(
                                resource.resource,
                                resource.quantityUnit,
                                resource.included,
                                current().creditUnitsPerUSD
                              )}
                            </Var>
                          </T>
                        </span>
                      </div>
                      <Show when={resource.included > 0}>
                        <progress
                          class="h-2 w-full"
                          aria-label={resourceBillingLabel(
                            resource.resource,
                            t
                          )}
                          max={resource.included}
                          value={Math.min(
                            resource.included,
                            resource.used + resource.reserved
                          )}
                        />
                      </Show>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Reserved:{" "}
                          <Var>
                            {resourceQuantityText(
                              resource.resource,
                              resource.quantityUnit,
                              resource.reserved,
                              current().creditUnitsPerUSD
                            )}
                          </Var>
                          . Remaining:{" "}
                          <Var>
                            {resourceQuantityText(
                              resource.resource,
                              resource.quantityUnit,
                              resource.remaining,
                              current().creditUnitsPerUSD
                            )}
                          </Var>
                          .
                        </T>
                      </p>
                    </div>
                  )}
                </For>
                <Show
                  when={
                    !current().storageUsage &&
                    current().resources.find(
                      (resource) => resource.resource === "object_storage"
                    )
                  }
                >
                  {(storage) => (
                    <p class="text-sm">
                      <T>
                        Excess storage billed this period:{" "}
                        <Var>
                          {(
                            storage().usedDecimal ?? storage().used
                          ).toLocaleString(undefined, {
                            maximumFractionDigits: 6,
                          })}
                        </Var>{" "}
                        GB-month. Included storage is the capacity shown below.
                      </T>
                    </p>
                  )}
                </Show>
                <Show when={current().storageUsage}>
                  {(storage) => (
                    <div class="space-y-1 text-sm">
                      <p>
                        <T>
                          Physical storage:{" "}
                          <Var>
                            {(
                              storage().usedBytes / 1_000_000_000
                            ).toLocaleString(undefined, {
                              maximumFractionDigits: 3,
                            })}
                          </Var>{" "}
                          GB. Reserved uploads:{" "}
                          <Var>
                            {(
                              storage().reservedBytes / 1_000_000_000
                            ).toLocaleString(undefined, {
                              maximumFractionDigits: 3,
                            })}
                          </Var>{" "}
                          GB.
                        </T>
                      </p>
                      <Show
                        when={
                          storage().databaseBytes !== undefined &&
                          storage().objectBytes !== undefined
                        }
                      >
                        <p>
                          <T>
                            Database storage:{" "}
                            <Var>
                              {(
                                (storage().databaseBytes ?? 0) / 1_000_000_000
                              ).toLocaleString(undefined, {
                                maximumFractionDigits: 3,
                              })}
                            </Var>{" "}
                            GB. Object storage:{" "}
                            <Var>
                              {(
                                (storage().objectBytes ?? 0) / 1_000_000_000
                              ).toLocaleString(undefined, {
                                maximumFractionDigits: 3,
                              })}
                            </Var>{" "}
                            GB. Both count toward stored usage.
                          </T>
                        </p>
                      </Show>
                      <Show
                        when={
                          storage().includedRetentionBytes !== undefined &&
                          storage().softQuotaBytes !== undefined
                        }
                      >
                        <p>
                          <T>
                            Included storage:{" "}
                            <Var>
                              {(
                                (storage().includedRetentionBytes ?? 0) /
                                1_000_000_000
                              ).toLocaleString()}
                            </Var>{" "}
                            GB. Initial storage quota:{" "}
                            <Var>
                              {(
                                (storage().softQuotaBytes ?? 0) / 1_000_000_000
                              ).toLocaleString()}
                            </Var>{" "}
                            GB. Storage above the included amount consumes
                            credits monthly.
                          </T>
                        </p>
                        <Show
                          when={
                            storage().overageCreditUnitsPerGBMonth !== undefined
                          }
                        >
                          <p>
                            <T>
                              Storage overage:{" "}
                              <Var>
                                {money(
                                  current(),
                                  storage().overageCreditUnitsPerGBMonth ?? 0
                                )}
                              </Var>{" "}
                              in usage credits per GB-month. Flex, Plus and Pro
                              can exceed the initial quota with funded storage,
                              spending consent and budget.
                            </T>
                          </p>
                        </Show>
                      </Show>
                      <p>
                        <T>
                          Storage this period:{" "}
                          <Var>
                            {storage().usedGBMonths.toLocaleString(undefined, {
                              maximumFractionDigits: 6,
                            })}
                          </Var>{" "}
                          GB-month. Excess above included storage:{" "}
                          <Var>
                            {storage().excessGBMonths.toLocaleString(
                              undefined,
                              { maximumFractionDigits: 6 }
                            )}
                          </Var>{" "}
                          GB-month. Charged:{" "}
                          <Var>
                            {money(current(), storage().chargedCreditUnits)}
                          </Var>
                          .
                        </T>
                      </p>
                      <Show when={!storage().reconciled}>
                        <p role="status">
                          <T>
                            Storage inventory is being reconciled. New uploads
                            wait until stored objects are accounted for.
                          </T>
                        </p>
                      </Show>
                    </div>
                  )}
                </Show>
                <For each={current().capacities}>
                  {(capacity) => (
                    <div class="space-y-1">
                      <div class="flex flex-wrap justify-between gap-2 text-sm">
                        <span>
                          {resourceBillingLabel(capacity.resource, t)}
                        </span>
                        <span>
                          {resourceQuantityText(
                            capacity.resource,
                            "",
                            capacity.used,
                            current().creditUnitsPerUSD
                          )}{" "}
                          /{" "}
                          {capacity.limit < 0
                            ? t(msg("Unlimited"))
                            : resourceQuantityText(
                                capacity.resource,
                                "",
                                capacity.limit,
                                current().creditUnitsPerUSD
                              )}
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
                        <Show
                          when={current().billingModel === "flexible_credits"}
                          fallback={
                            <T>
                              Allow paid overage after an included resource
                              bucket is exhausted
                            </T>
                          }
                        >
                          <Show
                            when={
                              current().purchaseType === "free" ||
                              current().purchaseType === "deposit"
                            }
                            fallback={
                              <T>
                                Allow purchased credits to fund usage after the
                                included allowance is exhausted
                              </T>
                            }
                          >
                            <T>
                              Authorize paid storage beyond the included
                              allowance within this budget (Flex or a
                              subscription required)
                            </T>
                          </Show>
                        </Show>
                      </span>
                    </label>
                    <Show
                      when={
                        current().purchaseType === "free" ||
                        current().purchaseType === "deposit"
                      }
                    >
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Existing wallet credits fund ordinary usage without
                          enabling paid storage overage. Auto-top-up is a
                          separate optional authorization.
                        </T>
                      </p>
                    </Show>
                    <Show when={hostingControlVisible()}>
                      <label class="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={hosting()}
                          onChange={(event) => {
                            setHosting(event.currentTarget.checked)
                            setHostingDirty(true)
                            setDirty(true)
                          }}
                        />
                        <span>
                          <T>
                            Authorize hosted apps to spend this payer's
                            purchased credits within the monthly usage budget
                          </T>
                        </span>
                      </label>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Public visits to your hosted apps use your credits.
                          Hosting requires separate consent, paid overage
                          enabled, and a positive usage budget. Visitors are not
                          charged.
                        </T>
                      </p>
                    </Show>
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
                        budgetCreditUnits() === null ||
                        invalidHostingConsent()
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
