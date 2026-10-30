import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { BrandIcon } from "@/components/shell/Brand"
import {
  captureChatScrollState,
  restoreReaderScrollAfterLayout,
} from "@/lib/chat-scroll"
import "./activity.css"
import type { JSX } from "@solidjs/web"

export default function ActivitySummary(props: {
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
      class="activity-summary"
      open={props.open}
      onOpenChange={changeOpen}
    >
      <CollapsibleTrigger
        class="activity-summary-trigger"
        aria-expanded={props.open ? "true" : "false"}
      >
        <span class="activity-summary-icon" aria-hidden="true">
          <BrandIcon name="mic" />
        </span>
        <span class="activity-summary-copy">
          <strong>{props.title}</strong>
          <small>{props.metadata}</small>
        </span>
        <BrandIcon
          name="forward"
          class={`activity-summary-chevron ${props.open ? "is-open" : ""}`}
        />
      </CollapsibleTrigger>
      <CollapsibleContent class="activity-summary-content">
        {props.children}
      </CollapsibleContent>
    </Collapsible>
  )
}
