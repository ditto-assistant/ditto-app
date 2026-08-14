import { type Accessor, createSignal } from "solid-js"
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
  setMemoriesTab,
  setSettingsSurfaceTab,
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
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
  const { activeThreadId, setActiveThreadId } = useThreads()

  const openNewChat = (): void => {
    setActiveThreadId(null)
    requestNewChat()
  }

  const openMainAgent = (): void => {
    setActiveThreadId(null)
    requestMainAgent()
  }

  const openThread = (threadId: string): void => {
    setActiveThreadId(threadId)
    requestMainAgent()
  }

  const openFiles = (options: RequestFilesOptions = {}): void => {
    requestFiles(options)
  }

  const openFriends = (view?: V2FriendsView): void => {
    if (view) setFriendsView(view)
    if (view) setSelectedFriendshipId(null)
    requestFriends()
  }

  const openFriend = (friendshipId: number): void => {
    setSelectedFriendshipId(friendshipId)
    requestFriends()
  }

  const clearFriendSelection = (): void => {
    setSelectedFriendshipId(null)
  }

  const openSearch = (options: OpenSearchOptions = {}): void => {
    if (options.filter) setSearchFilter(options.filter)
    if (options.focus) {
      setSearchFocusRequest((current) => current + 1)
    }
    requestSearch()
  }

  const openSettings = (tab?: SettingsSurfaceTab): void => {
    if (tab) setSettingsSurfaceTab(tab)
    requestSettings()
  }

  const openMemories = (tab?: MemoriesTab): void => {
    if (tab) setMemoriesTab(tab)
    requestMemories()
  }

  const openAgentTasks = (): void => {
    requestAgentTasks()
  }

  const openPrimary = (destination: PrimarySurfaceDestination): void => {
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
