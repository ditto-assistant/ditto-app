import { useLocation, useNavigate } from "@solidjs/router"
import { createMemo, onCleanup, onMount, untrack } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { useChatSocket } from "@/contexts/ChatSocketContext"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import {
  agentTasksView,
  filesMemoryView,
  filesRouteState,
} from "@/hooks/useHomeScreen"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import {
  createReplyWatcher,
  type LiveActionDriver,
  type LiveAgentRef,
  type LiveClientSnapshot,
  registerLiveActionDriver,
} from "@/lib/liveClientActions"
import { currentLiveSurfaceKey, isShellPath } from "@/lib/liveDestinations"
import { requestLivePrompt } from "@/lib/livePromptEvents"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import { getMemoryText } from "@/lib/memory-utils"
import { buildViewPath, parsePathToView } from "@/lib/viewRoutes"

const COMPOSER_READY_TIMEOUT_MS = 3000
const COMPOSER_RETRY_MS = 120

/**
 * Let Solid flush and the browser lay out the surface we just opened. Frames
 * never fire in a hidden tab — a voice session keeps running with the app in
 * the background — so a timeout bounds the wait.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 100)
    if (typeof requestAnimationFrame !== "function") return
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer)
        resolve()
      })
    )
  })
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function lastActivity(session: Session): number {
  const value = session.lastActivityAt ?? session.updatedAt
  const time = value ? new Date(value).getTime() : 0
  return Number.isFinite(time) ? time : 0
}

/**
 * Lets Live Mode drive the app. LiveModeProvider is mounted above the Router
 * and the composer so the voice session survives every navigation; this
 * component sits inside the Router (at the root route, so it is mounted on
 * every page) and registers the commands Live Mode's client actions run.
 *
 * Every command goes through the mechanism a click would use — the surface
 * coordinator, the router, and the composer's own submit — never the DOM.
 */
