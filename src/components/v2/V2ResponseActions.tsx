import { createSignal, createUniqueId, type JSX } from "solid-js"
import {
  IconCheck,
  IconCopy,
  IconEdit,
  IconFlag,
  IconMore,
  IconThumbDown,
  IconThumbUp,
} from "@/components/brand"
import { cn } from "@/lib/utils"

export type V2ResponseActionIconName =
  | "check"
  | "copy"
  | "edit"
  | "flag"
  | "more"
  | "negative"
  | "positive"

const actionIcons = {
  check: IconCheck,
  copy: IconCopy,
  edit: IconEdit,
  flag: IconFlag,
  more: IconMore,
  negative: IconThumbDown,
  positive: IconThumbUp,
}

export function V2ResponseActions(props: {
  isUser?: boolean
  children: JSX.Element
}) {
  const [expanded, setExpanded] = createSignal(false)
  const actionsId = `v2-response-actions-${createUniqueId()}`

  return (
    <div
      class={cn("v2-response-actions", props.isUser && "is-user")}
      role="group"
      aria-label="Message actions"
    >
      <button
        type="button"
        class="v2-response-actions-toggle"
        aria-controls={actionsId}
        aria-expanded={expanded()}
        aria-label={
          expanded() ? "Hide message actions" : "Show message actions"
        }
        onClick={() => setExpanded((value) => !value)}
      >
        <V2ResponseActionIcon name="more" />
      </button>
      <div
        id={actionsId}
        class="v2-response-actions-items"
        data-expanded={expanded() ? "true" : "false"}
      >
        {props.children}
      </div>
    </div>
  )
}

export function V2ResponseActionIcon(props: {
  name: V2ResponseActionIconName
}) {
  const Icon = actionIcons[props.name]
  return <Icon size={20} />
}
