import { merge, omit, Show } from "solid-js"
import { cn } from "@/lib/utils"
import DittoSweepGlyph from "./DittoSweepGlyph"
import "./brand.css"
import type { JSX } from "@solidjs/web"

export interface DittoThinkingProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Glyph size in px. */
  size?: number
  /** Optional visible caption next to the glyph (e.g. "Remembering…"). */
  label?: string
}

/**
 * Thinking/working indicator: the same sweep mark as DittoLoader, spinning
 * continuously (never landing as the finished face) since thinking has no
 * fixed end. State is announced via role="status" so the animation stays
 * purely decorative.
 */
const DittoThinking = (props: DittoThinkingProps) => {
  const merged = merge({ size: 28 }, props)
  const local = merged
  const rest = omit(merged, "size", "label", "class")

  return (
    <div
      role="status"
      aria-label={local.label ?? "Ditto is thinking"}
      class={cn("inline-flex items-center gap-2", local.class)}
      {...rest}
    >
      <DittoSweepGlyph size={local.size} />
      <Show when={local.label}>
        <span class="text-sm font-medium text-muted-foreground">
          {local.label}
        </span>
      </Show>
    </div>
  )
}

export default DittoThinking
