import { Gauge, PiggyBank, Zap } from "lucide-solid"
import { For } from "solid-js"
import { ROUTING_MODES, type RoutingMode } from "@/api/modelPolicy"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"

const options = {
  cheap: { label: msg("Cheap"), icon: PiggyBank },
  balanced: { label: msg("Balanced"), icon: Gauge },
  fast: { label: msg("Fast"), icon: Zap },
}

export function RoutingSpectrum(props: {
  value: RoutingMode
  onChange: (mode: RoutingMode) => void
  disabled?: boolean
  class?: string
}) {
  const t = useT()
  const move = (delta: number) => {
    const index = ROUTING_MODES.indexOf(props.value)
    props.onChange(
      ROUTING_MODES[
        (index + delta + ROUTING_MODES.length) % ROUTING_MODES.length
      ]
    )
  }
  return (
    <div
      role="radiogroup"
      aria-label={t(msg("Provider routing"))}
      class={cn(
        "inline-flex h-9 items-stretch rounded-full border bg-muted/40 p-0.5 text-xs",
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
          const option = options[mode]
          return (
            <button
              type="button"
              role="radio"
              aria-checked={props.value === mode}
              aria-label={t(option.label)}
              tabIndex={props.value === mode ? 0 : -1}
              disabled={props.disabled}
              class={cn(
                "inline-flex min-w-[4.25rem] items-center justify-center gap-1 rounded-full px-2 font-medium",
                props.value === mode
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => props.onChange(mode)}
            >
              <option.icon class="size-3.5" aria-hidden="true" />
              <span>{t(option.label)}</span>
            </button>
          )
        }}
      </For>
    </div>
  )
}
