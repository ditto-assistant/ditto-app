import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { BrandIcon } from "@/components/shell/Brand"
import "./activity.css"
import type { JSX } from "@solidjs/web"

export default function ActivitySummary(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  metadata: string
  children: JSX.Element
}) {
  // The feed's scroll controller keeps the reader's row through the resize.
  const changeOpen = (open: boolean): void => props.onOpenChange(open)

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
