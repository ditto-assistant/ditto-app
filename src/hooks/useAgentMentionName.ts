import type { Accessor } from "solid-js"
import { useChatAgents } from "@/hooks/useChatAgents"
import { msg, useT } from "@/i18n"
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
  return () => {
    const agent = agentForMention(
      mentionId(),
      latestQueryData(agents)?.agents ?? []
    )
    if (!agent) return undefined
    return agent.kind === "main"
      ? mainAgentVisibleName(agent.name, t(msg("Ditto")))
      : agent.name.trim() || undefined
  }
}
