import { Info, ShieldCheck } from "lucide-solid"
import { Component, Show } from "solid-js"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { msg, T, useT } from "@/i18n"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { cn } from "@/lib/utils"

interface TeeOnlyModeControlProps {
  enabled: boolean
  onToggle: () => void
  disabled?: boolean
  disabledReason?: string
  compact?: boolean
  class?: string
}

/**
 * Advanced privacy toggle that restricts both manual model selection and the
 * Auto router strictly to confidential TEE-hosted inference.
 */
export const TeeOnlyModeControl: Component<TeeOnlyModeControlProps> = (
  props
) => {
  const t = useT()
  return (
    <div
      class={cn("flex flex-wrap items-center gap-1.5", props.class)}
      data-testid="tee-only-mode-control"
    >
      <button
        type="button"
        role="switch"
        aria-disabled={props.disabled ? "true" : undefined}
        aria-checked={props.enabled ? "true" : "false"}
        aria-label={t(msg("TEE-only mode"))}
        onClick={() => {
          if (props.disabled) return
          triggerHaptic(VibrationPatterns.Success)
          props.onToggle()
        }}
        class={cn(
          "flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors",
          "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          props.compact && "min-h-11",
          props.disabled && "cursor-not-allowed opacity-60",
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
            <ShieldCheck class="h-4 w-4" aria-hidden="true" />
          </div>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2 text-sm font-medium">
              <span>
                <T>TEE-only mode</T>
              </span>
              <span class="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                <T>Advanced</T>
              </span>
            </div>
            <div
              class={cn(
                "text-[11px] leading-snug text-muted-foreground",
                props.compact ? "line-clamp-2" : ""
              )}
            >
              <T>
                Only use confidential TEE models, including Auto. Greatly
                reduces model choices.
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
          aria-label={t(msg("What is TEE-only mode?"))}
          class={cn(
            "flex shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            props.compact ? "size-11" : "size-8"
          )}
        >
          <Info class="h-4 w-4" aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent class="max-w-[280px]">
          <T>
            A Trusted Execution Environment (TEE) is an isolated area of a
            server's hardware. Your chat answers come only from TEE models.
            Other features, such as building memories, safety checks, search,
            web search, Live voice, typing suggestions, and turning a chat into
            a workflow, may use other providers.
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
