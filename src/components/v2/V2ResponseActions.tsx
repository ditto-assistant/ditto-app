import type { JSX } from "solid-js"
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
  return (
    <div
      class={cn("v2-response-actions", props.isUser && "is-user")}
      role="group"
      aria-label="Message actions"
    >
      {props.children}
    </div>
  )
}

export function V2ResponseActionIcon(props: {
  name: V2ResponseActionIconName
}) {
  const Icon = actionIcons[props.name]
  return <Icon size={20} />
}
