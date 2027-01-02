import {
  Check,
  Copy,
  EllipsisVertical,
  Flag,
  Pencil,
  ThumbsDown,
  ThumbsUp,
} from "@/components/shell/AppIcons"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

export type ResponseActionIconName =
  | "check"
  | "copy"
  | "edit"
  | "flag"
  | "more"
  | "negative"
  | "positive"

const actionIcons = {
  check: Check,
  copy: Copy,
  edit: Pencil,
  flag: Flag,
  more: EllipsisVertical,
  negative: ThumbsDown,
  positive: ThumbsUp,
}

/**
 * The per-message action rail (copy / edit / feedback / overflow "…").
 *
 * The rail renders INLINE at every breakpoint. It used to collapse behind its
 * own "…" toggle under 1024px, which stacked a second ellipsis in front of the
 * overflow menu's ellipsis: on a phone you tapped "…" to reveal the rail, then
 * tapped the rail's "…" to reach Read aloud / Bookmark / Delete. Mobile now
 * matches desktop — every primary action is one tap away, and only the
 * secondary actions live behind the single overflow menu.
 */
export function ResponseActions(props: {
  isUser?: boolean
  children: JSX.Element
}) {
  const t = useT()
  return (
    <div
      class={cn("response-actions", props.isUser && "is-user")}
      role="group"
      aria-label={t(msg("Message actions"))}
    >
      {props.children}
    </div>
  )
}

export function ResponseActionIcon(props: {
  name: ResponseActionIconName
  class?: string
}) {
  const Icon = actionIcons[props.name]
  return <Icon size={20} class={props.class} />
}
