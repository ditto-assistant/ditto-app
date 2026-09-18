import { type Accessor, batch, createSignal } from "solid-js"
import {
  showV2Chat,
  v2CardSurfaceView,
} from "@/components/v2/v2CardSurfaceState"
import {
  getLastNavigationSpaceTab,
  mainSurface,
  type MainSurface,
  memoriesTab,
  type MemoriesTab,
  requestAgentTasks,
  requestAI,
  requestArchive,
  requestBrowser,
  requestConnections,
  requestFiles,
  type RequestFilesOptions,
  requestFriends,
  requestMainAgent,
  requestMemories,
  requestNewChat,
  requestSettings,
  requestTemporaryChats,
  setMainSurface,
  setMemoriesTab,
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import {
  clearPendingAgentThread,
  type PendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import type { ParsedView } from "@/lib/viewRoutes"

export type PrimarySurfaceDestination =
  | "chats"
  | "friends"
  | "files"
  | "temporary"
  | "ai"
  | "connections"
export type V2FriendsView = "contacts" | "explore"
type OpenTemporaryChatsOptions = {
  /** Put the caret in the composer once the surface is up. */
  focus?: boolean
}

const [friendsView, setFriendsView] = createSignal<V2FriendsView>("contacts")
const [friendsSearchQuery, setFriendsSearchQuery] = createSignal("")
const [selectedFriendshipId, setSelectedFriendshipId] = createSignal<
  number | null
>(null)
// The Temporary Chats composer draft. Separate from the per-thread chat draft
// so a half-typed temporary message never lands in a saved thread, and vice
// versa.
const [temporaryChatDraft, setTemporaryChatDraft] = createSignal("")
const [temporaryChatFocusRequest, setTemporaryChatFocusRequest] =
  createSignal(0)

export interface SurfaceCoordinator {
  surface: Accessor<MainSurface>
  activeThreadId: Accessor<string | null>
  settingsTab: Accessor<SettingsSurfaceTab>
  memoriesTab: Accessor<MemoriesTab>
  friendsView: Accessor<V2FriendsView>
  friendsSearchQuery: Accessor<string>
  selectedFriendshipId: Accessor<number | null>
  temporaryChatDraft: Accessor<string>
  temporaryChatFocusRequest: Accessor<number>
  setTemporaryChatDraft: (value: string) => void
  setFriendsSearchQuery: (value: string) => void
  openPrimary: (destination: PrimarySurfaceDestination) => void
  openNewChat: (agent?: PendingAgentThread) => void
  openChatDirectory: () => void
  openMainAgent: () => void
  openThread: (threadId: string) => void
  openFiles: (options?: RequestFilesOptions) => void
  openFriends: (view?: V2FriendsView) => void
  openFriend: (friendshipId: number) => void
  clearFriendSelection: () => void
  openTemporaryChats: (options?: OpenTemporaryChatsOptions) => void
  openSettings: (tab?: SettingsSurfaceTab) => void
  openAI: (tab?: SettingsSurfaceTab) => void
  openConnections: (tab?: SettingsSurfaceTab) => void
  openArchive: () => void
  openMemories: (tab?: MemoriesTab) => void
  openAgentTasks: () => void
  openBrowser: () => void
  applyView: (view: ParsedView) => void
}

/**
 * Owns the ordering and cross-state invariants for changing the app's primary
 * surface. The URL adapter, V2 shell, thread directory, and search surface all
 * use this same command interface instead of coordinating module signals and
 * ThreadContext independently.
 */
export function useSurfaceCoordinator(): SurfaceCoordinator {
  const { activeThreadId, setActiveThreadId, sidebarAgents, sessions } =
    useThreads()
  const activeKgID = useActiveGraphKgID()
  const mainIdentity = () =>
    resolveMainAgentIdentity(activeKgID(), sidebarAgents(), sessions())
  const leaveCardSurface = (): void => {
    clearPendingAgentThread()
    if (v2CardSurfaceView() !== "cards") return
    const target = showV2Chat()
    if (target && target.threadId !== activeThreadId()) {
      setActiveThreadId(target.threadId)
    }
    if (target) setMainSurface(target.surface)
  }

  const openNewChat = (agent?: PendingAgentThread): void => {
    // Read the safe, already-loaded directory only on this action; no new
    // query or render-time dependency is needed to label a Main draft.
    const main = agent ? undefined : mainIdentity()
    batch(() => {
      showV2Chat()
      setActiveThreadId(null)
      startNewAgentThread(
        agent ?? { agentId: main!.agentId, agentName: main!.name }
      )
      requestNewChat()
    })
  }

  const openChatDirectory = (): void => {
    batch(() => {
      showV2Chat()
      setActiveThreadId(null)
      clearPendingAgentThread()
      requestNewChat()
    })
  }

  const openMainAgent = (): void => {
    const main = mainIdentity()
    if (main.virtual) {
      openNewChat({ agentId: main.agentId, agentName: main.name })
      return
    }
    clearPendingAgentThread()
    showV2Chat()
    setActiveThreadId(main.mainThreadId === "main" ? null : main.mainThreadId)
    requestMainAgent()
  }

  const openThread = (threadId: string): void => {
    // Historical Search-card sessions open as ordinary conversations now —
    // the Cards surface hosts notifications, not threads (Aug 28 redesign).
    showV2Chat()
    setActiveThreadId(threadId)
    requestMainAgent()
  }

  const openFiles = (options: RequestFilesOptions = {}): void => {
    leaveCardSurface()
    requestFiles(options)
  }

  const openFriends = (view?: V2FriendsView): void => {
    leaveCardSurface()
    if (view) setFriendsView(view)
    if (view) setSelectedFriendshipId(null)
    requestFriends()
  }

  const openFriend = (friendshipId: number): void => {
    leaveCardSurface()
    setSelectedFriendshipId(friendshipId)
    requestFriends()
  }

  const clearFriendSelection = (): void => {
    setSelectedFriendshipId(null)
  }

  const openTemporaryChats = (
    options: OpenTemporaryChatsOptions = {}
  ): void => {
    leaveCardSurface()
    if (options.focus) {
      setTemporaryChatFocusRequest((current) => current + 1)
    }
    requestTemporaryChats()
  }

  const openSettings = (tab?: SettingsSurfaceTab): void => {
    leaveCardSurface()
    requestSettings(tab ?? getLastNavigationSpaceTab("settings"))
  }

  const openAI = (tab?: SettingsSurfaceTab): void => {
    leaveCardSurface()
    requestAI(tab)
  }

  const openConnections = (tab?: SettingsSurfaceTab): void => {
    leaveCardSurface()
    requestConnections(tab)
  }

  const openArchive = (): void => {
    leaveCardSurface()
    requestArchive()
  }

  const openMemories = (tab?: MemoriesTab): void => {
    leaveCardSurface()
    if (tab) setMemoriesTab(tab)
    requestMemories()
  }

  const openAgentTasks = (): void => {
    leaveCardSurface()
    requestAgentTasks()
  }

  // The remote browser floats above whatever surface is up, so it must not
  // leave the card surface or touch the active thread.
  const openBrowser = (): void => {
    requestBrowser()
  }

  const openPrimary = (destination: PrimarySurfaceDestination): void => {
    if (destination !== "temporary") leaveCardSurface()
    switch (destination) {
      case "chats":
        if (activeThreadId()) requestMainAgent()
        else openChatDirectory()
        break
      case "friends":
        openFriends()
        break
      case "files":
        openFiles({ workspaceId: null, view: "list", navigation: "browse" })
        break
      case "temporary":
        openTemporaryChats()
        break
      case "ai":
        openAI()
        break
      case "connections":
        openConnections()
        break
    }
  }

  const applyView = (view: ParsedView): void => {
    switch (view.surface) {
      case "new-chat":
        // Navigating home returns to the directory. ViewUrlSync handles the
        // one-time ordinary app launch separately through openNewChat().
        openChatDirectory()
        break
      case "chat":
        if (view.threadId) openThread(view.threadId)
        else openMainAgent()
        break
      case "files":
        openFiles()
        break
      case "friends":
        openFriends()
        break
      case "temporary":
        openTemporaryChats()
        break
      case "settings":
        openSettings(view.settingsTab ?? undefined)
        break
      case "ai":
        openAI(view.settingsTab ?? undefined)
        break
      case "connections":
        openConnections(view.settingsTab ?? undefined)
        break
      case "archived":
        openArchive()
        break
      case "memories":
        openMemories(view.memoriesTab ?? undefined)
        break
      case "agent-tasks":
        openAgentTasks()
        break
      case "browser":
        // The remote browser is a portal overlay, not a main surface: opening
        // it leaves whatever was underneath mounted (#2434).
        openBrowser()
        break
    }
  }

  return {
    surface: mainSurface,
    activeThreadId,
    settingsTab: settingsSurfaceTab,
    memoriesTab,
    friendsView,
    friendsSearchQuery,
    selectedFriendshipId,
    temporaryChatDraft,
    temporaryChatFocusRequest,
    setTemporaryChatDraft,
    setFriendsSearchQuery,
    openPrimary,
    openNewChat,
    openChatDirectory,
    openMainAgent,
    openThread,
    openFiles,
    openFriends,
    openFriend,
    clearFriendSelection,
    openTemporaryChats,
    openSettings,
    openAI,
    openConnections,
    openArchive,
    openMemories,
    openAgentTasks,
    openBrowser,
    applyView,
  }
}
