import { FLAG_AGENT_PANEL_WORKFLOWS, FLAG_FOLD_THREADS } from "@/api/features"
import { useFeature, useFeaturesAnswer } from "@/hooks/useFeatures"
import { queryData } from "@/lib/queryData"
import { localServiceName, localServices } from "@/desktop/local-chat-state"
import { LocalChatRows } from "@/desktop/lazy-local-chats"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Loading,
  Match,
  onCleanup,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { useInfiniteQuery } from "@tanstack/solid-query"
import { Key } from "@solid-primitives/keyed"
import { createStore, reconcile } from "solid-js"
import { Button } from "@/components/ui/button"
import { toast } from "@/lib/toast"
import {
  Archive,
  CalendarClock,
  FileText,
  Image as ImageIcon,
  MessageCircle,
  Search,
  SlidersHorizontal,
  UserRound,
  X,
} from "lucide-solid"
import { distinctBotLabel } from "./activeBot"
import AgentMemoryRow from "@/components/memories/agentMemory/AgentMemoryRow"
import { AgentPanelWorkflows } from "@/components/workflows/AgentPanelWorkflows"
import { useShellNavigation } from "./ShellNavigationContext"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
  type ConnectorAttachment,
  type ConnectorMessage,
  fetchConnectorAttachment,
  listConnectorMessages,
} from "@/api/connectors"
import { TelegramAvatar } from "./TelegramAvatar"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { type Connection, ConnectionListSchema } from "@/api/connectors"
import { dedupeAgents } from "@/api/chatSidebar"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { isMCPSession, type Session, SessionSchema } from "@/api/sessions"
import { AppMark, BrandIcon } from "@/components/shell/Brand"
import AgentAvatar from "@/components/shell/AgentAvatar"
import type { ChatAgent } from "@/api/chatAgents"
import { useAgentArtifactsInfinite } from "@/hooks/useAgentArtifacts"
import { useMediaViewer } from "@/hooks/useImageViewer"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { ThreadTitle } from "./ThreadTitle"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useThinkingLabel } from "@/hooks/useThinkingAgentName"
import { useTelegramLabels } from "@/hooks/useTelegramLabels"
import { telegramContact } from "@/lib/telegramContact"
import { useAuth } from "@/hooks/useAuth"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads, useThreadSearch } from "@/hooks/useThreads"
import { useAppScopedThreads } from "@/hooks/useAppScopedThreads"
import { useChatAgentDirectory } from "@/hooks/useChatAgentDirectory"
import NewAgentSheet from "@/components/shell/NewAgentSheet"
import CreateControl from "@/components/shell/CreateSheet"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import ChatFilterMenu from "@/components/shell/ChatFilterMenu"
import ThreadRowMenu from "@/components/shell/ThreadRowMenu"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import { useChatsSidebarPrefs } from "@/hooks/useChatsSidebarPrefs"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import {
  isMainThread,
  sessionAgentId,
  synthesizeAgentMainThread,
} from "@/components/threads/agentFolders"
import {
  buildChatContacts,
  type ChatContact,
  type ChatContactConversation,
  type ChatContactSection,
} from "@/components/shell/chatContacts"
import {
  type ChatsSort,
  compareChats,
} from "@/components/shell/chatsSidebarPrefs"
import {
  loadConnectorFolderPrefs,
  persistConnectorFolderPrefs,
} from "@/lib/connectorFolders"
import { isGeneratedImageArtifact, isImageArtifact } from "@/lib/artifactTypes"
import { formatChatTimestamp } from "@/lib/time"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { isConnectedChatSession } from "@/hooks/useChatMemorySaving"
import {
  isCanonicalSpaceMainSession,
  isMainAgentID,
} from "@/lib/mainAgentIdentity"
import { msg, T, useT } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import {
  type MobileChatNavigationRequest,
  mobileChatNavigationScope,
  mobileChatOwner,
} from "./mobileChatNavigation"
import { buildSidebarHierarchy } from "./sidebarHierarchy"
import { withoutDittoCode } from "./dittoCodeFilter"
import "./ChatContactsSidebar.css"

import {
  readContactNavigation,
  saveContactNavigation,
} from "./contactNavigation"
import type { JSX } from "@solidjs/web"
import { useShellChrome } from "@/components/onboarding/conversationalOnboardingState"

type ContactTab = "chats" | "files" | "images" | "workflows"

const CONTACT_TABS: ReadonlyArray<{
  id: ContactTab
  label: string
  icon: (props: { size?: number }) => JSX.Element
}> = [
  { id: "chats", label: "Chats", icon: MessageCircle },
  { id: "files", label: "Files", icon: FileText },
  { id: "images", label: "Images", icon: ImageIcon },
  { id: "workflows", label: "Workflows", icon: CalendarClock },
]

const isWorkflowAgentContact = (contact: ChatContact | undefined): boolean =>
  Boolean(
    contact &&
    (contact.kind === "ditto" || contact.kind === "agent") &&
    (contact.agentId || contact.resourceAgentId)
  )

const workflowAgentIdForContact = (contact: ChatContact): string =>
  (contact.agentId || contact.resourceAgentId || "").trim()

/** Only meaningful context belongs under a chat title; dates stay out of navigation. */
const conversationSubtitle = (conversation: ChatContactConversation): string =>
  conversation.detail && conversation.detail !== conversation.title
    ? conversation.detail
    : ""

/** Which Settings tab owns a contact's configuration. */
const settingsTabForContact = (
  contact: ChatContact
): "apps" | "agents" | "general" => {
  switch (contact.kind) {
    case "app":
      return "apps"
    case "router":
    case "connection":
    case "agent":
    case "agents":
      return "agents"
    default:
      return "general"
  }
}

const isBookmarkArtifact = (artifact: AgentArtifact): boolean =>
  artifact.artifactType === "bookmark"

