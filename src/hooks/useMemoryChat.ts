import { type Accessor, createMemo } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import {
  type ResolvedPixelLook,
  resolvePixelLookForThread,
} from "@/components/live/livePixelLook"
import { sessionAgentId } from "@/components/threads/agentFolders"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { agentDisplayLabels } from "@/lib/agentDisplayLabels"
import { mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import { latestQueryData } from "@/lib/queryData"
import type { Memory } from "@/types/memory"

export interface MemoryChat {
  /** Whose chat it is, as shown in the sidebar. */
  name: string
  /** How that agent's Pixel looks. */
  look: ResolvedPixelLook
  graphId: string
  sessionId: string
}

/**
 * The chat a memory was said in. Undefined when it wasn't said in a chat (it
 * was saved by another app, for example), when it is from another Space, or
 * when its chat isn't in this person's list.
 */
export function useMemoryChat(
  memory: Accessor<Memory | null | undefined>
): Accessor<MemoryChat | undefined> {
  const t = useT()
  const activeKgID = useActiveGraphKgID()
  const { sessions } = useThreads()
  const agentsQuery = useChatAgents({ dittoAgentsOnly: true })
  const nameOf = (agent: ChatAgent) =>
    agent.kind === "main"
      ? mainAgentVisibleName(agent.name, t(msg("Ditto")))
      : agent.name.trim()

  return createMemo(() => {
    const from = memory()
    const kgID = activeKgID()
    if (!from?.sessionID || from.agentSaved || kgID === undefined) return
    // A voice call is part of its chat; every other source is not.
    if (from.source && from.source !== "realtime") return
    if (from.kgID !== kgID) return

    // A Space's main chat also has messages stored under the plain name.
    const sessionId =
      kgID && from.sessionID === "main" ? `main:${kgID}` : from.sessionID
    const agents = latestQueryData(agentsQuery)?.agents ?? []
    const session = sessions().find((row) => row.id === sessionId)
    const agentId = session ? sessionAgentId(session) : undefined
    const agent = agents.find(
      (row) =>
        (row.mainThreadId || row.id) === sessionId ||
        (agentId !== undefined && row.id === agentId)
    )
    if (!agent) return
    const name = agentDisplayLabels(agents, nameOf).get(agent.id)
    if (!name) return
    const look = resolvePixelLookForThread(
      agent.mainThreadId || agent.id,
      sessions(),
      agents,
      kgID
    )
    return { name, look, graphId: kgID, sessionId }
  })
}
