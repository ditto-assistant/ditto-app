import { Brain, ChevronRight } from "lucide-solid"
import { Show } from "solid-js"
import { useAgentMemory } from "@/hooks/useAgentMemory"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { msg, useT } from "@/i18n"
import { latestQueryData } from "@/lib/queryData"
import "./AgentMemory.css"

const PREVIEW_TOPICS = 3

/**
 * The one line about an agent's memory in chat details. It names the agent's
 * main topics and opens the rest.
 */
export default function AgentMemoryRow(props: {
  agentId: string
  onOpen: () => void
}) {
  const t = useT()
  const kgId = useActiveGraphKgID()
  const query = useAgentMemory(() => props.agentId, kgId)
  const overview = () => latestQueryData(query)
  const summary = () => {
    const data = overview()
    if (!data) return ""
    if (!data.total) return t(msg("Nothing yet"))
    return data.groups
      .map((group) => group.name)
      .filter(Boolean)
      .slice(0, PREVIEW_TOPICS)
      .join(", ")
  }
  return (
    <Show when={!query.isError || overview()}>
      <button type="button" class="agent-memory-row" onClick={props.onOpen}>
        <Brain size={18} aria-hidden="true" />
        <span class="agent-memory-row__copy">
          <strong>{t(msg("Memory"))}</strong>
          <small>{summary()}</small>
        </span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </Show>
  )
}