export default function ChatContactsSidebar(props: {
  onNavigate?: () => void
  navigationRequest?: MobileChatNavigationRequest
  detailContactId?: string
  detailsPresentation?: "nested" | "surface"
  onOpenDetails?: (contactId: string) => void
  embeddedDetails?: boolean
  /** Opens an agent's memory in the panel these details are embedded in. */
  onOpenAgentMemory?: (agent: ChatAgent, displayName: () => string) => void
  contextContent?: JSX.Element
  contextFooter?: JSX.Element
  onCloseDetails?: () => void
}) {
  const t = useT()
  // One chat per agent under `fold_threads` (DITTO-2110): no "New chat".
  const threadsFolded = useFeature(FLAG_FOLD_THREADS)
  const agentPanelWorkflowsEnabled = useFeature(FLAG_AGENT_PANEL_WORKFLOWS)
  const featuresAnswer = useFeaturesAnswer()
  // Configure opens the agent's settings, which wait for setup to finish
  // (DITTO-2778), like every other way into Settings.
  const chrome = useShellChrome()
  const shellNavigation = useShellNavigation()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  // Desktop and drawer controls must label their own instance.
  const instanceId = createUniqueId()
  const searchInputId = `${instanceId}-agent-search`
  const {
    activeThreadId,
    fetchNextPage,
    fetchNextPinnedPage,
    hasNextPage,
    hasPinnedNextPage,
    isError,
    isFetchingNextPage,
    isFetchingPinnedNextPage,
    isPending,
    isThreadUnread,
    registerThreadMetadata,
    setEditingSession,
    sidebarAgents,
    sidebarCounts,
    sessions,
    threadActivityAt,
  } = useThreads()
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const modal = useModal()
  const { isThreadStreaming } = useThreadStreaming()
  // A contact's "Start a new chat" row has no session of its own: it IS Main
  // Ditto, whose stream key is "main".
  const isConversationStreaming = (conversation: {
    id: string | null
  }): boolean => isThreadStreaming(conversation.id ?? "main")
  const isContactStreaming = (contact: ChatContact): boolean =>
    contact.conversations.some(isConversationStreaming)
  // The chat whose reply is in flight names who is thinking on the row.
  const streamingConversationID = (contact: ChatContact): string =>
    contact.conversations.find(isConversationStreaming)?.id ?? "main"
  const thinkingLabel = useThinkingLabel()
  const surfaces = useSurfaceCoordinator()
  const connectionsQuery = useDittoQuery({
    queryKey: "chat-sidebar-connections",
    url: (userId) => `/api/v5/users/${encodeURIComponent(userId)}/connections`,
    schema: ConnectionListSchema,
    staleTime: 60 * 1000,
  })
  const connections = createMemo(() => {
    return queryData(connectionsQuery)?.connections ?? []
  })
  const prefs = useChatsSidebarPrefs()
  const groupedByDitto = () => prefs.organize() === "by-agent"
  const groupedByApp = () => prefs.organize() === "by-app"
  const grouped = () => prefs.organize() !== "one-list"
  const [searchQuery, setSearchQuery] = createSignal("")
  const normalizedSearchQuery = createMemo(() => searchQuery().trim())
  const isSearching = createMemo(() => normalizedSearchQuery().length > 0)
  const searchLabel = () =>
    groupedByDitto()
      ? t(msg("Search Dittos"))
      : groupedByApp()
        ? t(msg("Search app chats"))
        : t(msg("Search chats"))
  const directory = useChatAgentDirectory(grouped, () =>
    groupedByDitto() ? normalizedSearchQuery() : ""
  )
  const [newAgentOpen, setNewAgentOpen] = createSignal(false)
  let newAgentTrigger: HTMLButtonElement | undefined
  const closeNewAgent = (): void => {
    setNewAgentOpen(false)
    // A cold nested sheet can briefly suspend its directory owner. Retain the
    // actual trigger rather than relying on the focus captured during mount.
    restoreFocusAfterModalClose(newAgentTrigger)
  }
  const serverThreadSearch = useThreadSearch(() =>
    groupedByDitto() ? "" : normalizedSearchQuery()
  )
  const loadedChatRows = createMemo(() =>
    isSearching()
      ? groupedByDitto()
        ? []
        : serverThreadSearch.sessions()
      : sessions()
  )
  const displaySessions = createMemo(() => {
    const loadedRows = loadedChatRows()
    // MCP data sessions remain available inside their owning Ditto's detail
    // screen, but do not masquerade as ordinary chats in flat Recents/search.
    // Ditto Code tasks live in Code, so Chats search never returns them.
    const filtered = withoutDittoCode(loadedRows, sidebarAgents(), sessions())
    const chats = filtered.sessions
    const rows = grouped()
      ? chats
      : chats.filter((session) => !isMCPSession(session))
    if (grouped() || isSearching()) return rows
    const ids = new Set(rows.map((row) => row.id))
    // Only chat agents fold into Main Ditto here, matching By agent. Connector
    // and inference agents arrive for loaded rows too; a stand-in thread for
    // one whose own row is not loaded would be a phantom external contact.
    return [
      ...rows,
      ...filtered.agents
        .filter(
          (agent) =>
            (agent.kind === "chat" || agent.kind === "main") &&
            agent.status !== "archived" &&
            agent.status !== "deleted"
        )
        .map(synthesizeAgentMainThread)
        .filter((row) => !ids.has(row.id)),
    ]
  })
  const displayAgents = createMemo(
    () =>
      withoutDittoCode(
        loadedChatRows(),
        isSearching()
          ? groupedByDitto()
            ? directory.agents()
            : dedupeAgents([
                ...directory.agents(),
                ...serverThreadSearch.agents(),
              ])
          : dedupeAgents([...directory.agents(), ...sidebarAgents()]),
        sessions()
      ).agents
  )
  const agentsById = createMemo(
    () => new Map(displayAgents().map((agent) => [agent.id, agent]))
  )
  /** The agent a Ditto agent contact IS, so its mark is that agent's avatar. */
  const agentFor = (contact: ChatContact): ChatAgent | undefined =>
    contact.kind === "agent"
      ? agentsById().get(contact.agentId || contact.resourceAgentId || "")
      : undefined
  const modelContacts = createMemo(() => {
    const original = buildChatContacts(
      displaySessions(),
      connections(),
      threadActivityAt,
      displayAgents(),
      activeKgID()
    )
    const hierarchy = buildSidebarHierarchy(
      displaySessions(),
      connections(),
      threadActivityAt,
      displayAgents(),
      activeKgID(),
      sidebarCounts()?.providers
    )
    for (const provider of localServices) {
      if (!original.some((contact) => contact.provider === provider))
        original.push({
          id: "app:" + provider,
          kind: "app",
          provider,
          logoKey: provider,
          name: localServiceName(provider),
          subtitle: "",
          conversations: [],
          threads: [],
          threadCount: 1,
          status: "active",
          updatedAt: "",
        })
    }
    const projections = [
      hierarchy.main,
      ...hierarchy.agentGroups,
      ...hierarchy.connectionGroups,
    ]
    return [
      ...original.map((contact) => {
        const projected = projections.find((row) => row.id === contact.id)
        return projected
          ? {
              ...contact,
              connections: projected.connections,
              resourceAgentId: projected.resourceAgentId,
              linkedAgentIds: projected.linkedAgentIds,
              mainThreadId: projected.mainThreadId,
            }
          : contact
      }),
      ...hierarchy.connectionGroups.filter(
        (contact) =>
          !original.some((row) => row.id === contact.id) &&
          (!isSearching() ||
            contact.name
              .toLowerCase()
              .includes(normalizedSearchQuery().toLowerCase()))
      ),
    ]
  })
  const sessionById = createMemo(
    () => new Map(displaySessions().map((session) => [session.id, session]))
  )
  const agentMainSessionById = createMemo(
    () =>
      new Map(
        displayAgents().map((agent) => {
          const session = synthesizeAgentMainThread(agent)
          return [session.id, session]
        })
      )
  )
  const isRowUnread = (id: string | null): boolean => {
    if (!id) return false
    const session = sessionById().get(id)
    return session ? isThreadUnread(session) : false
  }
  const isContactUnread = (contact: ChatContact): boolean =>
    contact.conversations.some((conversation) => isRowUnread(conversation.id))
  /**
   * Main Ditto stays first among agents under priority/last-updated: it is the identity
   * anchor, not a chat that competes on recency. Manual order is the one mode
   * that may move it, because the user put it there on purpose.
   */
  const anchoredOrder = (sort: ChatsSort): ChatContact[] => {
    const all = modelContacts()
    if (all.length === 0) return []
    const compare = compareChats(sort, {
      isUnread: (id) => {
        const contact = all.find((candidate) => candidate.id === id)
        return contact ? isContactUnread(contact) : isRowUnread(id)
      },
      manualOrder: prefs.manualOrder("root"),
    })
    if (sort === "manual") return [...all].sort(compare)
    const [main, ...rest] = all
    return [main, ...rest.sort(compare)]
  }
  // Derived contact objects are rebuilt on every lane refresh. Reconcile by
  // identity so a second directory observer (the mobile drawer) cannot replace
  // the first directory's rows, focus, or expanded child lists.
  const [contactRows, setContactRows] = createStore<ChatContact[]>([])
  createEffect(
    () =>
      anchoredOrder(prefs.sort())
        .filter(
          (contact) =>
            (!groupedByApp() || contact.kind === "app") &&
            (!isSearching() ||
              contact.kind !== "ditto" ||
              contact.conversations.some((chat) => chat.id !== null))
        )
        .sort((a, b) => Number(b.kind === "app") - Number(a.kind === "app")),
    (rows) => {
      setContactRows(reconcile(rows, "id"))
    }
  )
  const contacts = () => contactRows
  const directorySections = () =>
    groupedByApp()
      ? (["messaging"] as const)
      : (["messaging", "agents"] as const)
  const contactsInSection = (section: "agents" | "messaging") =>
    contacts().filter(
      (contact) => (contact.kind === "app") === (section === "messaging")
    )
  const agentThreadCounts = createMemo(
    () => new Map(displayAgents().map((agent) => [agent.id, agent.threadCount]))
  )
  /** Connector identity adds context; repeating activity dates does not. */
  const subtitleFor = (contact: ChatContact): string =>
    contact.connectorLabel && contact.connectorLabel !== contact.name
      ? contact.connectorLabel
      : ""

  /**
   * The size a group's default expansion is judged on. The rail pages recent
   * rows, so an agent's loaded threads can be a fraction of what it owns; the
   * authoritative `threadCount` (which includes its main thread) decides
   * instead. Main Ditto folds agent-less rows too, so it keeps the loaded size.
   */
  const groupSize = (contact: ChatContact, loaded: number): number => {
    if (localServices.some((provider) => provider === contact.provider))
      loaded = Math.max(loaded, 1)
    if (contact.kind !== "agent" || !contact.agentId) return loaded
    const total = agentThreadCounts().get(contact.agentId) ?? 0
    return Math.max(loaded, total)
  }
  const threadsFor = (contact: ChatContact): ChatContactConversation[] => {
    const threads = contact.threads ?? []
    if (!grouped() || threads.length === 0) return []
    return [...threads].sort(
      compareChats(prefs.sort(), {
        isUnread: isRowUnread,
        manualOrder: prefs.manualOrder(contact.folderKey ?? contact.id),
      })
    )
  }
  const [folderPrefs, setFolderPrefs] = createSignal(loadConnectorFolderPrefs())
  const isContactActive = (contact: ChatContact): boolean => {
    const pending = pendingAgentThread()
    return pending
      ? (contact.agentId ?? contact.resourceAgentId) === pending.agentId ||
          (contact.kind === "ditto" && pending.agentId === "main")
      : contact.conversations.some((chat) => chat.id === activeThreadId())
  }
  // Keep deliberate folder choices shared with V1. Otherwise follow the
  // composer target: a pending draft has an agent but no active thread yet.
  const isGroupOpen = (contact: ChatContact, _size: number): boolean =>
    folderPrefs()[contact.folderKey ?? contact.id] ?? isContactActive(contact)
  const toggleGroup = (contact: ChatContact, size: number): void => {
    const key = contact.folderKey ?? contact.id
    const next = { ...folderPrefs(), [key]: !isGroupOpen(contact, size) }
    setFolderPrefs(next)
    persistConnectorFolderPrefs(next)
  }
  // Manual order starts as whatever is on screen. Seeding it from the settled
  // recency order is what makes "Manual order" feel like a freeze rather than
  // a reshuffle.
  createEffect(
    () => prefs.sort(),
    (sort) => {
      if (sort !== "manual") return
      // untrack: the seed writes the same stored order anchoredOrder reads, so a
      // tracked read would re-enter this effect for no reason.
      untrack(() =>
        prefs.seedManualOrder(
          "root",
          anchoredOrder("updated").map((contact) => contact.id)
        )
      )
    }
  )
  const [reorderStatus, setReorderStatus] = createSignal("")
  const [dragId, setDragId] = createSignal<string | null>(null)
  const [dropIndex, setDropIndex] = createSignal<number | null>(null)
  /**
   * Pointer Events, not HTML5 drag-and-drop: `draggable` does not work in the
   * iOS WebView, and this same rail is the mobile Chats drawer. Mouse arms on a
   * 5px move; touch needs a long press first so a drag cannot steal the
   * directory's scroll gesture.
   */
  const MOUSE_DRAG_THRESHOLD_PX = 5
  const TOUCH_ARM_MS = 350
  const TOUCH_ARM_SLOP_PX = 8

  const rowIdAt = (clientX: number, clientY: number): string | null => {
    const element = document
      .elementFromPoint(clientX, clientY)
      ?.closest<HTMLElement>("[data-chat-row-id]")
    return element?.dataset.chatRowId ?? null
  }

  const beginDrag = (contact: ChatContact, event: PointerEvent): void => {
    if (prefs.sort() !== "manual") return
    const startX = event.clientX
    const startY = event.clientY
    let armed = false
    let armTimer: ReturnType<typeof setTimeout> | undefined
    const target = event.currentTarget as HTMLElement
    try {
      target.setPointerCapture(event.pointerId)
    } catch {
      /* capture is best-effort; the window listeners below still work */
    }

    const arm = (): void => {
      armed = true
      setDragId(contact.id)
      setDropIndex(contacts().findIndex((row) => row.id === contact.id))
    }
    if (event.pointerType !== "mouse") armTimer = setTimeout(arm, TOUCH_ARM_MS)

    let frame = 0
    const onMove = (move: PointerEvent): void => {
      const dx = Math.abs(move.clientX - startX)
      const dy = Math.abs(move.clientY - startY)
      if (!armed) {
        if (move.pointerType === "mouse") {
          if (Math.max(dx, dy) < MOUSE_DRAG_THRESHOLD_PX) return
          arm()
        } else {
          // Moved before the long press landed: that was a scroll, not a drag.
          if (Math.max(dx, dy) > TOUCH_ARM_SLOP_PX && armTimer) {
            clearTimeout(armTimer)
            armTimer = undefined
          }
          return
        }
      }
      move.preventDefault()
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const overId = rowIdAt(move.clientX, move.clientY)
        if (!overId) return
        const index = contacts().findIndex((row) => row.id === overId)
        if (
          index !== -1 &&
          (contacts()[index].kind === "app") === (contact.kind === "app")
        )
          setDropIndex(index)
      })
    }

    const finish = (): void => {
      if (armTimer) clearTimeout(armTimer)
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", finish)
      window.removeEventListener("pointercancel", finish)
      const id = dragId()
      const to = dropIndex()
      setDragId(null)
      setDropIndex(null)
      if (!armed || !id || to === null) return
      const ids = contacts().map((row) => row.id)
      if (ids[to] === id) return
      prefs.moveInManualOrder("root", ids, id, to)
      setReorderStatus(`${contact.name}, position ${to + 1} of ${ids.length}`)
    }

    window.addEventListener("pointermove", onMove, { passive: false })
    window.addEventListener("pointerup", finish)
    window.addEventListener("pointercancel", finish)
  }
  /**
   * Keyboard reordering for manual mode. Drag alone would be a WCAG 2.5.7
   * failure, and Alt+Arrow is cheaper and more reliable than making a pointer
   * drag accessible.
   */
  const nudgeContact = (contact: ChatContact, delta: number): void => {
    const ids = contacts().map((candidate) => candidate.id)
    const from = ids.indexOf(contact.id)
    const to = from + delta
    if (from === -1 || to < 0 || to >= ids.length) return
    if ((contacts()[to].kind === "app") !== (contact.kind === "app")) return
    prefs.moveInManualOrder("root", ids, contact.id, to)
    setReorderStatus(`${contact.name}, position ${to + 1} of ${ids.length}`)
  }
  const [selectedContactId, setSelectedContactId] = createSignal<string | null>(
    null
  )
  const scope = () => mobileChatNavigationScope(user()?.uid, activeKgID())
  const [selectedContactScope, setSelectedContactScope] = createSignal(scope())
  const [selectedTab, setSelectedTab] = createSignal<ContactTab>("chats")
  // Keep the resource location through drawer/surface unmounts and refresh.
  // A single scoped record cannot resurrect another account or memory's view.
  let restoredNavigation = false
  createEffect(scope, (current) => {
    if (!user()?.uid || activeKgID() === undefined) {
      if (restoredNavigation) {
        saveContactNavigation(current, null, "chats")
        setSelectedContactId(null)
        setSelectedTab("chats")
      }
      return
    }
    if (props.embeddedDetails) return
    const saved = !restoredNavigation ? readContactNavigation(current) : null
    restoredNavigation = true
    setSelectedContactScope(current)
    setSelectedContactId(saved?.contactId ?? null)
    setSelectedTab(saved?.tab ?? "chats")
  })
  createEffect(
    () => ({
      embedded: props.embeddedDetails,
      uid: user()?.uid,
      kg: activeKgID(),
      selectedScope: selectedContactScope(),
      scope: scope(),
      id: selectedContactId(),
      tab: selectedTab(),
    }),
    (state) => {
      if (
        state.embedded ||
        !state.uid ||
        state.kg === undefined ||
        state.selectedScope !== state.scope
      )
        return
      saveContactNavigation(state.scope, state.id, state.tab)
    }
  )
  const linkedContacts = (contact: ChatContact) =>
    contacts().filter(
      (candidate) =>
        (candidate.kind === "ditto" || candidate.kind === "agent") &&
        contact.linkedAgentIds?.includes(candidate.agentId ?? "")
    )
  // The directory is filtered and paginated. A row disappearing from those
  // results does not revoke the identity already opened in the detail panel.
  // Keep it through debounce/refetch gaps, refreshing whenever the row returns;
  // explicit Back and account/Space changes clear selectedContactId instead.
  const selectedContact = createMemo<ChatContact | undefined>((previous) => {
    if (selectedContactScope() !== scope() || !selectedContactId())
      return undefined
    return (
      contacts().find((contact) => contact.id === selectedContactId()) ??
      (previous?.id === selectedContactId() ? previous : undefined)
    )
  })
  createEffect(
    () => ({
      id: props.detailContactId,
      embedded: props.embeddedDetails,
      scope: scope(),
    }),
    ({ id, embedded, scope }) => {
      if (!id && !embedded) return
      setSelectedContactScope(scope)
      setSelectedContactId(id ?? null)
    }
  )
  let initializedNavigationRequest: MobileChatNavigationRequest | undefined
  let handledNavigationRequest: MobileChatNavigationRequest | undefined
  // Skip only the first run (Solid 1's `defer`), not every run whose previous
  // scope was unresolved: the first resolution must clear the search too.
  let scopeInitialized = false
  createEffect(scope, () => {
    if (!scopeInitialized) {
      scopeInitialized = true
      return
    }
    setSearchQuery("")
    // A request from the previous account/Space must not revive on return.
    handledNavigationRequest = props.navigationRequest
  })
  createEffect(
    () => ({
      request: props.navigationRequest,
      scope: scope(),
      contacts: contacts().slice(),
      sessions: sessions(),
    }),
    ({ request, scope, contacts, sessions }) => {
      if (!request || handledNavigationRequest === request) return
      if (
        !request.userId ||
        request.kgID === undefined ||
        mobileChatNavigationScope(request.userId, request.kgID) !== scope
      ) {
        handledNavigationRequest = request
        return
      }
      if (initializedNavigationRequest !== request) {
        initializedNavigationRequest = request
        setSearchQuery("")
        setSelectedContactId(null)
        setSelectedTab("chats")
      }
      if (request.kind === "search") {
        handledNavigationRequest = request
        return
      }
      const owner = mobileChatOwner(request, contacts, sessions)
      if (!owner) return // Cold selected metadata can settle after drawer mount.
      setSelectedContactScope(scope)
      setSelectedContactId(owner.id)
      handledNavigationRequest = request
    }
  )
  const [openingSettings, setOpeningSettings] = createSignal(false)
  let settingsRequest: AbortController | undefined
  const cancelSettingsRequest = () => {
    settingsRequest?.abort()
    settingsRequest = undefined
    setOpeningSettings(false)
  }
  createEffect(
    () => [user()?.uid, activeKgID(), selectedContactId()],
    cancelSettingsRequest
  )
  onCleanup(cancelSettingsRequest)

  const openContactSettings = async (contact: ChatContact): Promise<void> => {
    // A service folder aggregates remote chats, not one configurable agent.
    if (contact.kind === "app") {
      surfaces.openSettings(settingsTabForContact(contact))
      props.onNavigate?.()
      return
    }
    if (openingSettings()) return
    const principal = user()
    const kgID = activeKgID()
    const contactId = contact.id
    const agentId = contact.agentId ?? contact.resourceAgentId
    const agent = displayAgents().find((row) => row.id === agentId)
    const agentName = agent?.name.trim()
    const mainThreadId = agent
      ? agent.mainThreadId || agent.id
      : agentId === "main"
        ? "main"
        : sessions().find(
            (row) => sessionAgentId(row) === agentId && isMainThread(row)
          )?.id
    if (!principal || kgID === undefined || !agentId || !mainThreadId) {
      toast.error(t(msg("Could not open Ditto settings. Please try again.")))
      return
    }

    const request = new AbortController()
    settingsRequest = request
    setOpeningSettings(true)
    const isCurrent = () =>
      settingsRequest === request &&
      !request.signal.aborted &&
      user()?.uid === principal.uid &&
      activeKgID() === kgID &&
      selectedContact()?.id === contactId
    try {
      // Directory rows omit configuration. Always hydrate the canonical main
      // thread before editing so thought-train/tool metadata is never erased
      // by a synthesized row or replaced by the currently selected child.
      const params = new URLSearchParams()
      if (kgID) params.set("kg", kgID)
      const result = await fetchDittoAPI(
        `/api/v3/users/${encodeURIComponent(principal.uid)}/sessions/${encodeURIComponent(mainThreadId)}${params.size ? `?${params}` : ""}`,
        SessionSchema,
        { signal: request.signal, user: principal }
      )
      if (!isCurrent()) return
      const session = result.ok
      const resolvedMainAlias =
        session &&
        mainThreadId === "main" &&
        agentId === "main" &&
        isCanonicalSpaceMainSession(session, kgID)
      if (
        result.err ||
        !session ||
        (session.id !== mainThreadId && !resolvedMainAlias) ||
        (kgID &&
          mainThreadId === `main:${kgID}` &&
          !isCanonicalSpaceMainSession(session, kgID)) ||
        !isMainThread(session) ||
        (session.agentId && session.agentId !== agentId && !resolvedMainAlias)
      ) {
        throw result.err ?? new Error("Agent main thread could not be loaded")
      }
      registerThreadMetadata(session)
      setEditingSession(agentName ? { ...session, title: agentName } : session)
      // "agent" gives the editor the agent wording (Edit agent, Agent name)
      // used by New agent and the sidebar's Edit agent.
      modal.createOpenHandler(ModalId.newThread, undefined, "agent")()
      props.onNavigate?.()
    } catch {
      if (isCurrent()) {
        toast.error(t(msg("Could not open Ditto settings. Please try again.")))
      }
    } finally {
      if (settingsRequest === request) {
        settingsRequest = undefined
        setOpeningSettings(false)
      }
    }
  }
  const rowRefs = new Map<string, HTMLButtonElement>()

  const openContact = (contact: ChatContact): void => {
    if (!isDesktop() && props.onOpenDetails) {
      props.onOpenDetails(contact.id)
      return
    }
    handledNavigationRequest = props.navigationRequest
    setSelectedContactScope(scope())
    setSelectedContactId(contact.id)
    setSelectedTab("chats")
  }

  const closeContact = (): void => {
    if (props.onCloseDetails) {
      props.onCloseDetails()
      return
    }
    handledNavigationRequest = props.navigationRequest
    const id = selectedContactId()
    setSelectedContactId(null)
    queueMicrotask(() => {
      if (id) rowRefs.get(id)?.focus()
    })
  }

  /**
   * Start a Ditto chat scoped to this app or Router.
   *
   * The scope is the connector/endpoint AGENT, not a client-side filter:
   * `usePendingAgentThread` aims the composer at that agent and the thread is
   * created under it, so what the new chat can reach is exactly what that
   * agent already owns — enforced where agent scope is enforced, not here.
   */
  const startScopedChat = (contact: ChatContact): void => {
    shellNavigation.setContactContext?.(null)
    const agentId = contact.resourceAgentId
    if (!agentId) return
    // One chat per agent under fold_threads (DITTO-2110): open the agent's
    // main chat when it is known. Otherwise send through the scoped draft,
    // which the backend answers with that agent's main thread. Not a listed
    // conversation: an app contact's are its external DMs.
    if (threadsFolded() && contact.mainThreadId) {
      openConversation(contact.mainThreadId, contact)
      return
    }
    surfaces.openNewChat({ agentId, agentName: contact.name })
    props.onNavigate?.()
  }

  const openConversation = (
    id: string | null,
    contact = selectedContact()
  ): void => {
    shellNavigation.setContactContext?.(
      contact
        ? {
            contactId: contact.id,
            threadId: id ?? contact.mainThreadId ?? "main",
          }
        : null
    )
    const virtualMain = contacts().find(
      (contact) => contact.virtualMain && contact.conversations[0]?.id === id
    )
    if (virtualMain) {
      // No Main row exists to open; its Main draft writes Main on first send.
      shellNavigation.setContactContext?.(null)
      surfaces.openMainAgent()
      props.onNavigate?.()
      return
    }
    if (id !== null) {
      const session = sessionById().get(id) ?? agentMainSessionById().get(id)
      if (session) registerThreadMetadata(session, displayAgents())
    }
    if (id === null) surfaces.openMainAgent()
    else surfaces.openThread(id)
    props.onNavigate?.()
  }

  const loadOlder = async (kind: "recent" | "pinned") => {
    if (kind === "recent") await fetchNextPage()
    else await fetchNextPinnedPage()
  }

  const openLatestConversation = (contact: ChatContact): void => {
    const active = contact.conversations.find(
      (conversation) => conversation.id === activeThreadId()
    )
    openConversation(
      active?.id ?? contact.conversations[0]?.id ?? null,
      contact
    )
  }

  const agentLabel = (agent: ChatAgent) => {
    const kgID = activeKgID()
    if (agent.kind !== "chat" || kgID === undefined) return
    return distinctBotLabel(agent.id, displayAgents(), kgID, t(msg("Ditto")))
  }
  const profileName = (contact: ChatContact) => {
    const agent = agentFor(contact)
    return (agent && agentLabel(agent)) ?? contact.name
  }
  const ContactProfile = (profileProps: { contact: ChatContact }) => (
    <>
      <section
        class="chat-contact-profile"
        aria-label={`${profileName(profileProps.contact)} details`}
      >
        <ContactMark
          contact={profileProps.contact}
          agent={agentFor(profileProps.contact)}
          large={!props.embeddedDetails}
          compact={props.embeddedDetails}
        />
        <div class="chat-contact-profile__identity">
          <h2>{profileName(profileProps.contact)}</h2>
          <Show
            when={props.embeddedDetails}
            fallback={
              <p>
                {profileProps.contact.connectorLabel ||
                  (profileProps.contact.kind === "app"
                    ? "Chat app"
                    : t(msg("Ditto")))}{" "}
                · {profileProps.contact.subtitle}
              </p>
            }
          >
            <Show when={compactContactSubtitle(profileProps.contact)}>
              {(subtitle) => <p>{subtitle()}</p>}
            </Show>
          </Show>
        </div>
        <Show
          when={
            (!props.embeddedDetails || profileProps.contact.kind !== "ditto") &&
            contactConnectionLabels(profileProps.contact).length > 0
          }
        >
          <div class="contact-connection-badges" aria-label="Connected through">
            <For each={contactConnectionLabels(profileProps.contact)}>
              {(label) => <span>{label}</span>}
            </For>
          </div>
        </Show>
        <div class="chat-contact-profile__actions">
          <Show when={!props.embeddedDetails}>
            <button
              type="button"
              onClick={() =>
                profileProps.contact.resourceAgentId
                  ? startScopedChat(profileProps.contact)
                  : openLatestConversation(profileProps.contact)
              }
            >
              <MessageCircle size={18} />
              <span>
                {profileProps.contact.resourceAgentId && !threadsFolded()
                  ? "New chat"
                  : "Open chat"}
              </span>
            </button>
          </Show>
          <Show when={chrome.shows("settings")}>
            <button
              type="button"
              disabled={openingSettings()}
              aria-busy={openingSettings() ? "true" : "false"}
              onClick={() => void openContactSettings(profileProps.contact)}
            >
              <SlidersHorizontal size={18} />
              <span>{openingSettings() ? "Opening…" : "Configure"}</span>
            </button>
          </Show>
        </div>
      </section>

      <Show
        when={
          !props.embeddedDetails &&
          linkedContacts(profileProps.contact).length > 0
        }
      >
        <section class="chat-contact-linked-agents" aria-label="Linked agents">
          <h3>Linked agents</h3>
          <For each={linkedContacts(profileProps.contact)}>
            {(agent) => (
              <button type="button" onClick={() => openContact(agent)}>
                <ContactMark contact={agent} agent={agentFor(agent)} />
                <span>{agent.name}</span>
                <BrandIcon name="forward" />
              </button>
            )}
          </For>
        </section>
      </Show>
    </>
  )
  const ContactResources = (resourceProps: {
    contact: ChatContact
    tab: ContactTab
  }) => (
    <Switch>
      <Match when={resourceProps.tab === "chats"}>
        {/* A chat app or a Router gets its OWN lane: the server
                      pages and searches that one scope, so a contact that was
                      never in a loaded sidebar page is still reachable here.
                      Every other kind lists what the directory already holds. */}
        <Show
          when={
            resourceProps.contact.kind === "app" ||
            resourceProps.contact.kind === "router" ||
            !!resourceProps.contact.agentId
          }
          fallback={
            <Show
              when={resourceProps.contact.sections}
              fallback={
                <ConversationList
                  conversations={resourceProps.contact.conversations}
                  activeThreadId={activeThreadId()}
                  isStreaming={isConversationStreaming}
                  onOpen={openConversation}
                />
              }
            >
              {(sections) => (
                <For each={sections()}>
                  {(section: ChatContactSection) => (
                    <section
                      class="chat-contact-section"
                      aria-label={section.label || undefined}
                    >
                      <Show when={section.label}>
                        <p class="chat-contact-panel__eyebrow">
                          {section.label}
                        </p>
                      </Show>
                      <ConversationList
                        conversations={section.conversations}
                        activeThreadId={activeThreadId()}
                        isStreaming={isConversationStreaming}
                        onOpen={openConversation}
                      />
                    </section>
                  )}
                </For>
              )}
            </Show>
          }
        >
          <ScopedChatsPanel
            connections={connections()}
            contact={resourceProps.contact}
            onNewScopedChat={startScopedChat}
            prominentEmptyState={props.detailsPresentation === "surface"}
            activeThreadId={activeThreadId()}
            isStreaming={isConversationStreaming}
            onOpen={openConversation}
          />
        </Show>
      </Match>
      <Match when={resourceProps.tab === "files"}>
        <Show
          when={resourceProps.contact.resourceAgentId}
          fallback={
            <ContactEmptyState
              icon={<FileText size={20} />}
              title="Files aren’t linked yet"
              detail={t(
                msg(
                  "This chat does not expose a verified Ditto resource scope."
                )
              )}
            />
          }
        >
          {(agentId) => <ContactArtifacts agentId={agentId()} mode="files" />}
        </Show>
      </Match>
      <Match when={resourceProps.tab === "images"}>
        <ContactImages
          contact={resourceProps.contact}
          activeThreadId={activeThreadId()}
        />
      </Match>
      <Match
        when={
          resourceProps.tab === "workflows" &&
          agentPanelWorkflowsEnabled() &&
          isWorkflowAgentContact(resourceProps.contact)
        }
      >
        <AgentPanelWorkflows
          agentId={workflowAgentIdForContact(resourceProps.contact)}
          isMain={resourceProps.contact.kind === "ditto"}
          onNavigate={props.onNavigate}
        />
      </Match>
    </Switch>
  )
  const visibleContactTabs = (contact: ChatContact) =>
    CONTACT_TABS.filter(
      (tab) =>
        tab.id !== "workflows" ||
        (agentPanelWorkflowsEnabled() && isWorkflowAgentContact(contact))
    )
  const activeTabForContact = (contact: ChatContact): ContactTab => {
    const current = selectedTab()
    return visibleContactTabs(contact).some((tab) => tab.id === current)
      ? current
      : "chats"
  }
  /** Only an agent the person made has memories of its own. */
  const memoryAgent = (): ChatAgent | undefined => {
    const contact = selectedContact()
    const agent = contact && agentFor(contact)
    return agent?.kind === "chat" ? agent : undefined
  }
  const embeddedResourceTabs = (contact: ChatContact) => {
    const base = CONTACT_TABS.filter(
      (tab) => tab.id === "files" || tab.id === "images"
    )
    if (agentPanelWorkflowsEnabled() && isWorkflowAgentContact(contact)) {
      const workflowsTab = CONTACT_TABS.find((tab) => tab.id === "workflows")!
      return [workflowsTab, ...base]
    }
    return base
  }
  const embeddedResourceLabel = (tab: ContactTab): string => {
    if (tab === "workflows") return t(msg("Workflows"))
    if (tab === "images") return t(msg("Images"))
    return selectedContact()?.kind === "ditto" ||
      selectedContact()?.kind === "agent"
      ? t(msg("Assistant files"))
      : t(msg("Connection files"))
  }
  const embeddedResourceIcon = (tab: ContactTab): JSX.Element =>
    tab === "workflows" ? (
      <CalendarClock size={18} aria-hidden="true" />
    ) : tab === "images" ? (
      <ImageIcon size={18} aria-hidden="true" />
    ) : (
      <FileText size={18} aria-hidden="true" />
    )
  createEffect(
    () => ({
      tab: selectedTab(),
      answer: featuresAnswer(),
      enabled: agentPanelWorkflowsEnabled(),
      contactId: selectedContactId(),
      contact: selectedContact(),
    }),
    ({ tab, answer, enabled, contactId, contact }) => {
      if (tab !== "workflows") return
      if (!contact) {
        if (!contactId) setSelectedTab("chats")
        return
      }
      if (!isWorkflowAgentContact(contact)) {
        setSelectedTab("chats")
        return
      }
      if (answer === "waiting") return
      if (!enabled) {
        setSelectedTab("chats")
      }
    }
  )
  return (
    <section
      class={[
        "chat-contacts",
        {
          "is-embedded": props.embeddedDetails,
          "is-surface-detail": props.detailsPresentation === "surface",
        },
      ]}
      aria-label={t(msg("Dittos and chats"))}
    >
      <Show when={newAgentOpen()}>
        <NewAgentSheet onClose={closeNewAgent} onCreated={props.onNavigate} />
      </Show>
      <Show
        when={!props.embeddedDetails}
        fallback={
          <div class="chat-contact-detail is-embedded">
            <Show when={selectedContact()}>
              {(contact) => <ContactProfile contact={contact()} />}
            </Show>
            <Show when={props.onOpenAgentMemory && memoryAgent()}>
              {(agent) => (
                <AgentMemoryRow
                  agentId={agent().id}
                  onOpen={() => {
                    const selected = agent()
                    props.onOpenAgentMemory?.(selected, () => {
                      const current = agentsById().get(selected.id) ?? selected
                      return agentLabel(current) ?? current.name
                    })
                  }}
                />
              )}
            </Show>
            <div class="contact-context-slot">{props.contextContent}</div>
            <Show when={selectedContact()}>
              {(contact) => (
                <div>
                  <For each={embeddedResourceTabs(contact())}>
                    {(tab) => (
                      <ContactResourceDisclosure
                        label={embeddedResourceLabel(tab.id)}
                        icon={embeddedResourceIcon(tab.id)}
                      >
                        <ContactResources contact={contact()} tab={tab.id} />
                      </ContactResourceDisclosure>
                    )}
                  </For>
                </div>
              )}
            </Show>
            {props.contextFooter}
          </div>
        }
      >
        <Show
          when={selectedContact()}
          fallback={
            <nav class="chat-contacts__directory" aria-label="Chat contacts">
              <div class="chat-contacts__tools">
                <div class="chat-contacts__toolbar">
                  <label class="sr-only" for={searchInputId}>
                    {searchLabel()}
                  </label>
                  <div class="chat-contacts__search">
                    <Search size={16} aria-hidden="true" />
                    <input
                      id={searchInputId}
                      data-v2-agent-search
                      type="search"
                      value={searchQuery()}
                      placeholder={searchLabel()}
                      onInput={(event) =>
                        setSearchQuery(event.currentTarget.value)
                      }
                    />
                    <Show when={searchQuery().trim()}>
                      <button
                        type="button"
                        aria-label="Clear chat search"
                        onClick={() => setSearchQuery("")}
                      >
                        <X size={15} aria-hidden="true" />
                      </button>
                    </Show>
                  </div>
                  <ChatFilterMenu
                    value={prefs.organize()}
                    onChange={prefs.setOrganize}
                    onOpenArchive={
                      isDesktop()
                        ? undefined
                        : () => {
                            surfaces.openArchive()
                            props.onNavigate?.()
                          }
                    }
                  />
                  <Show
                    when={isDesktop()}
                    fallback={
                      <CreateControl
                        variant="compact"
                        onNavigate={props.onNavigate}
                      />
                    }
                  >
                    <button
                      ref={(element) => {
                        newAgentTrigger = element
                      }}
                      type="button"
                      class="chat-contacts__icon-button"
                      title={t(msg("New Ditto"))}
                      onClick={() => setNewAgentOpen(true)}
                    >
                      <BrandIcon name="plus" size={18} />
                      <span class="sr-only">
                        <T>New Ditto</T>
                      </span>
                    </button>
                  </Show>
                </div>
              </div>
              <Show
                when={
                  (grouped() ? directory.isPending() : isPending()) &&
                  contacts().length <= 1
                }
              >
                <div class="chat-contacts__state" role="status">
                  Loading Dittos and chats…
                </div>
              </Show>
              <Show
                when={
                  isSearching() &&
                  !(groupedByDitto()
                    ? directory.isFetching()
                    : serverThreadSearch.isFetching()) &&
                  contacts().length === 0
                }
              >
                <div class="chat-contacts__state">
                  No chats found for "{normalizedSearchQuery()}".
                </div>
              </Show>
              <Show when={groupedByDitto() && directory.isError()}>
                <div class="chat-contacts__state" role="status">
                  <T>Dittos could not be refreshed.</T>{" "}
                  <button
                    type="button"
                    class="min-h-11 underline"
                    onClick={() => void directory.refetch()}
                  >
                    <T>Retry Dittos</T>
                  </button>
                </div>
              </Show>
              <Show when={isError() && contacts().length <= 1}>
                <div class="chat-contacts__state" role="status">
                  Chats could not be loaded.
                </div>
              </Show>
              <Show when={!grouped()}>
                <For each={localServices}>
                  {(provider) => (
                    <LocalChatRows
                      provider={provider}
                      search={normalizedSearchQuery()}
                      showSetup={false}
                      onNavigate={props.onNavigate}
                    />
                  )}
                </For>
                <ConversationList
                  conversations={displaySessions().map((session) => ({
                    id: session.id === "main" ? null : session.id,
                    title: session.title || "Untitled chat",
                    detail:
                      displayAgents().find(
                        (agent) => agent.id === session.agentId
                      )?.name ||
                      session.metadata?.connector ||
                      session.metadata?.source,
                    status: session.status,
                    updatedAt:
                      threadActivityAt?.(session.id) || session.updatedAt,
                  }))}
                  activeThreadId={activeThreadId()}
                  isStreaming={isConversationStreaming}
                  onOpen={openConversation}
                />
              </Show>
              <Show when={grouped()}>
                <For each={directorySections()}>
                  {(section) => (
                    <Show when={contactsInSection(section).length > 0}>
                      <section
                        class="chat-contacts__section"
                        data-chat-directory-section={section}
                        aria-label={
                          section === "agents"
                            ? t(msg("Dittos"))
                            : t(msg("Messaging apps"))
                        }
                      >
                        <h3 class="chat-contacts__section-title">
                          {section === "agents"
                            ? t(msg("Dittos"))
                            : t(msg("Messaging apps"))}
                        </h3>
                        <For each={contactsInSection(section)}>
                          {(contact) => {
                            const threads = () => threadsFor(contact)
                            const isActive = () => isContactActive(contact)
                            // Folder keys carry colons ("agent:main"), which are legal in
                            // an HTML id but need escaping in a CSS selector — so keep the
                            // id itself selector-safe.
                            const listId = () =>
                              `${instanceId}-v2-chat-agent-threads-${(
                                contact.folderKey ?? contact.id
                              ).replace(/[^a-zA-Z0-9_-]/g, "-")}`
                            const open = () =>
                              isGroupOpen(
                                contact,
                                groupSize(contact, threads().length)
                              )
                            const row = (
                              <button
                                ref={(element) =>
                                  rowRefs.set(contact.id, element)
                                }
                                type="button"
                                class={[
                                  "chat-contact-row",
                                  {
                                    "is-active": isActive(),
                                    "is-streaming": isContactStreaming(contact),
                                    "is-dragging": dragId() === contact.id,
                                    "is-drop-target":
                                      dragId() !== null &&
                                      dragId() !== contact.id &&
                                      dropIndex() ===
                                        contacts().findIndex(
                                          (row) => row.id === contact.id
                                        ),
                                    "is-reorderable": prefs.sort() === "manual",
                                  },
                                ]}
                                aria-label={`Open ${contact.name} details`}
                                aria-current={isActive() ? "page" : undefined}
                                data-chat-contact-kind={contact.kind}
                                data-chat-row-id={contact.id}
                                onClick={() => {
                                  // A drag ends on pointerup; don't also open the contact.
                                  if (dragId() === contact.id) return
                                  openContact(contact)
                                }}
                                onPointerDown={(event) =>
                                  beginDrag(contact, event)
                                }
                                onKeyDown={(event) => {
                                  // Manual mode only: elsewhere the order is derived and
                                  // nudging it would be a lie.
                                  if (
                                    prefs.sort() !== "manual" ||
                                    !event.altKey
                                  )
                                    return
                                  if (event.key === "ArrowUp") {
                                    event.preventDefault()
                                    nudgeContact(contact, -1)
                                  } else if (event.key === "ArrowDown") {
                                    event.preventDefault()
                                    nudgeContact(contact, 1)
                                  }
                                }}
                              >
                                <ContactMark
                                  contact={contact}
                                  agent={agentFor(contact)}
                                />
                                <span class="chat-contact-row__copy">
                                  <strong>{contact.name}</strong>
                                  <Show
                                    when={
                                      isContactStreaming(contact) ||
                                      subtitleFor(contact)
                                    }
                                  >
                                    <StreamingSubtitle
                                      streaming={isContactStreaming(contact)}
                                      streamingLabel={thinkingLabel(
                                        streamingConversationID(contact)
                                      )}
                                      text={subtitleFor(contact)}
                                    />
                                  </Show>
                                </span>
                                <BrandIcon name="forward" />
                              </button>
                            )
                            return (
                              <Show
                                when={
                                  threads().length > 0 ||
                                  (groupedByApp() && contact.kind === "app")
                                }
                                fallback={row}
                              >
                                <div
                                  class="chat-contact-group"
                                  data-chat-contact-kind={contact.kind}
                                >
                                  <div class="chat-contact-group__head">
                                    {row}
                                    {/* The chevron toggles; the row still navigates. Same
                            split as the V1 sidebar, and it keeps the row's
                            "Open <name> details" name unique. */}
                                    <button
                                      type="button"
                                      class={[
                                        "chat-contact-group__toggle",
                                        { "is-open": open() },
                                      ]}
                                      aria-expanded={open() ? "true" : "false"}
                                      aria-controls={listId()}
                                      aria-label={`${contact.name} chats`}
                                      onClick={() =>
                                        toggleGroup(
                                          contact,
                                          groupSize(contact, threads().length)
                                        )
                                      }
                                    >
                                      <BrandIcon name="forward" />
                                      <Show when={!open()}>
                                        <span class="sr-only">
                                          {threads().length}
                                        </span>
                                      </Show>
                                    </button>
                                  </div>
                                  <Show when={open()}>
                                    <div
                                      id={listId()}
                                      class="chat-contact-group__threads"
                                    >
                                      {/* Aim the composer at this agent. No thread exists
                            until the first message is sent — usePendingAgentThread
                            holds the target, and NewChat/SendMessage already
                            consume it. Retiring the legacy sidebar left
                            startNewAgentThread with no caller, which is why
                            every new chat landed on the Main agent. */}
                                      <Show
                                        when={
                                          threadsFolded()
                                            ? undefined
                                            : contact.agentId
                                        }
                                      >
                                        {(agentId) => (
                                          <button
                                            type="button"
                                            class="chat-contact-group__new"
                                            aria-label={`New chat in ${contact.name}`}
                                            onClick={(event) => {
                                              event.stopPropagation()
                                              surfaces.openNewChat({
                                                agentId: agentId(),
                                                agentName: contact.name,
                                              })
                                              props.onNavigate?.()
                                            }}
                                          >
                                            <BrandIcon name="edit" />
                                            <span>New chat</span>
                                          </button>
                                        )}
                                      </Show>
                                      <Show
                                        when={
                                          contact.agentId ||
                                          contact.kind === "app" ||
                                          contact.kind === "router"
                                        }
                                        fallback={
                                          <ConversationList
                                            containerClass="chat-contact-group__list"
                                            conversations={threads()}
                                            activeThreadId={activeThreadId()}
                                            isStreaming={
                                              isConversationStreaming
                                            }
                                            onOpen={(id) =>
                                              openConversation(id, contact)
                                            }
                                          />
                                        }
                                      >
                                        <ScopedChatsPanel
                                          connections={connections()}
                                          compact
                                          contact={contact}
                                          search={
                                            groupedByApp()
                                              ? normalizedSearchQuery
                                              : undefined
                                          }
                                          activeThreadId={activeThreadId()}
                                          isStreaming={isConversationStreaming}
                                          onOpen={(id) =>
                                            openConversation(id, contact)
                                          }
                                        />
                                      </Show>
                                      <button
                                        type="button"
                                        class="min-h-11 w-full px-3 text-left text-sm text-muted-foreground hover:text-foreground focus-visible:outline"
                                        onClick={() => openContact(contact)}
                                      >
                                        View all chats
                                      </button>
                                    </div>
                                  </Show>
                                </div>
                              </Show>
                            )
                          }}
                        </For>
                        <Show when={section === "agents"}>
                          <InfiniteListSentinel
                            class="chat-contacts__sentinel"
                            hasMore={directory.hasNextPage}
                            isFetching={directory.isFetching}
                            isError={directory.isError}
                            fetchNext={() => void directory.fetchNextPage()}
                            label={t(msg("Dittos"))}
                            maxAutoPages={0}
                          />
                        </Show>
                      </section>
                    </Show>
                  )}
                </For>
              </Show>
              <Show when={isSearching() && !grouped()}>
                <InfiniteListSentinel
                  class="chat-contacts__sentinel"
                  hasMore={() => serverThreadSearch.hasNextPage()}
                  isFetching={() => serverThreadSearch.isFetching()}
                  fetchNext={() => void serverThreadSearch.fetchNextPage()}
                  label="search results"
                  quiet
                />
              </Show>
              <Show when={!isSearching() && !grouped()}>
                {/* Recent and pinned are separate lanes with separate cursors.
                  Both controls stay reachable, but only recent AUTO-loads
                  while it has pages: two armed sentinels would both fire on
                  the same scroll to the bottom. maxAutoPages={0} leaves the
                  pinned button working, just never self-arming. The top-level
                  directory loads older pages on scroll, so the buttons stay
                  operable but out of sight (quiet). */}
                <InfiniteListSentinel
                  class="chat-contacts__sentinel"
                  hasMore={hasNextPage}
                  isFetching={isFetchingNextPage}
                  fetchNext={() => void loadOlder("recent")}
                  label="chats"
                  quiet
                />
                <InfiniteListSentinel
                  class="chat-contacts__sentinel"
                  hasMore={hasPinnedNextPage}
                  isFetching={isFetchingPinnedNextPage}
                  fetchNext={() => void loadOlder("pinned")}
                  label="pinned chats"
                  maxAutoPages={hasNextPage() ? 0 : 5}
                  quiet
                />
              </Show>
              <p class="sr-only" role="status" aria-live="polite">
                {reorderStatus()}
              </p>
            </nav>
          }
        >
          {(contact) => (
            <div
              class={[
                "chat-contact-detail",
                { "is-embedded": props.embeddedDetails },
              ]}
            >
              <Show
                when={
                  !props.embeddedDetails &&
                  props.detailsPresentation !== "surface"
                }
              >
                <header class="chat-contact-detail__topbar">
                  <button
                    type="button"
                    class="chat-contact-detail__back"
                    aria-label="Back to chat contacts"
                    onClick={closeContact}
                  >
                    <BrandIcon name="back" />
                    <span>
                      <T>Dittos</T>
                    </span>
                  </button>
                </header>
              </Show>

              <ContactProfile contact={contact()} />
              <div
                class="chat-contact-tabs"
                role="tablist"
                aria-label={`${contact().name} resources`}
              >
                <For each={visibleContactTabs(contact())}>
                  {(tab) => (
                    <button
                      type="button"
                      role="tab"
                      id={`${instanceId}-v2-chat-contact-tab-${tab.id}`}
                      aria-controls={`${instanceId}-v2-chat-contact-panel-${tab.id}`}
                      aria-selected={
                        activeTabForContact(contact()) === tab.id
                          ? "true"
                          : "false"
                      }
                      tabindex={
                        activeTabForContact(contact()) === tab.id ? 0 : -1
                      }
                      class={{
                        "is-active": activeTabForContact(contact()) === tab.id,
                      }}
                      onClick={() => setSelectedTab(tab.id)}
                      onKeyDown={(event) => {
                        const available = visibleContactTabs(contact())
                        const index = available.findIndex(
                          (item) => item.id === tab.id
                        )
                        const next =
                          event.key === "ArrowRight"
                            ? (index + 1) % available.length
                            : event.key === "ArrowLeft"
                              ? (index + available.length - 1) %
                                available.length
                              : event.key === "Home"
                                ? 0
                                : event.key === "End"
                                  ? available.length - 1
                                  : null
                        if (next === null) return
                        event.preventDefault()
                        setSelectedTab(available[next].id)
                        const tabs =
                          event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                            '[role="tab"]'
                          )
                        tabs?.[next]?.focus()
                      }}
                    >
                      <tab.icon size={16} />
                      <span>{tab.label}</span>
                    </button>
                  )}
                </For>
              </div>

              <section
                id={`${instanceId}-v2-chat-contact-panel-${activeTabForContact(contact())}`}
                class="chat-contact-panel"
                role="tabpanel"
                aria-labelledby={`${instanceId}-v2-chat-contact-tab-${activeTabForContact(contact())}`}
              >
                <ContactResources
                  contact={contact()}
                  tab={activeTabForContact(contact())}
                />
              </section>
            </div>
          )}
        </Show>
      </Show>
    </section>
  )
}

