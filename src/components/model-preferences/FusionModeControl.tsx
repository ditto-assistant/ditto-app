import { Info, Layers } from "lucide-solid"
import { Component, Show } from "solid-js"
import { MAX_FUSION_MODELS } from "@/api/fusion"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { msg, T, useT, Var } from "@/i18n"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { cn } from "@/lib/utils"

interface FusionModeControlProps {
  enabled: boolean
  count: number
  onToggle: () => void
  disabled?: boolean
  disabledReason?: string
  compact?: boolean
  class?: string
}

/** Shared Fusion switch used by both model-selection surfaces. */
export const FusionModeControl: Component<FusionModeControlProps> = (props) => {
  const t = useT()
  return (
    <div class={cn("flex flex-wrap items-center gap-1.5", props.class)}>
      <button
        type="button"
        role="switch"
        disabled={props.disabled}
        aria-disabled={props.disabled ? "true" : undefined}
        aria-checked={props.enabled}
        aria-label={t(msg("Toggle Fusion mode"))}
        onClick={() => {
          if (props.disabled) return
          triggerHaptic(VibrationPatterns.Success)
          props.onToggle()
        }}
        class={cn(
          "flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors",
          "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          props.compact && "min-h-11",
          props.enabled
            ? "border-primary/40 bg-linear-to-r from-primary/10 to-primary/5"
            : "border-border bg-muted/30 hover:bg-muted/50"
        )}
      >
        <div class="flex min-w-0 items-center gap-2.5">
          <div
            class={cn(
              "flex shrink-0 items-center justify-center rounded-md transition-colors",
              props.compact ? "size-4" : "size-8",
              props.enabled
                ? props.compact
                  ? "text-primary"
                  : "bg-primary text-primary-foreground"
                : props.compact
                  ? "text-muted-foreground"
                  : "bg-muted text-muted-foreground"
            )}
          >
            <Layers class="h-4 w-4" />
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2 text-sm font-medium">
              <span>
                <T>Fusion</T>
              </span>
              <Show when={props.enabled}>
                <span
                  class="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary tabular-nums"
                  aria-live="polite"
                >
                  {props.count} / {MAX_FUSION_MODELS}
                </span>
              </Show>
            </div>
            <div
              class={
                props.compact
                  ? "sr-only"
                  : "truncate text-[11px] text-muted-foreground"
              }
            >
              <T>
                Blend up to <Var>{MAX_FUSION_MODELS}</Var> models into one
                answer
              </T>
            </div>
          </div>
        </div>
        <span
          aria-hidden="true"
          class={cn(
            "inline-flex h-5 w-9 shrink-0 items-center rounded-full border-2 border-transparent transition-colors",
            props.enabled ? "bg-primary" : "bg-muted-foreground/40"
          )}
        >
          <span
            class={cn(
              "block h-4 w-4 rounded-full bg-background shadow-lg transition-transform",
              props.enabled ? "translate-x-4" : "translate-x-0"
            )}
          />
        </span>
      </button>
      <Tooltip>
        <TooltipTrigger
          type="button"
          aria-label={t(msg("What is Fusion?"))}
          class={cn(
            "flex shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            props.compact ? "size-11" : "size-8"
          )}
        >
          <Info class="h-4 w-4" />
        </TooltipTrigger>
        <TooltipContent class="max-w-[260px]">
          <T>
            Fusion sends your prompt to several models, then blends their
            strongest ideas into one answer. Select up to{" "}
            <Var>{MAX_FUSION_MODELS}</Var> models below.
          </T>
        </TooltipContent>
      </Tooltip>
      <Show when={props.disabledReason}>
        <p class="basis-full text-xs text-muted-foreground" role="status">
          {props.disabledReason}
        </p>
      </Show>
    </div>
  )
}
