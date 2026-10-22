import { type JSX, mergeProps, Show, splitProps } from "solid-js"
import { cn } from "@/lib/utils"
import DittoSweepGlyph from "./DittoSweepGlyph"
import "./brand.css"

export interface DittoLoaderProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Spinner size in px. */
  size?: number
  /** Optional visible caption under the loader. */
  label?: string
  /**
   * Hold the caption back until the wait is real (~2.6s), per the loading
   * spec: quick loads never flash text.
   */
  delayedLabel?: boolean
  /**
   * Flip to true when loading completes: the sweep takes one last fast turn
   * and lands as the smile, the eyes pop out of its ends, ride the corners
   * up into position, and the right eye winks.
   */
  done?: boolean
}

/**
 * The Ditto loader: an arc sweeps around an orbit while loading (grow /
 * shrink / rotate). The orbit shares its center with the smile's arc (the
 * production D bowl rotated to face orientation), so on completion the
 * final sweep lands exactly as the mouth — then the eyes emerge from the
 * smile's ends and the face winks. Announced via role="status".
 */
const DittoLoader = (props: DittoLoaderProps) => {
  const merged = mergeProps({ size: 40 }, props)
  const [local, rest] = splitProps(merged, [
    "size",
    "label",
    "delayedLabel",
    "done",
    "class",
  ])

  return (
    <div
      role="status"
      aria-label={local.label ?? (local.done ? "Loaded" : "Loading")}
      class={cn("inline-flex flex-col items-center gap-2", local.class)}
      {...rest}
    >
      <DittoSweepGlyph size={local.size} done={local.done} />
      <Show when={local.label}>
        <span
          class={cn(
            "text-sm font-medium text-muted-foreground",
            local.delayedLabel && "ditto-loader-label-delayed"
          )}
        >
          {local.label}
        </span>
      </Show>
    </div>
  )
}

export default DittoLoader
