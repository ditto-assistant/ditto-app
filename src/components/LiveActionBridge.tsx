import { navigationCommand } from "@/lib/surfaceNavigation"
import { useLocation, useNavigate } from "@solidjs/router"
import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, onSettled, untrack } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { useChatSocket } from "@/contexts/ChatSocketContext"
import { useOptionalLiveMode } from "@/contexts/LiveModeContext"
import { desktopLiveActive } from "@/desktop/liveLauncherState"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { CHAT_AGENTS_QUERY_KEY, useChatAgents } from "@/hooks/useChatAgents"
import {
  UNRESOLVED_GRAPH_SCOPE,
  useConversationHistory,
} from "@/hooks/useConversationHistory"
import {
  agentTasksView,
  filesMemoryView,
  filesRouteState,
} from "@/hooks/useHomeScreen"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import {
  canStepWithinDocument,
  createReplyWatcher,
  followClientEvents,
  type LiveActionDriver,
  type LiveAgentRef,
  type LiveClientSnapshot,
  type LiveNavigationLike,
  registerLiveActionDriver,
  replyFromFeed,
} from "@/lib/liveClientActions"
import {
  currentLiveSurfaceKey,
  findLiveDestination,
  isShellPath,
} from "@/lib/liveDestinations"
import { submitWhenComposerReady } from "@/lib/livePromptEvents"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import { useAppPageUrlsEnabled } from "@/lib/appPageRoutes"
import { buildViewPath, parsePathToView } from "@/lib/viewRoutes"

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

/** Inside the server's 10s budget for a non-prompt action. */
export const HISTORY_STEP_TIMEOUT_MS = 5000

/** Identity of the current history entry, to tell whether a step happened. */
function historyEntryKey(): string {
  const nav = (window as { navigation?: { currentEntry?: { key?: string } } })
    .navigation
  return (
    nav?.currentEntry?.key ?? `${historyDepth() ?? "?"}|${window.location.href}`
  )
}

/** The router's per-entry depth (`history.state._depth`), or null. */
function historyDepth(): number | null {
  const state: unknown = typeof window === "undefined" ? null : history.state
  const depth =
    state && typeof state === "object"
      ? (state as { _depth?: unknown })._depth
      : undefined
  return typeof depth === "number" ? depth : null
}

