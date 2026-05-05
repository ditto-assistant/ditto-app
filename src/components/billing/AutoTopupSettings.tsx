import { useQueryClient } from "@tanstack/solid-query"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  createSubscriptionCheckoutSession,
  type DodoPlanCode,
  updateOverageConfig,
} from "@/api/v5/billing"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { hasPayAsYouGoSetup as billingHasPayAsYouGoSetup } from "@/lib/billing-state"
import { formatCentsAsUsd } from "@/lib/money"

interface AutoTopupSettingsProps {
  embedded?: boolean
}

interface PlanOption {
  code: DodoPlanCode
  name: string
  amountCents: number
  description: string
}

const PLAN_OPTIONS: readonly PlanOption[] = [
  {
    code: "flex",
    name: "Flex",
    amountCents: 500,
    description: "Light usage",
  },
  {
    code: "plus",
    name: "Plus",
    amountCents: 2000,
    description: "Regular chat",
  },
  {
    code: "pro",
    name: "Pro",
    amountCents: 10000,
    description: "Heavy workflows",
  },
]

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

      <div class="grid gap-2 md:grid-cols-3">
        <For each={PLAN_OPTIONS}>
          {(plan) => (
            <button
              type="button"
              class={`rounded-md border p-3 text-left transition-colors ${
                activePlanCode() === plan.code
                  ? "border-primary bg-primary/10"
                  : "border-border bg-background hover:bg-muted/40"
              }`}
              onClick={() => startPlanCheckout(plan.code)}
              disabled={startingPlan() !== null}
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-medium">{plan.name}</span>
                <span class="font-mono text-sm">
                  {formatCentsAsUsd(plan.amountCents)}
                </span>
              </div>
              <div class="mt-1 text-xs text-muted-foreground">
                {plan.description}
              </div>
              <Show when={startingPlan() === plan.code}>
                <div class="mt-2 text-xs text-primary">Opening checkout...</div>
              </Show>
            </button>
          )}
        </For>
      </div>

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

      <Show when={!hasPayAsYouGoSetup()}>
        <div class="flex justify-end">
          <Button
            type="button"
            size="sm"
            onClick={() => startPlanCheckout("flex")}
            disabled={startingPlan() !== null}
          >
            <Show when={startingPlan()} fallback="Set up monthly credits">
              Opening...
            </Show>
          </Button>
        </div>
      </Show>
    </div>
  )
}

export default AutoTopupSettings
