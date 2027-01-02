import {
  clearLocalSelection,
  isLocalSessionID,
  openLocalSession,
} from "@/desktop/local-chat-state"
import { clearActiveGroupChat } from "@/lib/groupChatState"
import {
  activeCodeRouterThreadId,
  activeCodeThreadId,
  activePersonalPRThreadId,
} from "@/lib/codeThreads"
import { type Accessor, createSignal } from "solid-js"
import { cardSurfaceView, showChat } from "@/components/files/cardSurfaceState"
import {
  getLastSettingsTab,
  mainSurface,
  type MainSurface,
  memoriesTab,
  type MemoriesTab,
  requestAgentTasks,
  requestArchive,
  requestBrowser,
  requestCode,
  requestFiles,
  type RequestFilesOptions,
  requestFriends,
  requestMainAgent,
  requestMemories,
  requestNewChat,
  requestSettings,
  type RequestSettingsOptions,
  requestStudio,
  requestTemporaryChats,
  requestTodoBoard,
  requestTodos,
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
import { graphProjectionPending } from "@/hooks/activeGraphParam"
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
import { navigationCommand, withoutAnnouncing } from "@/lib/surfaceNavigation"
import { studioPreviewEnabled } from "@/lib/studioPreview"
import { settingsHeld, settingsHeldForConsent } from "@/lib/settingsHold"

export type PrimarySurfaceDestination =
  | "chats"
  | "code"
  | "friends"
  | "files"
  | "studio"
  | "temporary"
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
  /** Default launch into Main: opens Main if it exists, otherwise stays draft-free. */
  openMainLaunch: () => void
  openThread: (threadId: string) => void
  openFiles: (options?: RequestFilesOptions) => void
  openStudio: () => void
  openFriends: () => void
  openFriendSearch: () => void
  closeFriendSearch: () => void
  openFriend: (friendshipId: number) => void
  clearFriendSelection: () => void
  openTemporaryChats: (options?: OpenTemporaryChatsOptions) => void
  openSettings: (
    tab?: SettingsSurfaceTab,
    options?: RequestSettingsOptions
  ) => void
  returnFromSettings: () => void
  openArchive: () => void
  /** The active Space's to-do board. */
  openTodoBoard: () => void
  openMemories: (tab?: MemoriesTab) => void
  openAgentTasks: () => void
  /** Ditto Code mode: the agent-tasks surface's Code view (`/code`). */
  openCode: () => void
  openBrowser: () => void
  /**
   * Mirror a parsed view onto the surfaces. Quiet by default (URL syncing);
   * a caller acting on a command (Live Mode) passes `announce` so the phone
   * home steps aside, after any leave-guard deferral has run.
   */
  applyView: (view: ParsedView, options?: { announce?: boolean }) => void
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
  // A space switch applies its route (`/chat` opens Main) inside the same
  // projection that writes the new alias, and Solid commits that write at the
  // flush: the kgID and the directory read here still describe the space
  // being left. Resolving from them selected the old space's `main:<kg>` in
  // the new one, whose lookup 404ed as "Couldn't open that chat" (DITTO-2802,
  // ref dbsc1dfrfp5h6s0ldal0). Mid-projection, name Main by its alias: the
  // graph reset already selected it, and the server resolves it in whichever
  // space is active. `resolvedIn` names the space whose directory answered.
  const mainIdentity = () => {
    if (graphProjectionPending())
      return {
        ...resolveMainAgentIdentity(undefined, []),
        resolvedIn: undefined,
      }
    const kgID = activeKgID()
    return {
      ...resolveMainAgentIdentity(kgID, sidebarAgents(), sessions()),
      resolvedIn: kgID,
    }
  }
  const closeFriendSearch = (): void => {
    setFriendSearchOpen(false)
  }
  const leaveCardSurface = (): void => {
    clearActiveGroupChat()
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
      clearActiveGroupChat()
      closeFriendSearch()
      showChat()
      setActiveThreadId(null)
      startNewAgentThread(
        agent ?? { agentId: main!.agentId, agentName: main!.name, main: true },
        agent && !agent.main && !agent.continueMain
          ? { fresh: true }
          : undefined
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

  const openMainAgentWithVirtualFallback = (
    createDraftIfVirtual: boolean
  ): void => {
    clearActiveGroupChat()
    closeFriendSearch()
    const main = mainIdentity()
    if (main.virtual) {
      // No Main row exists to open yet: interactive navigation opens a draft
      // that writes Main on first send, while default launch stays draft-free.
      if (createDraftIfVirtual) openNewChat()
      else openChatDirectory()
      return
    }
    clearPendingAgentThread()
    showChat()
    if (main.mainThreadId === "main") setActiveThreadId(null)
    else setActiveThreadId(main.mainThreadId, { resolvedIn: main.resolvedIn })
    requestMainAgent()
  }

  const openMainAgent = (): void => {
    openMainAgentWithVirtualFallback(true)
  }

  const openMainLaunch = (): void => {
    openMainAgentWithVirtualFallback(false)
  }

  const openChatDirectory = (): void => {
    clearActiveGroupChat()
    closeFriendSearch()
    showChat()
    setActiveThreadId(null)
    clearPendingAgentThread()
    requestNewChat()
  }

  const openThread = (threadId: string): void => {
    clearActiveGroupChat()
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

  const openSettings = (
    tab?: SettingsSurfaceTab,
    options?: RequestSettingsOptions
  ): void => {
    const bypassHold =
      mainSurface() === "settings" ||
      (!settingsHeldForConsent() &&
        options?.allowDuringSetup !== false &&
        (tab === "usage" || Boolean(options?.allowDuringSetup)))
    // Held during setup (DITTO-2778): answer before leaving anything, or the
    // setup chat's unsent opening message is gone and Home shows its
    // dashboard instead of the chat.
    if (settingsHeld() && !bypassHold) {
      // Omit the tab on generic `openSettings()` (Cmd+,) so a remembered
      // `usage` last-tab never bypasses the onboarding hold.
      if (tab !== undefined) requestSettings(tab)
      else requestSettings()
      return
    }
    leaveCardSurface()
    if (options) requestSettings(tab ?? getLastSettingsTab(), options)
    else requestSettings(tab ?? getLastSettingsTab())
  }

  const openArchive = (): void => {
    leaveCardSurface()
    requestArchive()
  }

  const openTodoBoard = (): void => {
    leaveCardSurface()
    requestTodoBoard()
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
        // A Ditto Code task, Ditto Router, or personal PR thread belongs to
        // Code: leaving it for Chats opens Main Ditto rather than staying on
        // the Code thread.
        if (
          activeThreadId() &&
          activeThreadId() !== activeCodeThreadId() &&
          activeThreadId() !== activeCodeRouterThreadId() &&
          activeThreadId() !== activePersonalPRThreadId()
        ) {
          requestMainAgent()
        } else openMainAgent()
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
    }
  }

  const applyView = (view: ParsedView): void => {
    switch (view.surface) {
      case "new-chat":
        // Home does not create a draft. Chat actions select a pending agent.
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
          ...(view.filesFolder ? { folder: view.filesFolder } : {}),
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
      case "archived":
        openArchive()
        break
      case "todos":
        // Its Space, issue and pull request stay in the URL.
        leaveCardSurface()
        requestTodos()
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
  // A command someone (or something acting for them) issued. URL syncing
  // (applyView) mirrors the address bar instead, including on first load, so
  // it stays on plain `guarded` and never announces.
  const navigation = <Args extends unknown[]>(
    action: (...args: Args) => void
  ) => guarded(navigationCommand(action))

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
    openPrimary: navigation(openPrimary),
    openNewChat: navigation(openNewChat),
    openMainChat: navigation(openMainChat),
    mainDraftWritesMain,
    mainDraftMainThread,
    openChatDirectory: navigation(openChatDirectory),
    openMainAgent: navigation(openMainAgent),
    // Initial cold-launch hydration from ViewUrlSync mirrors default boot state
    // rather than an explicit user navigation command, so it must not announce
    // and dismiss the mobile Agents home screen (DITTO-3169).
    openMainLaunch: guarded(() => withoutAnnouncing(openMainLaunch)),
    openThread: navigation(openThread),
    openFiles: navigation(openFiles),
    openStudio: navigation(openStudio),
    openFriends: navigation(openFriends),
    openFriendSearch: navigation(openFriendSearch),
    closeFriendSearch,
    openFriend: navigation(openFriend),
    clearFriendSelection: navigation(clearFriendSelection),
    openTemporaryChats: navigation(openTemporaryChats),
    openSettings: navigation(openSettings),
    returnFromSettings: navigation(returnFromSettings),
    openArchive: navigation(openArchive),
    openTodoBoard: navigation(openTodoBoard),
    openMemories: navigation(openMemories),
    openAgentTasks: navigation(openAgentTasks),
    openCode: navigation(openCode),
    openBrowser,
    applyView: guarded(
      (view: ParsedView, options?: { announce?: boolean }): void => {
        const apply = () => withoutAnnouncing(() => applyView(view))
        if (options?.announce) navigationCommand(apply)()
        else apply()
      }
    ),
  }
}
