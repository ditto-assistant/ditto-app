import { Check, Loader2 } from "lucide-solid"
import { Component, For, Show } from "solid-js"
import type { DodoPlanCode } from "@/api/v5/billing"
import {
  MONTHLY_CREDIT_PLAN_OPTIONS,
  type MonthlyCreditPlanOption,
} from "@/components/billing/monthlyCreditPlans"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { formatCentsAsUsd } from "@/lib/money"
import { cn } from "@/lib/utils"

interface MonthlyCreditPlanPickerProps {
  activePlanCode?: string
  startingPlan?: DodoPlanCode | null
  onSelectPlan: (plan: DodoPlanCode) => void
  compact?: boolean
  disabled?: boolean
  ariaLabel?: string
}

const PlanOptionButton: Component<{
  plan: MonthlyCreditPlanOption
  active: boolean
  starting: boolean
  compact: boolean
  disabled: boolean
  onSelect: () => void
}> = (props) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <button
        type="button"
        class={cn(
          "rounded-md border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60",
          props.compact ? "p-2.5" : "p-3",
          props.active
            ? "border-primary bg-primary/10"
            : "border-border bg-background hover:bg-muted/40"
        )}
        aria-pressed={props.active}
        aria-label={`Choose ${props.plan.name}, ${formatCentsAsUsd(
          props.plan.amountCents
        )} monthly credits`}
        onClick={props.onSelect}
        disabled={props.disabled}
      >
        <div class="flex items-center justify-between gap-2">
          <span class="font-medium text-foreground">{props.plan.name}</span>
          <span class="font-mono text-sm text-foreground">
            {formatCentsAsUsd(props.plan.amountCents)}
          </span>
        </div>
        <div class="mt-1 flex items-center justify-between gap-2">
          <span class="text-xs text-muted-foreground">
            {props.plan.description}
          </span>
          <span class="text-xs text-muted-foreground">
            Tier {props.plan.modelTier}
          </span>
        </div>
        <Show when={props.active || props.starting}>
          <div class="mt-2 flex items-center gap-1.5 text-xs text-primary">
            <Show
              when={props.starting}
              fallback={<Check class="h-3.5 w-3.5" />}
            >
              <Loader2 class="h-3.5 w-3.5 animate-spin" />
            </Show>
            <Show when={props.starting} fallback="Current plan">
              Opening checkout
            </Show>
          </div>
        </Show>
      </button>
    </TooltipTrigger>
    <TooltipContent side="top" class="max-w-64">
      {props.plan.note}
    </TooltipContent>
  </Tooltip>
)

const MonthlyCreditPlanPicker: Component<MonthlyCreditPlanPickerProps> = (
  props
) => (
  <div
    class={cn("grid gap-2", props.compact ? "grid-cols-1" : "sm:grid-cols-3")}
    role="group"
    aria-label={props.ariaLabel ?? "Choose monthly credit plan"}
  >
    <For each={MONTHLY_CREDIT_PLAN_OPTIONS}>
      {(plan) => (
        <PlanOptionButton
          plan={plan}
          active={props.activePlanCode === plan.code}
          starting={props.startingPlan === plan.code}
          compact={!!props.compact}
          disabled={!!props.disabled || props.startingPlan != null}
          onSelect={() => props.onSelectPlan(plan.code)}
        />
      )}
    </For>
  </div>
)

export default MonthlyCreditPlanPicker