/** Resolves true on the next popstate, false if none arrives in time. */
function nextPopState(timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (moved: boolean) => {
      clearTimeout(timer)
      window.removeEventListener("popstate", onPop)
      resolve(moved)
    }
    const onPop = () => done(true)
    const timer = setTimeout(() => done(false), timeoutMs)
    window.addEventListener("popstate", onPop)
  })
}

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
  const live = useOptionalLiveMode()
  const appPageUrlsEnabled = useAppPageUrlsEnabled()
  // Warm the roster when either Live surface starts, but not on every idle
  // account switch. Unknown-agent actions can still explicitly refresh it.
  const chatAgents = useChatAgents({
    enabled: () => !!live?.isActive() || desktopLiveActive(),
  })
  const activeKgID = useActiveGraphKgID()
  const chatSocket = useChatSocket()
  const queryClient = useQueryClient()
  const auth = useAuth()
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

  // History entries this document created. Without the Navigation API, these
  // bounds keep history steps inside the app: stepping into another document
  // (another site, or a full load) would end the voice session.
  const loadDepth = historyDepth()
  let maxDepth = loadDepth
  createEffect(
    () => [location.key, location.pathname],
    () => {
      const depth = historyDepth()
      if (depth !== null && (maxDepth === null || depth > maxDepth))
        maxDepth = depth
    }
  )

  const canStep = (direction: "back" | "forward"): boolean =>
    canStepWithinDocument(direction, {
      navigation: (window as { navigation?: LiveNavigationLike }).navigation,
      depth: historyDepth(),
      loadDepth,
      maxDepth,
    })

  /** A spoken name for what is on screen now. */
  const currentLabel = (): string => {
    const current = snapshot()
    if (current.surface === "chat") {
      const agent = resolveAgent(current.activeAgentId)
      return agent ? `the ${agent.name} chat` : "the chat"
    }
    return findLiveDestination(current.surface)?.label ?? "the previous page"
  }

  const isMainChat = (): boolean => {
    const threadId = threads.activeThreadId()
    return threadId === null || threadId === mainIdentity().mainThreadId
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
      filesCategory: filesRouteState().category,
      mainChat: isMainChat(),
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

  const submit: LiveActionDriver["submit"] = (text, threadId, signal) =>
    submitWhenComposerReady({ text, threadId }, { signal })

  const watchReply: LiveActionDriver["watchReply"] = (target) => {
    const sessionId = target.threadId ?? "main"
    // The graph and feed the send landed in, captured now: the user may move
    // to another thread, surface or graph before the reply finishes.
    const graphID = activeKgID()
    const feedScope = {
      uid: auth.user()?.uid ?? "",
      accountVersion: auth.accountScopedStateVersion(),
      // The scope the conversation store keys feeds by while unresolved.
      graphID: graphID ?? UNRESOLVED_GRAPH_SCOPE,
      sessionID: sessionId,
    }
    return createReplyWatcher({
      threadId: target.threadId,
      prompt: target.text,
      subscribe: (listener) => followClientEvents(chatSocket.client, listener),
      isStreaming: () => conversation.isSessionStreaming(sessionId, graphID),
      readFinalReply: () => {
        const key = conversation.resolveConversationFeedKey(feedScope)
        return key
          ? replyFromFeed(queryClient.getQueryData(key), target.text)
          : null
      },
    })
  }

  const driver: LiveActionDriver = {
    agentScope: () =>
      JSON.stringify([
        auth.user()?.uid,
        activeKgID(),
        auth.accountScopedStateVersion(),
      ]),
    snapshot,
    navigate: async (destination) => {
      const { path } = destination.target
      if (
        destination.target.kind === "route" ||
        !isShellPath(location.pathname)
      ) {
        // A fresh shell mount hydrates its surface from the path itself.
        // A Live Mode command, not URL syncing: the phone home steps aside,
        // once the route's leave guard (if any) lets it go.
        navigationCommand(() => navigate(path))()
      } else {
        const [pathname, rawSearch = ""] = path.split("?")
        surfaces.applyView(
          parsePathToView(pathname, rawSearch ? `?${rawSearch}` : "", {
            appPageUrls: appPageUrlsEnabled(),
          }),
          { announce: true }
        )
      }
      await settle()
      return true
    },
    history: async (direction) => {
      if (!canStep(direction)) return null
      const before = historyEntryKey()
      const popped = nextPopState(HISTORY_STEP_TIMEOUT_MS)
      navigate(direction === "back" ? -1 : 1)
      // A missing popstate is not proof the traversal did not happen: judge
      // by the entry itself. One that lands later still reaches the server
      // through the popstate context resend.
      if (!(await popped) && historyEntryKey() === before) return null
      await settle()
      return currentLabel()
    },
    resolveAgent,
    refreshAgents: async () => {
      // What creating an agent in the app does: the sidebar reads both lists.
      // Invalidation refreshes any active observers. The bridge's observer
      // can be disabled while Live is idle, so explicitly fetch it as well.
      // Only the agent list gates the action; the sidebar's session lanes
      // catch up in the background.
      const uid = auth.user()?.uid
      const kgID = activeKgID()
      void queryClient.invalidateQueries({ queryKey: ["sessions"] })
      const invalidation = queryClient.invalidateQueries({
        queryKey: [CHAT_AGENTS_QUERY_KEY],
      })
      if (!uid || kgID === undefined) {
        await invalidation
        return
      }
      // When another surface observes this query, invalidation may already
      // have started its fetch. Join it instead of canceling or duplicating it.
      await Promise.all([
        invalidation,
        chatAgents.refetch({ cancelRefetch: false }),
      ])
    },
    openAgent,
    focusAgent,
    watchReply,
    submit,
  }

  onSettled(() => {
    return registerLiveActionDriver(driver)
  })
  return null
}