export default function LiveActionBridge() {
  const location = useLocation()
  const navigate = useNavigate()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const chatAgents = useChatAgents()
  const activeKgID = useActiveGraphKgID()
  const chatSocket = useChatSocket()
  const conversation = useConversationHistory()

  /** Every agent the app has loaded. Read in commands only, never in render. */
  const knownAgents = (): ChatAgent[] => {
    const fromQuery = chatAgents.isSuccess
      ? (untrack(() => chatAgents.data)?.agents ?? [])
      : []
    const byId = new Map<string, ChatAgent>()
    for (const agent of [...fromQuery, ...threads.sidebarAgents()]) {
      byId.set(agent.id, agent)
    }
    return [...byId.values()]
  }

  const mainIdentity = () =>
    resolveMainAgentIdentity(
      activeKgID(),
      threads.sidebarAgents(),
      threads.sessions()
    )

  const activeAgentId = (): string | null => {
    const surface = surfaces.surface()
    const pending = pendingAgentThread()
    if (surface === "new-chat" && pending) return pending.agentId
    const threadId = threads.activeThreadId()
    if (!threadId) {
      return surface === "chat" || surface === "new-chat"
        ? mainIdentity().agentId
        : null
    }
    const session = threads.sessions().find((row) => row.id === threadId)
    if (session?.agentId) return session.agentId
    const owner = threads
      .sidebarAgents()
      .find((agent) => agent.mainThreadId === threadId)
    return owner?.id ?? threadId
  }

  const snapshot = createMemo<LiveClientSnapshot>(() => ({
    route: location.pathname,
    surface: currentLiveSurfaceKey({
      pathname: location.pathname,
      surface: surfaces.surface(),
      settingsTab: surfaces.settingsTab(),
      memoriesTab: surfaces.memoriesTab(),
      agentTasksView: agentTasksView(),
      filesMemoryView: filesMemoryView(),
    }),
    activeAgentId: activeAgentId(),
    activeThreadId: threads.activeThreadId(),
  }))

  /** Off the shell (e.g. /rewards), state alone shows nothing: route back. */
  const showShell = (): void => {
    if (isShellPath(location.pathname)) return
    navigate(
      buildViewPath({
        surface: surfaces.surface(),
        threadId: threads.activeThreadId(),
        settingsTab: surfaces.settingsTab(),
        memoriesTab: surfaces.memoriesTab(),
        filesCategory: filesRouteState().category,
        filesMemoryView: filesMemoryView(),
        agentTasksView: agentTasksView(),
      })
    )
  }

  const resolveAgent = (agentId: string | null): LiveAgentRef | null => {
    const main = mainIdentity()
    const id = agentId ?? untrack(activeAgentId) ?? main.agentId
    if (id === main.agentId || id === "main") {
      return { agentId: main.agentId, name: main.name, main: true }
    }
    const agent = knownAgents().find((row) => row.id === id)
    if (agent) {
      return {
        agentId: agent.id,
        name: agent.name || "that agent",
        main: false,
      }
    }
    // An agent whose loaded thread is the only record of it.
    const session = threads.sessions().find((row) => row.agentId === id)
    return session
      ? { agentId: id, name: session.title || "that agent", main: false }
      : null
  }

  /** The thread an agent opens to: the open one, its latest, or its main. */
  const agentThread = (agent: LiveAgentRef): string | null => {
    const active = threads.activeThreadId()
    const sessions = threads.sessions()
    if (
      active &&
      sessions.find((row) => row.id === active)?.agentId === agent.agentId
    )
      return active
    const latest = sessions
      .filter((row) => row.agentId === agent.agentId)
      .sort((a, b) => lastActivity(b) - lastActivity(a))[0]
    if (latest) {
      threads.registerThreadMetadata(latest, knownAgents())
      return latest.id
    }
    const row = knownAgents().find(
      (candidate) => candidate.id === agent.agentId
    )
    return row?.mainThreadId || null
  }

  const openAgent: LiveActionDriver["openAgent"] = async (agent, options) => {
    if (options.newChat) {
      if (agent.main) surfaces.openNewChat()
      else
        surfaces.openNewChat({ agentId: agent.agentId, agentName: agent.name })
    } else if (agent.main) {
      surfaces.openMainAgent()
    } else {
      const threadId = agentThread(agent)
      if (threadId) surfaces.openThread(threadId)
      else
        surfaces.openNewChat({ agentId: agent.agentId, agentName: agent.name })
    }
    showShell()
    await settle()
    return true
  }

  const focusAgent: LiveActionDriver["focusAgent"] = async (agent) => {
    const current = snapshot()
    const onChat =
      isShellPath(location.pathname) &&
      (surfaces.surface() === "chat" || surfaces.surface() === "new-chat")
    if (!onChat || current.activeAgentId !== agent.agentId) {
      await openAgent(agent, { newChat: false })
    }
    return { ok: true, threadId: threads.activeThreadId() ?? undefined }
  }

  const submit: LiveActionDriver["submit"] = async (text, threadId) => {
    // The composer remounts with the surface it belongs to; wait for it.
    const deadline = Date.now() + COMPOSER_READY_TIMEOUT_MS
    for (;;) {
      const receipt = await requestLivePrompt({ text, threadId })
      if (receipt.status !== "unavailable" || Date.now() >= deadline)
        return receipt
      await sleep(COMPOSER_RETRY_MS)
    }
  }

  const watchReply: LiveActionDriver["watchReply"] = (target) => {
    const sessionId = target.threadId ?? "main"
    return createReplyWatcher({
      threadId: target.threadId,
      subscribe: (listener) => {
        const client = untrack(chatSocket.client)
        return client ? client.onEvent(listener) : () => {}
      },
      isStreaming: () => conversation.isSessionStreaming(sessionId),
      readFinalReply: () => {
        if ((threads.activeThreadId() ?? undefined) !== target.threadId)
          return null
        const latest = conversation.messages().at(-1)
        return latest ? getMemoryText(latest).response : null
      },
    })
  }

  const driver: LiveActionDriver = {
    snapshot,
    navigate: async (destination) => {
      const { path } = destination.target
      if (
        destination.target.kind === "route" ||
        !isShellPath(location.pathname)
      ) {
        // A fresh shell mount hydrates its surface from the path itself.
        navigate(path)
      } else {
        surfaces.applyView(parsePathToView(path))
      }
      await settle()
      return true
    },
    resolveAgent,
    openAgent,
    focusAgent,
    watchReply,
    submit,
  }

  onMount(() => onCleanup(registerLiveActionDriver(driver)))
  return null
}
