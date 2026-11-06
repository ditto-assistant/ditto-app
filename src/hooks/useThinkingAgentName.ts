import { msg, useT } from "@/i18n"
import { thinkingAgentName } from "@/components/shell/thinkingAgentName"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useThreads } from "@/hooks/useThreads"

/**
 * "<agent> is thinking…" for any loaded chat (DITTO-1996), read by every
 * sidebar row that marks a reply in flight so they all name the same agent
 * the chat itself does.
 */
export function useThinkingLabel(): (threadId: string | null) => string {
  const t = useT()
  const { sessions, sidebarAgents } = useThreads()
  const activeKgID = useActiveGraphKgID()
  return (threadId) =>
    t(msg("{{name}} is thinking…"), {
      name: thinkingAgentName(
        threadId,
        sessions(),
        sidebarAgents(),
        activeKgID()
      ),
    })
}
