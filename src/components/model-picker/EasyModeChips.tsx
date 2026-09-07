import { Check } from "lucide-solid"
import { Component, For, Show } from "solid-js"
import type { LLMModel } from "@/api/services"
import { useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { getModelIcon } from "@/lib/vendor-utils"
import type { EasyModeChip } from "./easy-mode"

export interface EasyModeChipsProps {
  chips: EasyModeChip[]
  /** Accessor so a selection change never re-creates the chip row. */
  isSelected: (model: LLMModel) => boolean
  onSelect: (model: LLMModel) => void
  disabled?: boolean
}

/** One-tap shortcuts above the list: Ditto default · Latest GPT/Claude/Gemini. */
export const EasyModeChips: Component<EasyModeChipsProps> = (props) => {
  const t = useT()
  return (
    <Show when={props.chips.length > 0}>
      <div
        class="flex gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="group"
        aria-label={t("Quick picks")}
        data-easy-mode-chips="true"
      >
        <For each={props.chips}>
          {(chip) => {
            const selected = () => props.isSelected(chip.model)
            return (
              <button
                type="button"
                class={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected()
                    ? "border-primary/60 bg-primary/10 text-foreground"
                    : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
                aria-pressed={selected()}
                data-easy-mode-chip={chip.id}
                disabled={props.disabled}
                title={chip.model.displayName}
                onClick={() => props.onSelect(chip.model)}
              >
                <span class="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                  {getModelIcon(chip.model.name, chip.model.provider)}
                </span>
                <span>{t(chip.label)}</span>
                <Show when={selected()}>
                  <Check class="h-3 w-3" aria-hidden="true" />
                </Show>
              </button>
            )
          }}
        </For>
      </div>
    </Show>
  )
}
