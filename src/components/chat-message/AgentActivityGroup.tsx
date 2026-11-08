import { Bot, ChevronRight } from "@/components/shell/AppIcons"
import { msg, useT } from "@/i18n"
import {
  type AgentActivityGroup,
  agentActivityGroupSummary,
} from "@/lib/agentActivityGroups"

/**
 * One row standing in for a run of agent traffic and compaction markers
 * (DITTO-2489): "Claude, Gmail Desk +3 · 12 messages · 3 compactions". The
 * whole row toggles the run open in place; the chevron turns to show which
 * way. The members render below it, in order, when it is open.
 */
export function AgentActivityGroupRow(props: {
  group: AgentActivityGroup
  expanded: boolean
  onToggle: () => void
}) {
  const t = useT()
  const summary = () => agentActivityGroupSummary(props.group)
  const who = () => {
    const { names, more } = summary()
    if (!names) return t(msg("Agents"))
    return more > 0
      ? t(msg("{{names}} +{{count}}"), { names, count: more })
      : names
  }
  const counts = () => {
    const parts = [
      props.group.messages === 1
        ? t(msg("1 message"))
        : t(msg("{{count}} messages"), { count: props.group.messages }),
    ]
    if (props.group.compactions > 0)
      parts.push(
        props.group.compactions === 1
          ? t(msg("1 compaction"))
          : t(msg("{{count}} compactions"), {
              count: props.group.compactions,
            })
      )
    return parts.join(" · ")
  }
  return (
    <div
      class="agent-activity-group"
      data-testid="agent-activity-group"
      data-group-id={props.group.id}
      data-expanded={props.expanded ? "true" : "false"}
    >
      <button
        type="button"
        class="agent-activity-row agent-activity-group-trigger"
        aria-expanded={props.expanded ? "true" : "false"}
        aria-label={
          props.expanded
            ? t(msg("Hide agent activity: {{who}}, {{counts}}"), {
                who: who(),
                counts: counts(),
              })
            : t(msg("Show agent activity: {{who}}, {{counts}}"), {
                who: who(),
                counts: counts(),
              })
        }
        data-testid="agent-activity-group-trigger"
        onClick={() => props.onToggle()}
      >
        <Bot size={14} aria-hidden="true" class="shrink-0" />
        <span class="agent-activity-note-label" aria-hidden="true">
          {who()}
        </span>
        <span class="agent-activity-group-counts" aria-hidden="true">
          {counts()}
        </span>
        <ChevronRight
          size={14}
          aria-hidden="true"
          class="agent-activity-row-chevron"
        />
      </button>
    </div>
  )
}
