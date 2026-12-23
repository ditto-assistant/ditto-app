import { createMemo, For, merge, omit } from "solid-js"
import { cn } from "@/lib/utils"
import "./brand.css"
import type { JSX } from "@solidjs/web"

export interface DittoWorkspacePillOption {
  value: string
  label: string
}

export interface DittoWorkspacePillProps extends Omit<
  JSX.HTMLAttributes<HTMLDivElement>,
  "onChange"
> {
  options: DittoWorkspacePillOption[]
  value: string
  onChange: (value: string) => void
  label?: string
}

/**
 * Ported from the v2-onboarding prototype's `.workspace-pill` (Life/Work
 * switcher): a bordered segmented control with one solid ink indicator that
 * slides between options on a 240ms expo ease. Generalized to N options via
 * CSS custom properties instead of the source's hardcoded 2-column grid.
 */
const DittoWorkspacePill = (props: DittoWorkspacePillProps) => {
  const merged = merge({ label: "Workspace" }, props)
  const local = merged
  const rest = omit(merged, "options", "value", "onChange", "label", "class")

  const activeIndex = createMemo(() =>
    Math.max(
      0,
      local.options.findIndex((o) => o.value === local.value)
    )
  )

  return (
    <div
      role="radiogroup"
      aria-label={local.label}
      class={cn("ditto-workspace-pill", local.class)}
      style={{ "--ditto-pill-count": local.options.length }}
      {...rest}
    >
      <span
        class="ditto-workspace-indicator"
        style={{ "--ditto-pill-index": activeIndex() }}
      />
      <For each={local.options}>
        {(option) => (
          <button
            type="button"
            role="radio"
            aria-checked={option.value === local.value ? "true" : "false"}
            class="ditto-workspace-option"
            data-selected={option.value === local.value ? "true" : "false"}
            onClick={() => local.onChange(option.value)}
          >
            {option.label}
          </button>
        )}
      </For>
    </div>
  )
}

export default DittoWorkspacePill
