import { Index, type JSX, mergeProps, splitProps } from "solid-js"
import { cn } from "@/lib/utils"
import "./brand.css"

export interface DittoStepDotsProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Total number of steps. */
  count: number
  /** Zero-based index of the current step. */
  active: number
}

/**
 * Square-dot step progress (the onboarding mock's step markers, made
 * brand-native). Completed steps stay half-lit, the current step is full
 * ink, upcoming steps are faint. Announced as "Step x of y".
 */
const DittoStepDots = (props: DittoStepDotsProps) => {
  const merged = mergeProps({}, props)
  const [local, rest] = splitProps(merged, ["count", "active", "class"])

  return (
    <div
      role="img"
      aria-label={`Step ${local.active + 1} of ${local.count}`}
      class={cn("ditto-step-dots", local.class)}
      {...rest}
    >
      <Index each={Array.from({ length: local.count })}>
        {(_, i) => (
          <span
            class="ditto-step-dot"
            data-state={
              i === local.active ? "active" : i < local.active ? "done" : "todo"
            }
          />
        )}
      </Index>
    </div>
  )
}

export default DittoStepDots
