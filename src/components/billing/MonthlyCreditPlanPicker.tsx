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
import { cn } from "@/lib/utils"

interface MonthlyCreditPlanPickerProps {
  activePlanCode?: string
  startingPlan?: DodoPlanCode | null
  onSelectPlan: (plan: DodoPlanCode) => void
  compact?: boolean
  popover?: boolean
  disabled?: boolean
  ariaLabel?: string
}

const PlanOptionButton: Component<{
  plan: MonthlyCreditPlanOption
  active: boolean
  starting: boolean
  compact: boolean
  popover: boolean
  disabled: boolean
  onSelect: () => void
}> = (props) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <button
        type="button"
        class={cn(
          "w-full rounded-md border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60",
          props.popover
            ? "px-2 py-2 text-center"
            : props.compact
              ? "p-2.5"
              : "p-3",
          props.active
            ? "border-primary bg-primary/10"
            : "border-border bg-background hover:bg-muted/40"
        )}
        aria-pressed={props.active}
        aria-label={`Set up ${props.plan.name} billing`}
        onClick={props.onSelect}
        disabled={props.disabled}
      >
        <Show
          when={props.popover}
          fallback={
            <>
              <div class="flex items-center justify-between gap-2">
                <span class="font-medium text-foreground">
                  {props.plan.name}
                </span>
                <span class="text-sm text-foreground">Usage based</span>
              </div>
              <div class="mt-1 flex items-center justify-between gap-2">
                <span class="text-xs text-muted-foreground">
                  {props.plan.description}
                </span>
                <span class="text-xs text-muted-foreground">
                  One subscription
                </span>
              </div>
            </>
          }
        >
          <div class="font-medium leading-none text-foreground">
            {props.plan.name}
          </div>
          <div class="mt-1 text-xs text-muted-foreground">Usage billing</div>
        </Show>
        <Show when={(props.active || props.starting) && !props.popover}>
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
    class={cn(
      "grid gap-2",
      props.popover || props.compact ? "grid-cols-1" : "sm:grid-cols-1"
    )}
    role="group"
    aria-label={props.ariaLabel ?? "Set up usage billing"}
  >
    <For each={MONTHLY_CREDIT_PLAN_OPTIONS}>
      {(plan) => (
        <PlanOptionButton
          plan={plan}
          active={props.activePlanCode === plan.code}
          starting={props.startingPlan === plan.code}
          compact={!!props.compact}
          popover={!!props.popover}
          disabled={!!props.disabled || props.startingPlan != null}
          onSelect={() => props.onSelectPlan(plan.code)}
        />
      )}
    </For>
  </div>
)

export default MonthlyCreditPlanPicker
