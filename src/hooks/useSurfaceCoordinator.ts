import { type Accessor, createSignal } from "solid-js"
import { FLAG_GEN_UI } from "@/api/features"
import { isActiveSearchCardSession } from "@/api/sessions"
import {
  requestV2SearchCard,
  selectV2Card,
  showV2Cards,
  showV2Chat,
  v2CardSurfaceView,
  v2SelectedCardID,
} from "@/components/v2/v2CardSurfaceState"
import {
  mainSurface,
  type MainSurface,
  memoriesTab,
  type MemoriesTab,
  requestAgentTasks,
  requestFiles,
  type RequestFilesOptions,
  requestFriends,
  requestMainAgent,
  requestMemories,
  requestNewChat,
  requestSearch,
  requestSettings,
  setMainSurface,
  setMemoriesTab,
  setSettingsSurfaceTab,
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useFeatures } from "@/hooks/useFeatures"
import { useThreads } from "@/hooks/useThreads"
import type { ParsedView } from "@/lib/viewRoutes"

export type PrimarySurfaceDestination = "chats" | "friends" | "files" | "search"
export type V2FriendsView = "contacts" | "explore"
export type V2SearchFilter =
  | "all"
  | "chats"
  | "people"
  | "files"
  | "memories"
  | "settings"

type OpenSearchOptions = {
  filter?: V2SearchFilter
  focus?: boolean
}

const [friendsView, setFriendsView] = createSignal<V2FriendsView>("contacts")
const [friendsSearchQuery, setFriendsSearchQuery] = createSignal("")
const [selectedFriendshipId, setSelectedFriendshipId] = createSignal<
  number | null
>(null)
const [searchQuery, setSearchQuery] = createSignal("")
const [searchFilter, setSearchFilter] = createSignal<V2SearchFilter>("all")
const [searchFocusRequest, setSearchFocusRequest] = createSignal(0)

export interface SurfaceCoordinator {
  surface: Accessor<MainSurface>
  activeThreadId: Accessor<string | null>
  settingsTab: Accessor<SettingsSurfaceTab>
  memoriesTab: Accessor<MemoriesTab>
  friendsView: Accessor<V2FriendsView>
  friendsSearchQuery: Accessor<string>
  selectedFriendshipId: Accessor<number | null>
  searchQuery: Accessor<string>
  searchFilter: Accessor<V2SearchFilter>
  searchFocusRequest: Accessor<number>
  setSearchQuery: (value: string) => void
  setSearchFilter: (filter: V2SearchFilter) => void
  setFriendsSearchQuery: (value: string) => void
  openPrimary: (destination: PrimarySurfaceDestination) => void
  openNewChat: () => void
  openMainAgent: () => void
  openThread: (threadId: string) => void
  openFiles: (options?: RequestFilesOptions) => void
  openFriends: (view?: V2FriendsView) => void
  openFriend: (friendshipId: number) => void
  clearFriendSelection: () => void
  openSearch: (options?: OpenSearchOptions) => void
  openSettings: (tab?: SettingsSurfaceTab) => void
  openMemories: (tab?: MemoriesTab) => void
  openAgentTasks: () => void
  applyView: (view: ParsedView) => void
}

/**
 * Owns the ordering and cross-state invariants for changing the app's primary
 * surface. The URL adapter, V2 shell, thread directory, and search surface all
 * use this same command interface instead of coordinating module signals and
 * ThreadContext independently.
 */
export function useSurfaceCoordinator(): SurfaceCoordinator {
  const { activeThreadId, sessions, setActiveThreadId } = useThreads()
  const featuresQuery = useFeatures()
  const searchCardsAvailable = (): boolean => {
    if (featuresQuery.isLoading || featuresQuery.isPending) return true
    return featuresQuery.data?.features?.[FLAG_GEN_UI] === true
  }

  const leaveCardSurface = (): void => {
    if (v2CardSurfaceView() !== "cards") return
    const target = showV2Chat()
    if (target && target.threadId !== activeThreadId()) {
      setActiveThreadId(target.threadId)
    }
    if (target) setMainSurface(target.surface)
  }

  const openNewChat = (): void => {
    showV2Chat()
    setActiveThreadId(null)
    requestNewChat()
  }

  const openMainAgent = (): void => {
    showV2Chat()
    setActiveThreadId(null)
    requestMainAgent()
  }

  const openThread = (threadId: string): void => {
    const session = sessions().find((candidate) => candidate.id === threadId)
    const isOptimisticSelectedCard =
      v2CardSurfaceView() === "cards" && v2SelectedCardID() === threadId
    if (
      isOptimisticSelectedCard ||
      (session && isActiveSearchCardSession(session))
    ) {
      const surface = mainSurface()
      showV2Cards({
        threadId: activeThreadId(),
        surface: surface === "search" ? "new-chat" : surface,
      })
      selectV2Card(threadId)
    } else {
      showV2Chat()
    }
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

  const openSearch = (options: OpenSearchOptions = {}): void => {
    if (searchCardsAvailable()) {
      const surface = mainSurface()
      requestV2SearchCard(
        v2CardSurfaceView() === "cards"
          ? undefined
          : {
              threadId: activeThreadId(),
              surface: surface === "search" ? "new-chat" : surface,
            }
      )
      requestMainAgent()
      return
    }

    leaveCardSurface()
    if (options.filter) setSearchFilter(options.filter)
    if (options.focus) {
      setSearchFocusRequest((current) => current + 1)
    }
    requestSearch()
  }

  const openSettings = (tab?: SettingsSurfaceTab): void => {
    leaveCardSurface()
    if (tab) setSettingsSurfaceTab(tab)
    requestSettings()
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

  const openPrimary = (destination: PrimarySurfaceDestination): void => {
    if (destination !== "search") leaveCardSurface()
    switch (destination) {
      case "chats":
        if (activeThreadId()) requestMainAgent()
        else openNewChat()
        break
      case "friends":
        openFriends()
        break
      case "files":
        openFiles({ workspaceId: null })
        break
      case "search":
        openSearch()
        break
    }
  }

  const applyView = (view: ParsedView): void => {
    switch (view.surface) {
      case "new-chat":
        openNewChat()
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
      case "search":
        openSearch()
        break
      case "settings":
        openSettings(view.settingsTab ?? undefined)
        break
      case "memories":
        openMemories(view.memoriesTab ?? undefined)
        break
      case "agent-tasks":
        openAgentTasks()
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
    searchQuery,
    searchFilter,
    searchFocusRequest,
    setSearchQuery,
    setSearchFilter,
    setFriendsSearchQuery,
    openPrimary,
    openNewChat,
    openMainAgent,
    openThread,
    openFiles,
    openFriends,
    openFriend,
    clearFriendSelection,
    openSearch,
    openSettings,
    openMemories,
    openAgentTasks,
    applyView,
  }
}
