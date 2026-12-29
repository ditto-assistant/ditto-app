import { type Component, createEffect, createSignal, For, Show } from "solid-js"
import { type BillingResources } from "@/api/billingResources"
import { FLAG_WEEKLY_SUBSCRIPTION_LIMITS } from "@/api/features"
import { Button } from "@/components/ui/button"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { useCachedFeature } from "@/hooks/useFeatures"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { msg, T, useT, Var } from "@/i18n"
import { formatCredits, formatTimeUntilReset } from "@/lib/billingFormat"
import { resourcePlanDisplayName } from "@/lib/planTierNames"
import UsageForecastSection from "./UsageForecast"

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
    case "agent_email":
      return t(msg("Agent email"))
    default: {
      // The backend can add a resource before the app has a name for it.
      const words = key.replaceAll("_", " ")
      return words.charAt(0).toUpperCase() + words.slice(1)
    }
  }
}
/** Storage is not billed or metered per plan, so its catalog capacity is not shown. */
export const displayedCapacity = (resource: string) =>
  resource !== "managed_object_bytes"
/**
 * Free and Flex include no monthly credits, so the backend reports an all-zero
 * allowance. Shown beside a funded balance, "$0.00 used of $0.00" read as a
 * second, empty balance (DITTO-2647).
 */
const includedAllowance = (current: BillingResources) => {
  const allowance = current.flexibleAllowance
  return allowance &&
    (allowance.granted || allowance.used || allowance.reserved)
    ? allowance
    : undefined
}

