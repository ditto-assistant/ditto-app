import { Gauge, PiggyBank, Zap } from "lucide-solid"
import { Component, For } from "solid-js"
import { ROUTING_MODES, RoutingMode } from "@/api/modelPolicy"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"

export interface RoutingSpectrumProps {
  value: RoutingMode
  onChange: (mode: RoutingMode) => void
  disabled?: boolean
  class?: string
}

const OPTIONS: Record<
  RoutingMode,
  { label: string; hint: string; icon: typeof Zap }
> = {
  cheap: {
    label: msg("Cheap"),
    hint: msg("Route to the lowest-priced provider that serves this model."),
    icon: PiggyBank,
  },
  balanced: {
    label: msg("Balanced"),
    hint: msg("Balance price against speed and reliability (default)."),
    icon: Gauge,
  },
  fast: {
    label: msg("Fast"),
    hint: msg("Route to the quickest provider right now."),
    icon: Zap,
  },
}

/** Cheap · Balanced · Fast segmented control (radio group semantics). */
export const RoutingSpectrum: Component<RoutingSpectrumProps> = (props) => {
  const t = useT()

  const move = (delta: number) => {
    const index = ROUTING_MODES.indexOf(props.value)
    const next =
      ROUTING_MODES[
        (index + delta + ROUTING_MODES.length) % ROUTING_MODES.length
      ]
    if (next) props.onChange(next)
  }

  return (
    <div
      role="radiogroup"
      aria-label={t("Provider routing")}
      data-routing-spectrum="true"
      class={cn(
        "inline-flex h-8 items-stretch rounded-full border border-border bg-muted/40 p-0.5 text-xs",
        props.disabled && "opacity-60",
        props.class
      )}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight" || event.key === "ArrowDown") {
          event.preventDefault()
          move(1)
        } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
          event.preventDefault()
          move(-1)
        }
      }}
    >
      <For each={ROUTING_MODES}>
        {(mode) => {
          const option = OPTIONS[mode]
          const selected = () => props.value === mode
          return (
            <button
              type="button"
              role="radio"
              aria-checked={selected()}
              aria-label={t(option.label)}
              title={t(option.hint)}
              tabIndex={selected() ? 0 : -1}
              disabled={props.disabled}
              data-routing-mode={mode}
              class={cn(
                "inline-flex min-w-[4.5rem] items-center justify-center gap-1 rounded-full px-2.5 font-medium transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected()
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => props.onChange(mode)}
            >
              <option.icon class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t(option.label)}</span>
            </button>
          )
        }}
      </For>
    </div>
  )
}
