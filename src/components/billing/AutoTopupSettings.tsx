import { useQueryClient } from "@tanstack/solid-query"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  createSubscriptionCheckoutSession,
  type DodoPlanCode,
  updateOverageConfig,
} from "@/api/v5/billing"
import MonthlyCreditPlanPicker from "@/components/billing/MonthlyCreditPlanPicker"
import { Switch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { useBillingUsage } from "@/hooks/useBillingUsage"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { hasPayAsYouGoSetup as billingHasPayAsYouGoSetup } from "@/lib/billing-state"
import { formatCentsAsUsd } from "@/lib/money"

interface AutoTopupSettingsProps {
  embedded?: boolean
}

const AutoTopupSettings: Component<AutoTopupSettingsProps> = (props) => {
  const userQuery = useUser()
  const billingUsageQuery = useBillingUsage()
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()

  const [savingOverage, setSavingOverage] = createSignal(false)
  const [startingPlan, setStartingPlan] = createSignal<DodoPlanCode | null>(
    null
  )

  const billing = () => userQuery.data?.billing
  const hasPayAsYouGoSetup = () => billingHasPayAsYouGoSetup(billing())
  const activePlanName = () => billing()?.planName ?? "No plan"
  const overageLimitCents = () => billing()?.overageLimitCents ?? 0
  const overageUsedCents = () => billing()?.overageUsedCents ?? 0
  const stopAtZero = () => !(billing()?.overageEnabled ?? true)
  const currentCycleUsageCents = createMemo(() => {
    if (billingUsageQuery.isLoading) return overageUsedCents()
    return billingUsageQuery.data?.estimatedMeterCents ?? overageUsedCents()
  })
  const overagePercent = createMemo(() => {
    const limit = overageLimitCents()
    if (limit <= 0) return 0
    return Math.min(100, Math.round((currentCycleUsageCents() / limit) * 100))
  })

  const invalidateUser = async () => {
    const uid = authUser()?.uid
    if (uid) {
      await queryClient.invalidateQueries({ queryKey: ["user", uid] })
    }
    await queryClient.invalidateQueries({ queryKey: ["billing-usage"] })
  }

  const startPlanCheckout = async (plan: DodoPlanCode) => {
    if (startingPlan()) return
    setStartingPlan(plan)
    try {
      const session = await createSubscriptionCheckoutSession(plan)
      track("billing", {
        action: "subscription_checkout",
        plan,
        provider: session.provider,
      })
      window.location.href = session.checkoutUrl
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Could not start usage billing checkout."
      )
      setStartingPlan(null)
    }
  }

  const updateStopAtZero = async (enabled: boolean) => {
    if (savingOverage()) return
    setSavingOverage(true)
    try {
      const result = await updateOverageConfig({ enabled: !enabled })
      track("billing", {
        action: "overage_toggle",
        overage_enabled: String(result.enabled),
      })
      await invalidateUser()
      toast.success(enabled ? "Stop at zero is on." : "Overage is on.")
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not update overage."
      )
    } finally {
      setSavingOverage(false)
    }
  }

  return (
    <div class="flex flex-col gap-4">
      <Show when={!props.embedded}>
        <div>
          <h3 class="text-base font-semibold text-foreground">Usage billing</h3>
          <p class="mt-1 text-sm text-muted-foreground">
            Connect one Dodo subscription and pay for what you use each cycle.
          </p>
        </div>
      </Show>

      <Show
        when={hasPayAsYouGoSetup()}
        fallback={
          <div class="rounded-md border bg-muted/20 p-3">
            <MonthlyCreditPlanPicker
              startingPlan={startingPlan()}
              onSelectPlan={startPlanCheckout}
            />
            <p class="mt-3 text-xs text-muted-foreground">
              Opens secure checkout for Ditto usage billing.
            </p>
          </div>
        }
      >
        <div class="space-y-3">
          <div class="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div class="text-xs uppercase tracking-wide text-muted-foreground">
                Current plan
              </div>
              <div class="mt-1 text-xl font-semibold text-foreground">
                {activePlanName()}
              </div>
              <p class="mt-1 text-sm text-muted-foreground">
                Usage is billed during the current cycle.
              </p>
            </div>
            <div class="min-w-40">
              <div class="text-xs uppercase tracking-wide text-muted-foreground">
                Used this cycle
              </div>
              <div class="mt-1 text-xl font-semibold">
                {formatCentsAsUsd(currentCycleUsageCents())}
              </div>
            </div>
          </div>

          <div class="h-2 w-full overflow-hidden rounded-full bg-muted/80">
            <div
              class="h-full bg-primary transition-[width] duration-300"
              style={{ width: `${overagePercent()}%` }}
            />
          </div>
        </div>

        <div class="flex items-center justify-between gap-3 rounded-md border border-border/70 px-3 py-2">
          <div>
            <div class="font-medium text-foreground">Stop at zero</div>
            <p class="text-sm text-muted-foreground">
              Block new paid work instead of continuing billable usage.
            </p>
          </div>
          <Switch
            checked={stopAtZero()}
            onChange={updateStopAtZero}
            aria-label="Stop at zero"
            disabled={savingOverage()}
          />
        </div>
      </Show>
    </div>
  )
}

export default AutoTopupSettings
