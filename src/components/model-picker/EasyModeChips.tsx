import { Check, ChevronRight } from "lucide-solid"
import {
  Component,
  createEffect,
  createSignal,
  For,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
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
  /** The product line whose view is open, if any. */
  activeLine: () => string | null
  onOpenLine: (line: string) => void
  disabled?: boolean
}

const chipClass = (active: boolean) =>
  cn(
    "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active
      ? "border-primary/60 bg-primary/10 text-foreground"
      : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
  )

/**
 * Quick picks above the list: Ditto default, then one chip per product line
 * (GPT, Claude, Gemini, open-weights lines). Line chips open the line view.
 */
export const EasyModeChips: Component<EasyModeChipsProps> = (props) => {
  const t = useT()
  let stripRef: HTMLDivElement | undefined
  // Edge fades hint that the strip scrolls; each fade hides at its end.
  const [fadeStart, setFadeStart] = createSignal(false)
  const [fadeEnd, setFadeEnd] = createSignal(false)
  const updateFades = () => {
    const el = stripRef
    if (!el) return
    const overflow = el.scrollWidth - el.clientWidth
    setFadeStart(overflow > 1 && el.scrollLeft > 1)
    setFadeEnd(overflow > 1 && el.scrollLeft < overflow - 1)
  }
  onMount(() => {
    updateFades()
    if (typeof ResizeObserver === "undefined" || !stripRef) return
    const observer = new ResizeObserver(updateFades)
    observer.observe(stripRef)
    onCleanup(() => observer.disconnect())
  })
  createEffect(
    on(
      () => props.chips.length,
      () => requestAnimationFrame(updateFades),
      { defer: true }
    )
  )
  return (
    <Show when={props.chips.length > 0}>
      <div class="relative" data-easy-mode-chip-strip="true">
        <div
          class="pointer-events-none absolute inset-y-0 left-0 w-6 bg-linear-to-r from-background to-transparent"
          classList={{ hidden: !fadeStart() }}
          aria-hidden="true"
        />
        <div
          class="pointer-events-none absolute inset-y-0 right-0 w-6 bg-linear-to-l from-background to-transparent"
          classList={{ hidden: !fadeEnd() }}
          aria-hidden="true"
        />
        <div
          ref={(el) => (stripRef = el)}
          onScroll={updateFades}
          class="flex gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="group"
          aria-label={t("Quick picks")}
          data-easy-mode-chips="true"
        >
          <For each={props.chips}>
            {(chip) => {
              if (chip.kind === "model") {
                const selected = () => props.isSelected(chip.model)
                return (
                  <button
                    type="button"
                    class={chipClass(selected())}
                    aria-pressed={selected()}
                    data-easy-mode-chip={chip.id}
                    disabled={props.disabled}
                    title={chip.model.displayName}
                    onClick={() => props.onSelect(chip.model)}
                  >
                    <span class="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                      {getModelIcon(chip.model.name, chip.model.provider)}
                    </span>
                    <span data-easy-mode-chip-label="true">
                      {t(chip.label)}
                    </span>
                    <Show when={selected()}>
                      <Check class="h-3 w-3" aria-hidden="true" />
                    </Show>
                  </button>
                )
              }
              const active = () => props.activeLine() === chip.line
              return (
                <button
                  type="button"
                  class={chipClass(active())}
                  aria-pressed={active()}
                  aria-label={t("Browse {{line}} models", { line: chip.label })}
                  data-easy-mode-chip={chip.id}
                  data-easy-mode-line={chip.line}
                  disabled={props.disabled}
                  onClick={() => props.onOpenLine(chip.line)}
                >
                  <span class="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                    {getModelIcon(chip.line.toLowerCase(), chip.vendor)}
                  </span>
                  <span data-easy-mode-chip-label="true">{chip.label}</span>
                  <ChevronRight
                    class="-mr-1 h-3 w-3 opacity-60"
                    aria-hidden="true"
                  />
                </button>
              )
            }}
          </For>
        </div>
      </div>
    </Show>
  )
}