const ResourceUsageCard: Component<{
  companyId?: string
  canManage?: boolean
  embedded?: boolean
}> = (props) => {
  const t = useT()
  const billing = useResourceBilling(() => props.companyId)
  const weeklyLimitsEnabled = useCachedFeature(FLAG_WEEKLY_SUBSCRIPTION_LIMITS)
  const pct = (used: number, total: number) =>
    Math.max(0, Math.min(100, Math.round((100 * used) / Math.max(total, 1)))) +
    "%"
  const credits = (value: number) => formatCredits(value, t)
  const activeWeeklyLimit = (current: BillingResources) =>
    weeklyLimitsEnabled() ? current.weeklyLimit : undefined
  const [nowMs, setNowMs] = createSignal(Date.now())
  createEffect(
    () => {
      const current = billing.snapshot()
      return current ? activeWeeklyLimit(current)?.weekEnd : undefined
    },
    (weekEnd) => {
      if (!weekEnd) {
        return
      }
      setNowMs(Date.now())
      const timer = window.setInterval(() => setNowMs(Date.now()), 30_000)
      return () => window.clearInterval(timer)
    }
  )
  const formatResetCountdown = (weekEnd: string) =>
    formatTimeUntilReset(weekEnd, new Date(nowMs()))
  const ready = () =>
    !!billing.snapshot() && billing.snapshot()?.status !== "unavailable"
  const body = () => (
    <div class="space-y-4 p-4">
      <Show when={billing.query.isError}>
        <p role="alert">
          <T>
            Resource usage could not be refreshed. Financial changes remain
            disabled.
          </T>
        </p>
        <Button variant="outline" onClick={() => void billing.query.refetch()}>
          <T>Try again</T>
        </Button>
      </Show>
      <Show when={billing.snapshot()}>
        {(current) => (
          <>
            <p class="text-sm font-medium">
              {resourcePlanDisplayName(current(), t)}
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
                  Your legacy flexible credits and existing contract continue.
                  New pricing applies only after a voluntary plan change.
                </T>
              </p>
            </Show>
            <Show when={current().wallet.paymentHold}>
              <p role="alert">
                <T>
                  A refunded or disputed payment needs reconciliation before new
                  funded work. Existing data remains available for reading,
                  export and deletion.
                </T>
              </p>
            </Show>
            <Show
              when={
                !activeWeeklyLimit(current()) &&
                current().periodEnd &&
                current().purchaseType !== "free" &&
                current().purchaseType !== "deposit"
              }
            >
              <p class="text-xs text-muted-foreground">
                <T>
                  This usage allowance period ends:{" "}
                  <Var>{new Date(current().periodEnd).toLocaleString()}</Var>.
                </T>
              </p>
            </Show>
            <Show when={activeWeeklyLimit(current())}>
              {(weekly) => (
                <div class="space-y-2 text-sm">
                  <div class="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 class="font-medium">
                      <T>Weekly usage</T>
                    </h4>
                    <span class="text-xs text-muted-foreground tabular-nums">
                      <Show
                        when={formatResetCountdown(weekly().weekEnd)}
                        fallback={
                          <T>
                            Resets <Var>{weekly().resetDay}</Var>
                          </T>
                        }
                      >
                        {(countdown) => (
                          <T>
                            Resets <Var>{weekly().resetDay}</Var> (
                            <Var>{countdown()}</Var>)
                          </T>
                        )}
                      </Show>
                    </span>
                  </div>
                  <Show
                    when={!weekly().unlimitedActive}
                    fallback={
                      <p class="text-sm font-medium">
                        <T>Weekly limit temporarily lifted</T>
                      </p>
                    }
                  >
                    <p class="text-sm font-medium tabular-nums">
                      <T>
                        <Var>
                          {pct(weekly().remaining, weekly().totalLimit)}
                        </Var>{" "}
                        remaining
                      </T>
                    </p>
                  </Show>
                  <Show
                    when={weekly().unlimitedActive}
                    fallback={
                      <>
                        <p class="tabular-nums">
                          <T>
                            <Var>{pct(weekly().used, weekly().totalLimit)}</Var>{" "}
                            used ·{" "}
                            <Var>
                              {pct(weekly().reserved, weekly().totalLimit)}
                            </Var>{" "}
                            reserved
                          </T>
                        </p>
                        <progress
                          class="billing-progress h-2 w-full"
                          aria-label={t(msg("Weekly usage"))}
                          max={weekly().totalLimit || 1}
                          value={Math.min(
                            weekly().totalLimit || 1,
                            weekly().used + weekly().reserved
                          )}
                        />
                      </>
                    }
                  >
                    <p class="text-xs text-muted-foreground">
                      <Show
                        when={weekly().unlimitedUntil}
                        fallback={
                          <T>
                            Your weekly limit is temporarily lifted while an
                            override is active.
                          </T>
                        }
                      >
                        {(until) => (
                          <T>
                            Weekly limit temporarily lifted until{" "}
                            <Var>{new Date(until()).toLocaleString()}</Var>.
                          </T>
                        )}
                      </Show>
                    </p>
                  </Show>
                  <Show when={weekly().bonusIncluded > 0}>
                    <p class="text-xs text-muted-foreground tabular-nums">
                      <T>Extra usage is included this week.</T>
                    </p>
                  </Show>
                  <Show when={weekly().migrationNotice}>
                    {(notice) => (
                      <p
                        role="status"
                        class="rounded-md border border-border bg-muted/40 p-2 text-xs text-muted-foreground"
                      >
                        <Show
                          when={notice().graceCredits > 0}
                          fallback={
                            <T>
                              Your plan now refreshes on a weekly schedule every{" "}
                              <Var>{weekly().resetDay}</Var> at 00:00 UTC.
                            </T>
                          }
                        >
                          <T>
                            Your plan moved to weekly limits (resets{" "}
                            <Var>{weekly().resetDay}</Var> at 00:00 UTC). We
                            added extra usage this week to preserve your
                            remaining allowance.
                          </T>
                        </Show>
                      </p>
                    )}
                  </Show>
                  <p class="text-xs text-muted-foreground">
                    <T>
                      Your plan covers AI replies, workflows, images, searches
                      and connected apps. Unused allowance expires every Monday
                      at 00:00 UTC. Purchased credits carry over.
                    </T>
                  </p>
                </div>
              )}
            </Show>
            <Show
              when={
                !activeWeeklyLimit(current()) && includedAllowance(current())
              }
            >
              {(allowance) => (
                <div class="space-y-2 text-sm">
                  <h4 class="font-medium">
                    <T>Monthly usage</T>
                  </h4>
                  <p class="tabular-nums">
                    <T>
                      <Var>{pct(allowance().used, allowance().granted)}</Var>{" "}
                      used ·{" "}
                      <Var>
                        {pct(allowance().reserved, allowance().granted)}
                      </Var>{" "}
                      reserved ·{" "}
                      <Var>
                        {pct(allowance().remaining, allowance().granted)}
                      </Var>{" "}
                      remaining
                    </T>
                  </p>
                  <progress
                    class="billing-progress h-2 w-full"
                    aria-label={t(msg("Monthly usage"))}
                    max={allowance().granted || 1}
                    value={Math.min(
                      allowance().granted || 1,
                      allowance().used + allowance().reserved
                    )}
                  />
                  <p class="text-xs text-muted-foreground">
                    <T>
                      Included usage is shared across inference, memory, voice,
                      tools and workflow execution. Memory embeddings are part
                      of the parent operation's charge.
                    </T>
                  </p>
                </div>
              )}
            </Show>
            <Show when={!props.companyId}>
              <UsageForecastSection />
            </Show>
            <For
              each={current().capacities.filter((capacity) =>
                displayedCapacity(capacity.resource)
              )}
            >
              {(capacity) => (
                <div class="space-y-1">
                  <div class="flex flex-wrap justify-between gap-2 text-sm tabular-nums">
                    <span>{resourceBillingLabel(capacity.resource, t)}</span>
                    <span>
                      {capacity.used.toLocaleString()} /{" "}
                      {capacity.limit < 0
                        ? t(msg("Unlimited"))
                        : capacity.limit.toLocaleString()}
                    </span>
                  </div>
                  <Show when={capacity.limit > 0}>
                    <progress
                      class="billing-progress h-2 w-full"
                      aria-label={resourceBillingLabel(capacity.resource, t)}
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
              <dl class="grid grid-cols-2 gap-2 text-sm tabular-nums">
                <dt>
                  <T>Credit balance</T>
                </dt>
                <dd>{credits(current().wallet.balance)}</dd>
                <dt>
                  <T>Reserved for running work</T>
                </dt>
                <dd>{credits(current().wallet.reserved)}</dd>
                <dt>
                  <T>Available for new work</T>
                </dt>
                <dd>{credits(current().wallet.available)}</dd>
                <Show when={current().wallet.debt > 0}>
                  <dt>
                    <T>Outstanding usage debt</T>
                  </dt>
                  <dd>{credits(current().wallet.debt)}</dd>
                </Show>
              </dl>
              <p class="text-xs text-muted-foreground">
                <Show
                  when={activeWeeklyLimit(current())}
                  fallback={
                    <T>
                      Monthly usage is applied first, then your credit balance.
                      Purchase limits apply only to automatic refills.
                    </T>
                  }
                >
                  <T>
                    Weekly usage is applied first, then your top-up credit
                    balance. Purchase limits apply only to automatic refills.
                  </T>
                </Show>
              </p>
            </Show>
          </>
        )}
      </Show>
    </div>
  )
  return (
    <Show when={ready() || billing.query.isError}>
      <Show when={!props.embedded} fallback={body()}>
        <SettingsGroup
          title={<T>Usage &amp; resource limits</T>}
          description={
            <Show
              when={
                billing.snapshot()?.purchaseType === "free" ||
                billing.snapshot()?.purchaseType === "deposit"
              }
              fallback={<T>Your plan covers usage across resources.</T>}
            >
              <T>
                Your credit balance pays for usage on Pay as you go. Add credit
                packs anytime or turn on auto-refill.
              </T>
            </Show>
          }
        >
          {body()}
        </SettingsGroup>
      </Show>
    </Show>
  )
}

export default ResourceUsageCard
