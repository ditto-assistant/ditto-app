import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  captureChatScrollState,
  restoreReaderScrollAfterLayout,
} from "@/lib/chat-scroll"
import "./v2-activity.css"
import type { JSX } from "@solidjs/web"

export default function V2ActivitySummary(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  metadata: string
  children: JSX.Element
}) {
  const changeOpen = (open: boolean): void => {
    const snapshot = captureChatScrollState()
    props.onOpenChange(open)
    restoreReaderScrollAfterLayout(snapshot, { frames: 2 })
  }

  return (
    <Collapsible
      class="v2-activity-summary"
      open={props.open}
      onOpenChange={changeOpen}
    >
      <CollapsibleTrigger
        class="v2-activity-summary-trigger"
        aria-expanded={props.open ? "true" : "false"}
      >
        <span class="v2-activity-summary-icon" aria-hidden="true">
          <V2Icon name="mic" />
        </span>
        <span class="v2-activity-summary-copy">
          <strong>{props.title}</strong>
          <small>{props.metadata}</small>
        </span>
        <V2Icon
          name="forward"
          class={`v2-activity-summary-chevron ${props.open ? "is-open" : ""}`}
        />
      </CollapsibleTrigger>
      <CollapsibleContent class="v2-activity-summary-content">
        {props.children}
      </CollapsibleContent>
    </Collapsible>
  )
}
