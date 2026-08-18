import {
  createEffect,
  createSignal,
  createUniqueId,
  type JSX,
  onCleanup,
} from "solid-js"
import {
  Check,
  Copy,
  EllipsisVertical,
  Flag,
  Pencil,
  ThumbsDown,
  ThumbsUp,
} from "@/components/v2/V2AppIcons"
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
  check: Check,
  copy: Copy,
  edit: Pencil,
  flag: Flag,
  more: EllipsisVertical,
  negative: ThumbsDown,
  positive: ThumbsUp,
}

export function V2ResponseActions(props: {
  isUser?: boolean
  children: JSX.Element
}) {
  const [expanded, setExpanded] = createSignal(false)
  const actionsId = `v2-response-actions-${createUniqueId()}`
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let actionsRef!: HTMLDivElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let triggerRef!: HTMLButtonElement

  const collapse = () => setExpanded(false)

  const handleActionClick = (event: MouseEvent) => {
    const target = event.target
    if (!(target instanceof Element)) return

    const action = target.closest("button")
    if (
      !action ||
      action === triggerRef ||
      action.hasAttribute("data-v2-response-actions-overflow-trigger")
    ) {
      return
    }

    collapse()
  }

  createEffect(() => {
    if (!expanded()) return

    const handleOutsidePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !actionsRef.contains(event.target)) {
        collapse()
      }
    }

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      collapse()
      triggerRef.focus()
    }

    document.addEventListener("pointerdown", handleOutsidePointerDown)
    document.addEventListener("keydown", handleEscape)
    onCleanup(() => {
      document.removeEventListener("pointerdown", handleOutsidePointerDown)
      document.removeEventListener("keydown", handleEscape)
    })
  })

  return (
    <div
      ref={actionsRef}
      class={cn("v2-response-actions", props.isUser && "is-user")}
      role="group"
      aria-label="Message actions"
      onClick={handleActionClick}
    >
      <button
        ref={triggerRef}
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