/**
 * One chat app's — or one Router's — own screen.
 *
 * The list, the search and the pagination are all SERVER-scoped to this one
 * provider/endpoint. That is the difference that matters: filtering the rows
 * the directory happens to have loaded can only ever surface conversations
 * from the first page or two, so an old contact in a busy account would be
 * invisible no matter what the user typed.
 */
function ContactResourceDisclosure(props: {
  label: string
  icon: JSX.Element
  children: JSX.Element
}) {
  const [visited, setVisited] = createSignal(false)
  return (
    <details
      class="contact-resource-disclosure"
      onToggle={(event) => {
        if (event.currentTarget.open) setVisited(true)
      }}
    >
      <summary
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.repeat && !isComposingKey(event))
            event.preventDefault()
        }}
      >
        {props.icon}
        {props.label}
      </summary>
      <Show when={visited()}>
        <div class="contact-resource-content">
          <Loading fallback={<p role="status">Loading resources…</p>}>
            {props.children}
          </Loading>
        </div>
      </Show>
    </details>
  )
}

function compactContactSubtitle(contact: ChatContact): string {
  const seen = new Set([
    contact.name.trim().toLocaleLowerCase(),
    "ditto",
    "chat app",
  ])
  return [contact.connectorLabel, contact.subtitle]
    .filter((value): value is string => {
      const key = value?.trim().toLocaleLowerCase()
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .join(" · ")
}

function contactConnectionLabels(contact: ChatContact): string[] {
  // The provider is already the profile heading. Repeated provider-only
  // links add no identity; retain distinct account/client names instead.
  const seen = new Set([contact.name.trim().toLocaleLowerCase()])
  const labels: string[] = []
  for (const connection of contact.connections ?? []) {
    const label = (connection.name || connection.kind).trim()
    const key = label.toLocaleLowerCase()
    if (!label || seen.has(key)) continue
    seen.add(key)
    labels.push(label)
  }
  return labels
}

function ScopedChatsPanel(props: {
  connections: readonly Connection[]
  onNewScopedChat?: (contact: ChatContact) => void
  prominentEmptyState?: boolean
  /** Mount only for expanded groups; share the same bounded cache as details. */
  compact?: boolean
  /** The app-group directory supplies its shared search; details own a local one. */
  search?: () => string
  contact: ChatContact
  activeThreadId: string | null
  isStreaming: (conversation: { id: string | null }) => boolean
  onOpen: (id: string | null) => void
}) {
  const { registerThreadMetadata } = useThreads()
  const { user } = useAuth()
  const labels = useTelegramLabels()
  const [localSearch, setLocalSearch] = createSignal("")
  const [archivedOpen, setArchivedOpen] = createSignal(false)
  createEffect(
    () => props.contact.id,
    () => {
      setArchivedOpen(false)
    }
  )
  const search = () => props.search?.() ?? localSearch()
  const showArchivedDisclosure = () =>
    !props.compact &&
    props.contact.kind === "app" &&
    !!props.contact.provider &&
    props.contact.provider !== "imessage"
  const lane = useAppScopedThreads({
    provider: () =>
      props.contact.kind === "app" ? (props.contact.provider ?? "") : "",
    router: () =>
      props.contact.kind === "router" ? (props.contact.routerId ?? "") : "",
    agentId: () => props.contact.agentId ?? "",
    search,
    enabled: () => props.contact.provider !== "imessage",
  })
  const toScopedConversation = (session: Session): ChatContactConversation => ({
    session,
    id: session.id === "main" ? null : session.id,
    title:
      session.threadKind === "main" && props.contact.agentId
        ? "Main chat"
        : session.title || "Untitled chat",
    status: session.status,
    updatedAt: session.lastActivityAt || session.updatedAt,
    threadId: session.metadata?.threadId,
    detail: isMCPSession(session) ? "MCP session" : undefined,
  })

  const searching = () => search().trim().length > 0

  const conversations = createMemo((): ChatContactConversation[] => {
    const rows = lane.sessions()
    // Fall back to what the directory already loaded whenever the scoped lane
    // has nothing to show and the user is not searching — pending, failed, or
    // simply unanswered. A screen that already knows about chats must never
    // go blank because its own lane is late or broken. The two are never
    // merged: the same chat would appear twice under two orderings.
    if (
      rows.length === 0 &&
      !searching() &&
      (props.compact || lane.isPending() || lane.isError())
    )
      return props.contact.conversations
    return rows.map(toScopedConversation)
  })

  const chatConversations = createMemo(() => {
    const rows = conversations().filter(
      (conversation) =>
        !conversation.session || !isMCPSession(conversation.session)
    )
    if (props.contact.provider !== "telegram") return rows
    const labelled: ChatContactConversation[] = []
    const other: ChatContactConversation[] = []
    for (const row of rows) {
      const contact =
        row.session &&
        telegramContact(user()?.uid, row.session, props.connections)
      if (!contact) {
        other.push(row)
        continue
      }
      const identity = contact.account + " · " + contact.peer
      if (labels.has(contact)) {
        labelled.push({ ...row, detail: "AI agent · " + identity })
      } else {
        other.push({ ...row, detail: identity })
      }
    }
    return [...labelled, ...other]
  })
  const mcpConversations = createMemo(() =>
    conversations().filter(
      (conversation) =>
        !!conversation.session && isMCPSession(conversation.session)
    )
  )

  const emptyMessage = () =>
    searching()
      ? `No chats in ${props.contact.name} match "${search().trim()}".`
      : `No chats in ${props.contact.name} yet.`

  return (
    <div class={props.compact ? undefined : "chat-contact-scoped"}>
      <LocalChatRows provider={props.contact.provider} search={search()} />
      <Show when={!props.compact}>
        <div class="chat-contacts__search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={search()}
            placeholder={`Search ${props.contact.name}`}
            aria-label={`Search ${props.contact.name}`}
            onInput={(event) => setLocalSearch(event.currentTarget.value)}
          />
          <Show when={search().trim()}>
            <button
              type="button"
              aria-label={`Clear ${props.contact.name} search`}
              onClick={() => setLocalSearch("")}
            >
              <X size={15} />
            </button>
          </Show>
        </div>
      </Show>

      <Show when={lane.isFetching() && conversations().length === 0}>
        <div class="chat-contacts__state" role="status">
          Loading {props.contact.name} chats…
        </div>
      </Show>
      <Show when={lane.isError()}>
        <div class="chat-contacts__state" role="status">
          Chats could not be refreshed.{" "}
          <button
            type="button"
            class="min-h-11 underline"
            onClick={() => void lane.refetch()}
          >
            Retry chats
          </button>
        </div>
      </Show>
      <Show
        when={
          conversations().length === 0 &&
          !lane.isFetching() &&
          !lane.isError() &&
          !lane.isPending()
        }
      >
        <Show
          when={
            props.prominentEmptyState &&
            !searching() &&
            props.contact.resourceAgentId
          }
          fallback={<div class="chat-contacts__state">{emptyMessage()}</div>}
        >
          <div class="chat-contacts__first-chat">
            <span class="chat-contacts__first-chat-icon" aria-hidden="true">
              <MessageCircle size={20} />
            </span>
            <h3>Start your first chat</h3>
            <p>
              Your conversations with {props.contact.name} will appear here.
            </p>
            <button
              type="button"
              onClick={() => props.onNewScopedChat?.(props.contact)}
            >
              <MessageCircle size={17} aria-hidden="true" />
              <span>Start a new chat</span>
            </button>
          </div>
        </Show>
      </Show>

      <ConversationList
        containerClass={props.compact ? "chat-contact-group__list" : undefined}
        conversations={chatConversations()}
        activeThreadId={props.activeThreadId}
        isStreaming={props.isStreaming}
        onOpen={(id) => {
          const session = lane
            .sessions()
            .find((session) => session.id === (id ?? "main"))
          if (session) registerThreadMetadata(session)
          props.onOpen(id)
        }}
      />

      <Show when={!props.compact && mcpConversations().length > 0}>
        <section class="chat-contact-section" aria-label="MCP sessions">
          <p class="chat-contact-panel__eyebrow">MCP sessions</p>
          <p class="mb-2 text-xs text-muted-foreground">
            Data sessions created by this Ditto&apos;s MCP connections.
          </p>
          <ConversationList
            conversations={mcpConversations()}
            activeThreadId={props.activeThreadId}
            isStreaming={props.isStreaming}
            onOpen={(id) => {
              const session = lane
                .sessions()
                .find((session) => session.id === (id ?? "main"))
              if (session) registerThreadMetadata(session)
              props.onOpen(id)
            }}
          />
        </section>
      </Show>

      <InfiniteListSentinel
        class="chat-contacts__sentinel"
        hasMore={lane.hasNextPage}
        isFetching={lane.isFetching}
        isError={lane.isError}
        fetchNext={() => void lane.fetchNextPage()}
        label={`${props.contact.name} chats`}
        maxAutoPages={props.compact ? 0 : undefined}
      />

      <Show when={showArchivedDisclosure()}>
        <details
          class="contact-resource-disclosure chat-contact-archived"
          open={archivedOpen()}
          onToggle={(event) => setArchivedOpen(event.currentTarget.open)}
        >
          <summary>
            <span class="chat-contact-archived__label">
              <Archive size={14} aria-hidden="true" />
              <span>Archived</span>
            </span>
          </summary>
          <Show when={archivedOpen()}>
            <ArchivedScopedChats
              contact={props.contact}
              search={search}
              activeThreadId={props.activeThreadId}
              isStreaming={props.isStreaming}
              toScopedConversation={toScopedConversation}
              onOpen={props.onOpen}
            />
          </Show>
        </details>
      </Show>
    </div>
  )
}

function ArchivedScopedChats(props: {
  contact: ChatContact
  search: () => string
  activeThreadId: string | null
  isStreaming: (conversation: { id: string | null }) => boolean
  toScopedConversation: (session: Session) => ChatContactConversation
  onOpen: (id: string | null) => void
}) {
  const { registerThreadMetadata } = useThreads()
  const archivedLane = useAppScopedThreads({
    provider: () =>
      props.contact.kind === "app" ? (props.contact.provider ?? "") : "",
    status: () => "archived",
    search: props.search,
  })
  const archivedConversations = createMemo((): ChatContactConversation[] =>
    archivedLane.sessions().map(props.toScopedConversation)
  )
  const archivedChatConversations = createMemo(() =>
    archivedConversations().filter(
      (conversation) =>
        !conversation.session || !isMCPSession(conversation.session)
    )
  )
  const archivedMcpConversations = createMemo(() =>
    archivedConversations().filter(
      (conversation) =>
        !!conversation.session && isMCPSession(conversation.session)
    )
  )
  const searching = () => props.search().trim().length > 0

  return (
    <div class="chat-contact-archived__body">
      <Show
        when={archivedLane.isFetching() && archivedConversations().length === 0}
      >
        <div class="chat-contacts__state" role="status">
          Loading archived {props.contact.name} chats…
        </div>
      </Show>
      <Show when={archivedLane.isError()}>
        <div class="chat-contacts__state" role="status">
          Archived chats could not be loaded.{" "}
          <button
            type="button"
            class="min-h-11 underline"
            onClick={() => void archivedLane.refetch()}
          >
            Retry
          </button>
        </div>
      </Show>
      <Show
        when={
          archivedConversations().length === 0 &&
          !archivedLane.isFetching() &&
          !archivedLane.isError() &&
          !archivedLane.isPending()
        }
      >
        <div class="chat-contacts__state">
          {searching()
            ? `No archived chats in ${props.contact.name} match "${props.search().trim()}".`
            : `No archived chats in ${props.contact.name}.`}
        </div>
      </Show>
      <Show when={archivedChatConversations().length > 0}>
        <ConversationList
          conversations={archivedChatConversations()}
          activeThreadId={props.activeThreadId}
          isStreaming={props.isStreaming}
          onOpen={(id) => {
            const session = archivedLane
              .sessions()
              .find((session) => session.id === (id ?? "main"))
            if (session) registerThreadMetadata(session)
            props.onOpen(id)
          }}
        />
      </Show>
      <Show when={archivedMcpConversations().length > 0}>
        <section
          class="chat-contact-section"
          aria-label="Archived MCP sessions"
        >
          <p class="chat-contact-panel__eyebrow">MCP sessions</p>
          <ConversationList
            conversations={archivedMcpConversations()}
            activeThreadId={props.activeThreadId}
            isStreaming={props.isStreaming}
            onOpen={(id) => {
              const session = archivedLane
                .sessions()
                .find((session) => session.id === (id ?? "main"))
              if (session) registerThreadMetadata(session)
              props.onOpen(id)
            }}
          />
        </section>
      </Show>
      <InfiniteListSentinel
        class="chat-contacts__sentinel"
        hasMore={archivedLane.hasNextPage}
        isFetching={archivedLane.isFetching}
        isError={archivedLane.isError}
        fetchNext={() => void archivedLane.fetchNextPage()}
        label={`Archived ${props.contact.name} chats`}
      />
    </div>
  )
}

/**
 * A Telegram conversation uses its peer photo or a colored initial.
 */
function ConnectorChatAvatar(props: { threadId: string; title: string }) {
  return (
    <TelegramAvatar threadId={props.threadId} title={props.title} size={24} />
  )
}

// A legacy conversation without agent metadata is not necessarily an agent's
// Main, even though the folders model treats standalone chats as their own agent.
function isContactMain(session: Session): boolean {
  if (isConnectedChatSession(session)) return false
  if (session.threadKind) return isMainThread(session)
  return (
    isMainAgentID(session.id) || (!!session.agentId && isMainThread(session))
  )
}

function ConversationList(props: {
  conversations: ChatContactConversation[]
  activeThreadId: string | null
  isStreaming: (conversation: { id: string | null }) => boolean
  onOpen: (id: string | null) => void
  /**
   * Defaults to the detail panel's class. The inline agent lists pass their
   * own so `.chat-contact-conversations > button` keeps meaning "a row in
   * the open contact", which is what the simulator harness counts.
   */
  containerClass?: string
}) {
  const { isThreadUnread } = useThreads()
  const thinkingLabel = useThinkingLabel()
  return (
    <div class={props.containerClass ?? "chat-contact-conversations"}>
      <For each={props.conversations}>
        {(conversation) => (
          <div class="chat-conversation-row">
            <button
              type="button"
              data-chat-thread-id={conversation.id ?? "main"}
              class={[
                "chat-conversation-button",
                {
                  "is-active":
                    !pendingAgentThread() &&
                    conversation.id === props.activeThreadId,
                  "is-streaming": props.isStreaming(conversation),
                },
              ]}
              onClick={() => props.onOpen(conversation.id)}
            >
              <Show
                when={conversation.threadId?.match(/^(user|chat|channel):/)}
                fallback={<MessageCircle size={17} />}
              >
                <ConnectorChatAvatar
                  threadId={conversation.threadId!}
                  title={conversation.title}
                />
              </Show>
              <span>
                <ThreadTitle
                  threadId={conversation.id}
                  title={conversation.title}
                  streaming={props.isStreaming(conversation)}
                />
                <StreamingSubtitle
                  streaming={props.isStreaming(conversation)}
                  streamingLabel={thinkingLabel(conversation.id ?? "main")}
                  text={conversationSubtitle(conversation)}
                />
              </span>
              <Show
                when={
                  conversation.session && isThreadUnread(conversation.session)
                }
              >
                <span class="chat-contact-row__unread" aria-label="Unread" />
              </Show>
            </button>
            <Show when={conversation.session}>
              {(session) => (
                <ThreadRowMenu
                  session={session()}
                  isMain={isContactMain(session())}
                  mainLabel={conversation.title}
                />
              )}
            </Show>
          </div>
        )}
      </For>
    </div>
  )
}

/**
 * The row's second line: "<agent> is thinking…" while a reply is in flight
 * (DITTO-1996), else `text`.
 */
function StreamingSubtitle(props: {
  streaming: boolean
  streamingLabel: string
  text: string
}) {
  return (
    <Show when={props.streaming || props.text}>
      <small class={{ "is-streaming": props.streaming }}>
        <Show when={props.streaming} fallback={props.text}>
          <span class="streaming-dot" aria-hidden="true" />
          {props.streamingLabel}
        </Show>
      </small>
    </Show>
  )
}

type DittoImageState = {
  agentId: string
  pending: boolean
  hasImages: boolean
  hasMore: boolean
}

export function ContactImages(props: {
  contact: ChatContact
  activeThreadId: string | null
}) {
  const t = useT()
  const activeConversation = createMemo(
    () =>
      props.contact.conversations.find(
        (conversation) => conversation.id === props.activeThreadId
      ) ?? props.contact.conversations[0]
  )
  const hasDittoImages = () => Boolean(props.contact.resourceAgentId)
  const [dittoImageState, setDittoImageState] = createSignal<DittoImageState>({
    agentId: "",
    pending: true,
    hasImages: false,
    hasMore: false,
  })
  const hideConnectorEmptyState = () => {
    const agentId = props.contact.resourceAgentId
    if (!agentId) return false
    const state = dittoImageState()
    return (
      state.agentId !== agentId ||
      state.pending ||
      state.hasImages ||
      state.hasMore
    )
  }
  const connectorSessionId = () => {
    const session = activeConversation()?.session
    return props.contact.kind === "app" &&
      session?.type === "external" &&
      Boolean(session.metadata?.provider?.trim())
      ? session.id
      : null
  }
  return (
    <>
      <Show when={hasDittoImages()}>
        <ContactArtifacts
          agentId={props.contact.resourceAgentId!}
          mode="images"
          hideEmptyState={Boolean(connectorSessionId())}
          onImageState={setDittoImageState}
        />
      </Show>
      <Show when={connectorSessionId()}>
        {(sessionId) => (
          <ConnectorConversationImages
            sessionId={sessionId()}
            title={activeConversation()?.title ?? t(msg("Connected chat"))}
            hideEmptyState={hideConnectorEmptyState()}
          />
        )}
      </Show>
      <Show when={!hasDittoImages() && !connectorSessionId()}>
        <ContactEmptyState
          icon={<ImageIcon size={20} />}
          title={t(msg("No images yet"))}
          detail={t(msg("Images shared in this chat will appear here."))}
        />
      </Show>
    </>
  )
}

const CONNECTOR_IMAGE_PAGE_SIZE = 50

function ConnectorConversationImages(props: {
  sessionId: string
  title: string
  hideEmptyState?: boolean
}) {
  const t = useT()
  const { user } = useAuth()
  const query = useInfiniteQuery(() => ({
    queryKey: ["connector-chat-info-images", user()?.uid, props.sessionId],
    queryFn: async ({ pageParam }: { pageParam: unknown }) => {
      const result = await listConnectorMessages(props.sessionId, {
        limit: CONNECTOR_IMAGE_PAGE_SIZE,
        cursor: (pageParam as string) || undefined,
      })
      if (result.err) throw result.err
      return result.ok
    },
    initialPageParam: "",
    getNextPageParam: (lastPage: { hasMore: boolean; nextCursor?: string }) =>
      lastPage.hasMore ? lastPage.nextCursor || undefined : undefined,
    enabled: Boolean(user()?.uid && props.sessionId),
    staleTime: 30_000,
  }))
  const messages = createMemo(() => {
    void user()?.uid
    void props.sessionId
    const seen = new Set<string>()
    return (untrackedQueryData(query)?.pages ?? []).flatMap((page) =>
      page.messages.filter((message) => {
        if (seen.has(message.id)) return false
        seen.add(message.id)
        return true
      })
    )
  })
  const imageAttachments = createMemo(() =>
    messages().flatMap((message) =>
      message.attachments
        .filter((attachment) => attachment.type === "image" && attachment.url)
        .map((attachment, index) => ({
          key: `${message.id}:${index}`,
          message,
          attachment,
        }))
    )
  )
  return (
    <>
      <Show when={imageAttachments().length > 0}>
        <p class="chat-contact-panel__eyebrow">{props.title}</p>
      </Show>
      <Show when={user()?.uid && query.isPending}>
        <div class="chat-contacts__state" role="status">
          {t(msg("Loading images…"))}
        </div>
      </Show>
      <Show when={query.isError}>
        <Show when={imageAttachments().length === 0}>
          <ContactEmptyState
            icon={<ImageIcon size={20} />}
            title={t(msg("Images could not be loaded"))}
            detail={t(msg("Try again when the connected chat is available."))}
          />
        </Show>
        <Button
          variant="outline"
          class="min-h-11"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {t(msg("Retry images"))}
        </Button>
      </Show>
      <Show
        when={
          !props.hideEmptyState &&
          (!user()?.uid || !query.isPending) &&
          !query.isError &&
          !query.hasNextPage &&
          imageAttachments().length === 0
        }
      >
        <ContactEmptyState
          icon={<ImageIcon size={20} />}
          title={t(msg("No images in this chat yet"))}
          detail={t(msg("Images shared in this chat will appear here."))}
        />
      </Show>
      <div class="chat-contact-artifacts is-images">
        <Key each={imageAttachments()} by="key">
          {(entry) => (
            <ConnectorChatImage
              message={entry().message}
              attachment={entry().attachment}
            />
          )}
        </Key>
      </div>
      <Show when={query.hasNextPage}>
        <Button
          variant="outline"
          class="min-h-11"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage
            ? t(msg("Loading more…"))
            : t(msg("Load older images"))}
        </Button>
      </Show>
    </>
  )
}

export function ConnectorChatImage(props: {
  message: ConnectorMessage
  attachment: ConnectorAttachment
}) {
  const t = useT()
  const modal = useModal()
  const { setMediaUrl, setReturnFocusTo } = useMediaViewer()
  const [imageURL, setImageURL] = createSignal("")
  const [failed, setFailed] = createSignal(false)
  const [retryCount, setRetryCount] = createSignal(0)
  let imageBlob: Blob | undefined
  let objectURL = ""
  let controller: AbortController | undefined
  const attachmentURL = createMemo(() => props.attachment.url)
  // A new element retries the exact URL, including provider signatures.
  const imageSource = createMemo(() =>
    imageURL() ? { url: imageURL(), attempt: retryCount() } : null
  )
  createEffect(
    () => ({ url: attachmentURL(), attempt: retryCount() }),
    ({ url }) => {
      controller?.abort()
      controller = undefined
      if (objectURL) URL.revokeObjectURL(objectURL)
      objectURL = ""
      imageBlob = undefined
      setImageURL("")
      setFailed(false)
      if (!url) return
      if (!url.startsWith("/api/")) {
        setImageURL(url)
        return
      }
      controller = new AbortController()
      const request = controller
      void fetchConnectorAttachment(url, request.signal).then((result) => {
        if (request.signal.aborted || controller !== request) return
        if (result.err) {
          setFailed(true)
          return
        }
        imageBlob = result.ok
        objectURL = URL.createObjectURL(imageBlob)
        setImageURL(objectURL)
      })
    }
  )
  onCleanup(() => {
    controller?.abort()
    if (objectURL) URL.revokeObjectURL(objectURL)
  })
  return (
    <button
      type="button"
      disabled={!imageURL() && !failed()}
      aria-label={
        failed()
          ? t(msg("Retry image"))
          : t(msg("Open image from {{sender}}"), {
              sender: props.message.senderName || t(msg("chat")),
            })
      }
      onClick={(event) => {
        if (failed()) {
          setRetryCount((count) => count + 1)
          return
        }
        if (!imageURL()) return
        setReturnFocusTo(event.currentTarget)
        // The modal owns a separate URL so a cache refresh, account switch,
        // or tile disposal cannot revoke the image the reader has open.
        if (imageBlob)
          setMediaUrl(URL.createObjectURL(imageBlob), {
            ownedObjectURL: true,
            filename: props.attachment.name || t(msg("Image")),
          })
        else
          setMediaUrl(imageURL(), {
            filename: props.attachment.name || t(msg("Image")),
          })
        modal.createOpenHandler(ModalId.imageViewer)()
      }}
    >
      <Show
        when={imageSource()}
        keyed
        fallback={
          <ImageIcon
            size={20}
            aria-label={
              failed() ? t(msg("Image unavailable")) : t(msg("Loading image"))
            }
          />
        }
      >
        {(source) => (
          <img
            src={source.url}
            alt={props.attachment.name || ""}
            loading="lazy"
            decoding="async"
            onError={() => {
              if (imageURL() !== source.url || retryCount() !== source.attempt)
                return
              if (objectURL) {
                URL.revokeObjectURL(objectURL)
                objectURL = ""
              }
              imageBlob = undefined
              setFailed(true)
              setImageURL("")
            }}
          />
        )}
      </Show>
      <span>
        <strong>{props.attachment.name || t(msg("Image"))}</strong>
        <small>{props.message.senderName || t(msg("Connected chat"))}</small>
      </span>
    </button>
  )
}

function ContactMark(props: {
  contact: ChatContact
  /**
   * The Ditto agent this contact is. When known, its mark is the agent's own
   * avatar (the face the header and agent list show), not the app mark.
   */
  agent?: ChatAgent
  large?: boolean
  compact?: boolean
}) {
  return (
    <span
      class={[
        "chat-contact-mark",
        { "is-large": props.large, "is-compact": props.compact },
      ]}
      aria-hidden="true"
    >
      <Switch fallback={<UserRound size={props.large ? 28 : 20} />}>
        <Match when={props.contact.kind === "agent" && props.contact.logoKey}>
          <ConnectorLogo
            logoKey={props.contact.logoKey}
            mcpClient
            decorative
            size={props.large ? 32 : props.compact ? 28 : 22}
          />
        </Match>
        <Match when={props.contact.kind === "agent" && props.agent}>
          {(agent) => (
            <AgentAvatar
              agent={agent()}
              size={props.large ? 36 : props.compact ? 32 : 24}
            />
          )}
        </Match>
        <Match
          when={
            props.contact.kind === "ditto" || props.contact.kind === "agent"
          }
        >
          <AppMark size={props.large ? 36 : props.compact ? 32 : 24} />
        </Match>
        <Match when={props.contact.kind === "app"}>
          <ConnectorLogo
            logoKey={props.contact.logoKey || props.contact.provider || ""}
            size={props.large ? 32 : props.compact ? 28 : 22}
          />
        </Match>
        {/* Neither consolidated kind is a person: a Router gets the code glyph
            (coding harnesses stream through it), external agents the plug —
            the same marks the mobile directory uses. */}
        <Match when={props.contact.kind === "router"}>
          <BrandIcon
            name="code-mode"
            size={props.large ? 30 : props.compact ? 26 : 20}
          />
        </Match>
        <Match when={props.contact.kind === "agents"}>
          <BrandIcon
            name="plug"
            size={props.large ? 30 : props.compact ? 26 : 20}
          />
        </Match>
      </Switch>
    </span>
  )
}

function ContactEmptyState(props: {
  icon: JSX.Element
  title: string
  detail: string
}) {
  return (
    <div class="chat-contact-empty">
      <span aria-hidden="true">{props.icon}</span>
      <strong>{props.title}</strong>
      <p>{props.detail}</p>
    </div>
  )
}

function ContactArtifacts(props: {
  agentId: string
  mode: "files" | "images"
  hideEmptyState?: boolean
  onImageState?: (state: DittoImageState) => void
}) {
  const t = useT()
  const query = useAgentArtifactsInfinite(
    () => props.agentId,
    () => ({}),
    () => 50
  )
  const viewer = useArtifactViewer()
  // Paths name where a file is stored ("messages/85da…/input-2/notes.txt"),
  // which says nothing to the person reading. Say how it got here and when.
  const artifactName = (artifact: AgentArtifact) =>
    artifact.title ||
    artifact.originalFilename ||
    artifact.path.split("/").pop() ||
    t(msg("Untitled file"))
  const artifactOrigin = (artifact: AgentArtifact) => {
    const created = new Date(artifact.createdAt)
    return [
      artifact.messageRole === "input"
        ? t(msg("Attached"))
        : isGeneratedImageArtifact(artifact) ||
            ["output", "assistant"].includes(artifact.messageRole)
          ? t(msg("Created here"))
          : "",
      Number.isNaN(created.getTime()) ? "" : formatChatTimestamp(created),
    ]
      .filter(Boolean)
      .join(" · ")
  }
  const artifacts = createMemo(() => {
    if (query.isPending) return []
    const items = queryData(query)?.pages.flatMap((page) => page.items) ?? []
    return props.mode === "images"
      ? items.filter((artifact) => isImageArtifact(artifact))
      : items.filter(
          (artifact) =>
            !isImageArtifact(artifact) && !isBookmarkArtifact(artifact)
        )
  })
  createEffect(
    () => ({
      mode: props.mode,
      onImageState: props.onImageState,
      agentId: props.agentId,
      pending: query.isPending,
      hasImages: artifacts().length > 0,
      hasMore: query.hasNextPage,
    }),
    ({ mode, onImageState, ...state }) => {
      if (mode === "images") onImageState?.(state)
    }
  )

  return (
    <>
      <Show when={query.isPending}>
        <div class="chat-contacts__state" role="status">
          Loading {props.mode}…
        </div>
      </Show>
      <Show when={query.isError && artifacts().length === 0}>
        <ContactEmptyState
          icon={
            props.mode === "images" ? (
              <ImageIcon size={20} />
            ) : (
              <FileText size={20} />
            )
          }
          title={`${props.mode === "images" ? "Images" : "Files"} could not be loaded`}
          detail={t(msg("Try again after the Ditto connection is available."))}
        />
      </Show>
      <Show
        when={
          !props.hideEmptyState &&
          !query.isPending &&
          !query.isError &&
          !query.hasNextPage &&
          artifacts().length === 0
        }
      >
        <ContactEmptyState
          icon={
            props.mode === "images" ? (
              <ImageIcon size={20} />
            ) : (
              <FileText size={20} />
            )
          }
          title={`No ${props.mode} yet`}
          detail={
            props.mode === "images"
              ? "Shared and generated images will appear here."
              : "Shared and generated files will appear here."
          }
        />
      </Show>
      <Show when={props.mode === "files" && artifacts().length > 0}>
        <p class="chat-contact-panel__eyebrow">Shared and generated</p>
      </Show>
      <div
        class={[
          "chat-contact-artifacts",
          { "is-images": props.mode === "images" },
        ]}
      >
        <For each={artifacts()}>
          {(artifact) => (
            <button
              type="button"
              aria-label={`Open ${artifactName(artifact)}`}
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true })
                viewer.viewArtifact(artifact.id, props.agentId)
              }}
            >
              <Show
                when={props.mode === "images"}
                fallback={<FileText size={18} />}
              >
                <Show
                  when={
                    artifact.previewURL ||
                    artifact.fileURL ||
                    artifact.downloadURL
                  }
                  fallback={<ImageIcon size={20} />}
                >
                  {(url) => (
                    <img src={url()} alt="" loading="lazy" decoding="async" />
                  )}
                </Show>
              </Show>
              <span>
                <strong>{artifactName(artifact)}</strong>
                <Show when={artifactOrigin(artifact)}>
                  {(origin) => <small>{origin()}</small>}
                </Show>
              </span>
            </button>
          )}
        </For>
      </div>
      <Show when={query.hasNextPage}>
        <Button
          variant="outline"
          class="min-h-11"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? "Loading more…" : "Load more resources"}
        </Button>
      </Show>
    </>
  )
}
