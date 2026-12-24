import { Show } from "solid-js"

import { ChevronRight } from "@/components/shell/AppIcons"
import { msg, useT } from "@/i18n"
import {
  type AgentActivityGroup,
  agentActivityGroupSummary,
} from "@/lib/agentActivityGroups"

import { AgentActivityMark } from "./AgentActivityNote"

/**
 * One row standing in for a run of agent traffic (DITTO-2489):
 * "Claude, Gmail Desk +3 · 12 messages". The whole row toggles the run open in
 * place; the chevron turns to show which way. The members render below it, in
 * order, when it is open. A run of only Discord events reads
 * "4 Discord events · SN118 #118" under Discord's mark.
 */
export function AgentActivityGroupRow(props: {
  group: AgentActivityGroup
  expanded: boolean
  onToggle: () => void
}) {
  const t = useT()
  const summary = () => agentActivityGroupSummary(props.group)
  const isDiscord = () => !!props.group.discordSources
  const names = () => {
    const { names, more } = summary()
    return names && more > 0
      ? t(msg("{{names}} +{{count}}"), { names, count: more })
      : names
  }
  // The row's two halves: who and how many, or how many and from where.
  const lead = () =>
    isDiscord()
      ? props.group.messages === 1
        ? t(msg("1 Discord event"))
        : t(msg("{{count}} Discord events"), { count: props.group.messages })
      : names() || t(msg("Agents"))
  const detail = () =>
    isDiscord()
      ? names()
      : props.group.messages === 1
        ? t(msg("1 message"))
        : t(msg("{{count}} messages"), { count: props.group.messages })
  const spoken = () => {
    const parts = { who: lead(), counts: detail() }
    if (!parts.counts)
      return props.expanded
        ? t(msg("Hide agent activity: {{who}}"), parts)
        : t(msg("Show agent activity: {{who}}"), parts)
    return props.expanded
      ? t(msg("Hide agent activity: {{who}}, {{counts}}"), parts)
      : t(msg("Show agent activity: {{who}}, {{counts}}"), parts)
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
        aria-label={spoken()}
        data-testid="agent-activity-group-trigger"
        onClick={() => props.onToggle()}
      >
        <AgentActivityMark discord={isDiscord()} />
        <span class="agent-activity-note-label" aria-hidden="true">
          {lead()}
        </span>
        <Show when={detail()}>
          <span class="agent-activity-group-counts" aria-hidden="true">
            {detail()}
          </span>
        </Show>
        <ChevronRight
          size={14}
          aria-hidden="true"
          class="agent-activity-row-chevron"
        />
      </button>
    </div>
  )
}
