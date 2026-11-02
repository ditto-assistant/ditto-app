import {
  clearLocalSelection,
  isLocalSessionID,
  openLocalSession,
} from "@/desktop/local-chat-state"
import { activeCodeThreadId } from "@/lib/codeThreads"
import { type Accessor, createSignal } from "solid-js"
import { cardSurfaceView, showChat } from "@/components/files/cardSurfaceState"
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
  requestCode,
  requestConnections,
  requestFiles,
  type RequestFilesOptions,
  requestFriends,
  requestMainAgent,
  requestMemories,
  requestNewChat,
  requestSettings,
  requestStudio,
  requestTemporaryChats,
  returnFromSettings,
  setFilesMemoryView,
  setFilesRouteState,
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
  pendingAgentThread,
  personalMainIsEmpty,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import type { ParsedView } from "@/lib/viewRoutes"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { studioPreviewEnabled } from "@/lib/studioPreview"

export type PrimarySurfaceDestination =
  | "chats"
  | "code"
  | "friends"
  | "files"
  | "studio"
  | "temporary"
  | "ai"
  | "connections"
type OpenTemporaryChatsOptions = {
  /** Put the caret in the composer once the surface is up. */
  focus?: boolean
}

const [friendSearchOpen, setFriendSearchOpen] = createSignal(false)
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
  friendSearchOpen: Accessor<boolean>
  friendsSearchQuery: Accessor<string>
  selectedFriendshipId: Accessor<number | null>
  temporaryChatDraft: Accessor<string>
  temporaryChatFocusRequest: Accessor<number>
  setTemporaryChatDraft: (value: string) => void
  setFriendsSearchQuery: (value: string) => void
  openPrimary: (destination: PrimarySurfaceDestination) => void
  openNewChat: (agent?: PendingAgentThread) => void
  /**
   * Ditto, the main agent, as the agents pane opens it: the empty Home screen
   * whose first send continues Main's one conversation. Creates no thread.
   */
  openMainChat: () => void
  /**
   * The pending draft was opened as Main and that Main has nothing in it yet,
   * so its first send writes Main itself rather than a child thread.
   */
  mainDraftWritesMain: () => boolean
  /**
   * The Main thread a Main draft sends into when chat placement finds no
   * existing chat for the message. `null` is personal Main's alias (the feed
   * with no session id). Undefined when the pending draft is not a Main draft,
   * or Main does not exist yet and its first send creates it (see
   * `mainDraftWritesMain`).
   */
  mainDraftMainThread: () => string | null | undefined
  openChatDirectory: () => void
  openMainAgent: () => void
  openThread: (threadId: string) => void
  openFiles: (options?: RequestFilesOptions) => void
  openStudio: () => void
  openFriends: () => void
  openFriendSearch: () => void
  closeFriendSearch: () => void
  openFriend: (friendshipId: number) => void
  clearFriendSelection: () => void
  openTemporaryChats: (options?: OpenTemporaryChatsOptions) => void
  openSettings: (tab?: SettingsSurfaceTab) => void
  returnFromSettings: () => void
  openAI: (tab?: SettingsSurfaceTab) => void
  openConnections: (tab?: SettingsSurfaceTab) => void
  openArchive: () => void
  openMemories: (tab?: MemoriesTab) => void
  openAgentTasks: () => void
  /** Ditto Code mode: the agent-tasks surface's Code view (`/code`). */
  openCode: () => void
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
  const closeFriendSearch = (): void => {
    setFriendSearchOpen(false)
  }
  const leaveCardSurface = (): void => {
    closeFriendSearch()
    clearPendingAgentThread()
    if (cardSurfaceView() !== "cards") return
    const target = showChat()
    if (target && target.threadId !== activeThreadId()) {
      setActiveThreadId(target.threadId)
    }
    if (target) setMainSurface(target.surface)
  }

  const openNewChat = (agent?: PendingAgentThread): void => {
    // Read the safe, already-loaded directory only on this action; no new
    // query or render-time dependency is needed to label a Main draft.
    const main = agent ? undefined : mainIdentity()
    {
      closeFriendSearch()
      showChat()
      setActiveThreadId(null)
      startNewAgentThread(
        agent ?? { agentId: main!.agentId, agentName: main!.name, main: true }
      )
      requestNewChat()
    }
  }

  const openMainChat = (): void => {
    const main = mainIdentity()
    openNewChat({
      agentId: main.agentId,
      agentName: main.name,
      main: true,
      continueMain: true,
    })
  }

  // Decided when read, not when the draft opened: launch opens the draft
  // before Main's feed has settled. An explicit New Thread never qualifies.
  const mainDraftWritesMain = (): boolean => {
    const pending = pendingAgentThread()
    if (!pending?.main) return false
    const main = mainIdentity()
    return (
      pending.agentId === main.agentId &&
      (main.virtual || (activeKgID() === "" && personalMainIsEmpty()))
    )
  }

  const mainDraftMainThread = (): string | null | undefined => {
    const pending = pendingAgentThread()
    if (!pending?.main) return undefined
    const main = mainIdentity()
    if (pending.agentId !== main.agentId || main.virtual) return undefined
    return main.mainThreadId === "main" ? null : main.mainThreadId
  }

  const openChatDirectory = (): void => {
    {
      closeFriendSearch()
      showChat()
      setActiveThreadId(null)
      clearPendingAgentThread()
      requestNewChat()
    }
  }

  const openMainAgent = (): void => {
    closeFriendSearch()
    const main = mainIdentity()
    if (main.virtual) {
      // No Main row exists to open yet: its draft writes Main on first send.
      openNewChat()
      return
    }
    clearPendingAgentThread()
    showChat()
    setActiveThreadId(main.mainThreadId === "main" ? null : main.mainThreadId)
    requestMainAgent()
  }

  const openThread = (threadId: string): void => {
    if (isLocalSessionID(threadId)) {
      openChatDirectory()
      openLocalSession(threadId)
      return
    }
    // Historical Search-card sessions open as ordinary conversations now —
    // the Cards surface hosts notifications, not threads (Aug 28 redesign).
    closeFriendSearch()
    showChat()
    setActiveThreadId(threadId)
    requestMainAgent()
  }

  const openFiles = (options: RequestFilesOptions = {}): void => {
    leaveCardSurface()
    requestFiles(options)
  }

  const openStudio = (): void => {
    if (!studioPreviewEnabled) return
    leaveCardSurface()
    requestStudio()
  }

  const openFriends = (): void => {
    leaveCardSurface()
    requestFriends()
  }

  const openFriendSearch = (): void => {
    {
      leaveCardSurface()
      setSelectedFriendshipId(null)
      requestFriends()
      setFriendSearchOpen(true)
    }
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

  const openCode = (): void => {
    leaveCardSurface()
    requestCode()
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
        // A Ditto Code task's thread belongs to Code: leaving it for Chats
        // goes to the chat directory rather than staying on the task.
        if (activeThreadId() && activeThreadId() !== activeCodeThreadId()) {
          requestMainAgent()
        } else openChatDirectory()
        break
      case "code":
        openCode()
        break
      case "friends":
        openFriends()
        break
      case "files":
        openFiles({ workspaceId: null, view: "recents", navigation: "browse" })
        break
      case "studio":
        openStudio()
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
        setFilesRouteState({
          category: view.filesCategory ?? "recents",
          artifactId: view.artifactId ?? null,
          ownerAgentId: view.ownerAgentId ?? null,
        })
        openFiles()
        setFilesMemoryView("closed")
        break
      case "studio":
        openStudio()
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
        if (view.filesMemoryView) {
          openFiles()
          setFilesMemoryView(view.filesMemoryView)
        } else openMemories(view.memoriesTab ?? undefined)
        break
      case "agent-tasks":
        if (view.codeView) openCode()
        else openAgentTasks()
        break
      case "browser":
        // The remote browser is a portal overlay, not a main surface: opening
        // it leaves whatever was underneath mounted (#2434).
        openBrowser()
        break
    }
  }

  // Guard the complete public intent: selecting a thread, clearing an unsent
  // target, and leaving cards are as much navigation as the final surface write.
  const guarded =
    <Args extends unknown[]>(action: (...args: Args) => void) =>
    (...args: Args): void =>
      runAfterSurfaceLeave(() => {
        clearLocalSelection()
        action(...args)
      })

  return {
    surface: mainSurface,
    activeThreadId,
    settingsTab: settingsSurfaceTab,
    memoriesTab,
    friendSearchOpen,
    friendsSearchQuery,
    selectedFriendshipId,
    temporaryChatDraft,
    temporaryChatFocusRequest,
    setTemporaryChatDraft,
    setFriendsSearchQuery,
    openPrimary: guarded(openPrimary),
    openNewChat: guarded(openNewChat),
    openMainChat: guarded(openMainChat),
    mainDraftWritesMain,
    mainDraftMainThread,
    openChatDirectory: guarded(openChatDirectory),
    openMainAgent: guarded(openMainAgent),
    openThread: guarded(openThread),
    openFiles: guarded(openFiles),
    openStudio: guarded(openStudio),
    openFriends: guarded(openFriends),
    openFriendSearch: guarded(openFriendSearch),
    closeFriendSearch,
    openFriend: guarded(openFriend),
    clearFriendSelection: guarded(clearFriendSelection),
    openTemporaryChats: guarded(openTemporaryChats),
    openSettings: guarded(openSettings),
    returnFromSettings: guarded(returnFromSettings),
    openAI: guarded(openAI),
    openConnections: guarded(openConnections),
    openArchive: guarded(openArchive),
    openMemories: guarded(openMemories),
    openAgentTasks: guarded(openAgentTasks),
    openCode: guarded(openCode),
    openBrowser,
    applyView: guarded(applyView),
  }
}
