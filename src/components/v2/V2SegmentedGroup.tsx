import { type JSX, Show } from "solid-js"
import { cn } from "@/lib/utils"

interface V2SegmentedGroupProps {
  as?: "div" | "nav"
  children: JSX.Element
  class?: string
  compact?: boolean
  label: string
}

/**
 * Width-safe shell for finite, mutually exclusive V2 choices. Unbounded
 * collections such as workspaces and connected chat folders use contained
 * horizontal rails instead.
 */
export default function V2SegmentedGroup(props: V2SegmentedGroupProps) {
  const className = () =>
    cn("v2-segmented-group", props.compact && "is-compact", props.class)

  return (
    <Show
      when={props.as === "nav"}
      fallback={
        <div class={className()} role="group" aria-label={props.label}>
          {props.children}
        </div>
      }
    >
      <nav class={className()} aria-label={props.label}>
        {props.children}
      </nav>
    </Show>
  )
}
