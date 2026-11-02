import { Bot, ChevronDown, ChevronUp } from "@/components/shell/AppIcons"
import { msg, T, useT } from "@/i18n"

/**
 * The resting state of an agent exchange: provenance, the first line of what
 * the agent asked, and one control to open the whole exchange.
 */
export function AgentExchangeSummary(props: {
  preview: string
  onOpen: () => void
}) {
  const t = useT()
  return (
    <button
      type="button"
      class="agent-exchange-summary"
      aria-expanded="false"
      aria-label={t(msg("Show agent message and reply"))}
      data-testid="agent-exchange-summary"
      onClick={() => props.onOpen()}
    >
      <span class="agent-exchange-summary-label">
        <Bot size={14} aria-hidden="true" class="shrink-0" />
        <span class="agent-exchange-summary-name">
          <T>Agent message</T>
        </span>
        <span>
          <T>via MCP</T>
        </span>
      </span>
      <span class="agent-exchange-summary-preview">{props.preview}</span>
      <ChevronDown
        size={16}
        aria-hidden="true"
        class="agent-exchange-chevron"
      />
    </button>
  )
}

/** Returns an opened exchange to its resting state. */
export function AgentExchangeCollapse(props: { onClose: () => void }) {
  return (
    <button
      type="button"
      class="agent-exchange-collapse"
      aria-expanded="true"
      data-testid="agent-exchange-collapse"
      onClick={() => props.onClose()}
    >
      <T>Collapse</T>
      <ChevronUp size={14} aria-hidden="true" />
    </button>
  )
}
