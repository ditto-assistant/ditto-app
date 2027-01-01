import type { Accessor } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import { useChatAgents } from "@/hooks/useChatAgents"
import { msg, useT } from "@/i18n"
import { agentDisplayLabels } from "@/lib/agentDisplayLabels"
import { isMentionableDittoAgent } from "@/lib/chat/mentionSearch"
import { agentForMention } from "@/lib/contextMentions"
import { mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import { latestQueryData } from "@/lib/queryData"

/**
 * The name of the agent a sent `@agent:` mention stands for, undefined while
 * it is unknown or once the agent is gone. Reads the same list as the @ menu,
 * so a sent message shows the name that was picked there.
 */
export function useAgentMentionName(
  mentionId: Accessor<string>
): Accessor<string | undefined> {
  const t = useT()
  const agents = useChatAgents({ dittoAgentsOnly: true })
  const nameOf = (agent: ChatAgent) =>
    agent.kind === "main"
      ? mainAgentVisibleName(agent.name, t(msg("Ditto")))
      : agent.name.trim()
  return () => {
    const all = latestQueryData(agents)?.agents ?? []
    const agent = agentForMention(mentionId(), all)
    if (!agent) return undefined
    // Agents that share a name carry the short code the menu shows.
    const labels = agentDisplayLabels(
      all.filter((item) => isMentionableDittoAgent(item)),
      nameOf
    )
    return labels.get(agent.id) || nameOf(agent) || undefined
  }
}
