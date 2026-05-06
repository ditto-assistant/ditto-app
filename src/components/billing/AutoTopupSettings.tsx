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
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { hasPayAsYouGoSetup as billingHasPayAsYouGoSetup } from "@/lib/billing-state"
import { formatCentsAsUsd } from "@/lib/money"

interface AutoTopupSettingsProps {
  embedded?: boolean
}

const AutoTopupSettings: Component<AutoTopupSettingsProps> = (props) => {
  const userQuery = useUser()
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()

  const [savingOverage, setSavingOverage] = createSignal(false)
  const [startingPlan, setStartingPlan] = createSignal<DodoPlanCode | null>(
    null
  )

  const billing = () => userQuery.data?.billing
  const hasPayAsYouGoSetup = () => billingHasPayAsYouGoSetup(billing())
  const activePlanCode = () => billing()?.planCode ?? ""
  const activePlanName = () => billing()?.planName ?? "No plan"
  const monthlyCreditCents = () => billing()?.monthlyCreditCents ?? 0
  const overageLimitCents = () => billing()?.overageLimitCents ?? 0
  const overageUsedCents = () => billing()?.overageUsedCents ?? 0
  const stopAtZero = () => !(billing()?.overageEnabled ?? true)
  const remainingOverageCents = createMemo(() =>
    Math.max(0, overageLimitCents() - overageUsedCents())
  )
  const overagePercent = createMemo(() => {
    const limit = overageLimitCents()
    if (limit <= 0) return 0
    return Math.min(100, Math.round((overageUsedCents() / limit) * 100))
  })

  const invalidateUser = async () => {
    const uid = authUser()?.uid
    if (uid) {
      await queryClient.invalidateQueries({ queryKey: ["user", uid] })
    }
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
          : "Could not start monthly credits checkout."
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
          <h3 class="text-base font-semibold text-foreground">
            Monthly credits
          </h3>
          <p class="mt-1 text-sm text-muted-foreground">
            Pick a monthly grant. Unused credits roll over.
          </p>
        </div>
      </Show>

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
              <Show
                when={hasPayAsYouGoSetup()}
                fallback="No monthly credits yet."
              >
                {formatCentsAsUsd(monthlyCreditCents())} granted each month.
              </Show>
            </p>
          </div>
          <div class="min-w-40">
            <div class="text-xs uppercase tracking-wide text-muted-foreground">
              Overage remaining
            </div>
            <div class="mt-1 text-xl font-semibold">
              {formatCentsAsUsd(remainingOverageCents())}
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

      <MonthlyCreditPlanPicker
        activePlanCode={activePlanCode()}
        startingPlan={startingPlan()}
        onSelectPlan={startPlanCheckout}
      />

      <div class="flex items-center justify-between gap-3 rounded-md border border-border/70 px-3 py-2">
        <div>
          <div class="font-medium text-foreground">Stop at zero</div>
          <p class="text-sm text-muted-foreground">
            Block new paid work when credits run out instead of using overage.
          </p>
        </div>
        <Switch
          checked={stopAtZero()}
          onChange={updateStopAtZero}
          aria-label="Stop at zero"
          disabled={savingOverage()}
        />
      </div>
    </div>
  )
}

export default AutoTopupSettings
