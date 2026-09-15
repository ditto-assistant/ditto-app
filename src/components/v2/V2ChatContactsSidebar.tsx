import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  Show,
  Suspense,
  Switch,
  untrack,
} from "solid-js"
import { Key } from "@solid-primitives/keyed"
import {
  FileText,
  Image as ImageIcon,
  Link2,
  MessageCircle,
  Search,
  SlidersHorizontal,
  UserRound,
  X,
} from "lucide-solid"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { useV2ShellNavigation } from "@/components/v2/V2ShellNavigationContext"
import V2ThreadRowMenu from "@/components/v2/V2ThreadRowMenu"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { type Connection, ConnectionListSchema } from "@/api/connectors"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { Session } from "@/api/sessions"
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import { useAgentArtifactsInfinite } from "@/hooks/useAgentArtifacts"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { startNewAgentThread } from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { useThreads, useThreadSearch } from "@/hooks/useThreads"
import { useV2AgentScopedThreads } from "@/hooks/useV2AgentScopedThreads"
import { useV2ProviderScopedThreads } from "@/hooks/useV2ProviderScopedThreads"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import { useV2ChatsSidebarPrefs } from "@/hooks/useV2ChatsSidebarPrefs"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import {
  type V2ChatContact,
  type V2ChatContactConversation,
  type V2ChatContactSection,
} from "@/components/v2/v2ChatContacts"
import { buildV2SidebarHierarchy } from "@/components/v2/v2SidebarHierarchy"
import {
  compareV2Chats,
  mergeVisibleManualOrder,
  moveManualId,
  type V2ChatsSort,
} from "@/components/v2/v2ChatsSidebarPrefs"
import {
  isConnectorFolderOpen,
  loadConnectorFolderPrefs,
  persistConnectorFolderPrefs,
} from "@/lib/connectorFolders"
import { isImageArtifact } from "@/lib/artifactTypes"
import "./V2ChatContactsSidebar.css"

type ContactTab = "chats" | "files" | "links" | "images"

const CONTACT_TABS: ReadonlyArray<{
  id: ContactTab
  label: string
  icon: (props: { size?: number }) => JSX.Element
}> = [
  { id: "chats", label: "Threads", icon: MessageCircle },
  { id: "files", label: "Files", icon: FileText },
  { id: "links", label: "Links", icon: Link2 },
  { id: "images", label: "Images", icon: ImageIcon },
]

const formatActivity = (value: string): string => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "Activity unavailable"
  return `Active ${date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })}`
}

/** A conversation row's second line: "<detail> · Active Sep 5", or the date. */
const conversationSubtitle = (
  conversation: V2ChatContactConversation
): string => {
  const activity = formatActivity(conversation.updatedAt)
  return conversation.detail ? `${conversation.detail} · ${activity}` : activity
}

/** Which tab of the Customize surface owns a contact's configuration. */
const settingsTabForContact = (
  contact: V2ChatContact
): "apps" | "agents" | "preferences" => {
  switch (contact.kind) {
    case "app":
      return "apps"
    case "agent":
    case "router":
    case "connection":
    case "agents":
      return "agents"
    default:
      return "preferences"
  }
}

const isBookmarkArtifact = (artifact: AgentArtifact): boolean =>
  artifact.artifactType === "bookmark"

export default function V2ChatContactsSidebar(props: {
  onNavigate?: () => void
  desktop?: boolean
  detailContactId?: string
  onCloseDetails?: () => void
  hideSearch?: boolean
}) {
  const desktopViewport = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const isDesktop = () => props.desktop ?? desktopViewport()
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
    sidebarAgents,
    sessions,
    threadActivityAt,
  } = useThreads()
  const { isThreadStreaming } = useThreadStreaming()
  // A contact's "Start a new chat" row has no session of its own: it IS Main
  // Ditto, whose stream key is "main".
  const isConversationStreaming = (conversation: {
    id: string | null
  }): boolean => isThreadStreaming(conversation.id ?? "main")
  const isContactStreaming = (contact: V2ChatContact): boolean =>
    contact.conversations.some(isConversationStreaming)
  const surfaces = useSurfaceCoordinator()
  const shellNavigation = useV2ShellNavigation()
  const connectionsQuery = useDittoQuery({
    queryKey: "chat-sidebar-connections",
    url: (userId) => `/api/v5/users/${encodeURIComponent(userId)}/connections`,
    schema: ConnectionListSchema,
    staleTime: 60 * 1000,
  })
  // Snapshot outside render tracking so a connector refetch cannot detach
  // the sidebar's focused controls through its Suspense boundary.
  const [connections, setConnections] = createSignal<Connection[]>([])
  createEffect(() => {
    setConnections(
      connectionsQuery.isPending
        ? []
        : (connectionsQuery.data?.connections ?? [])
    )
  })
  const prefs = useV2ChatsSidebarPrefs()
  const grouped = () => prefs.organize() === "by-agent"
  const [searchQuery, setSearchQuery] = createSignal("")
  const normalizedSearchQuery = createMemo(() => searchQuery().trim())
  const isSearching = createMemo(() => normalizedSearchQuery().length > 0)
  const serverThreadSearch = useThreadSearch(normalizedSearchQuery)
  const displaySessions = createMemo(() =>
    isSearching() ? serverThreadSearch.sessions() : sessions()
  )
  const displayAgents = createMemo(() =>
    isSearching() ? serverThreadSearch.agents() : sidebarAgents()
  )
  const hierarchy = createMemo(() =>
    buildV2SidebarHierarchy(
      displaySessions(),
      connections(),
      threadActivityAt,
      displayAgents()
    )
  )
  const modelContacts = createMemo(() => [
    hierarchy().main,
    ...hierarchy().agentGroups,
    ...hierarchy().connectionGroups,
  ])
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
    const session = sessionById().get(id ?? "main")
    return session ? isThreadUnread(session) : false
  }
  const isContactUnread = (contact: V2ChatContact): boolean =>
    (contact.mainThreadId ? isRowUnread(contact.mainThreadId) : false) ||
    contact.conversations.some((conversation) => isRowUnread(conversation.id))
  /** Main is anchored; each section retains its existing manual-order keys. */
  const anchoredOrder = (sort: V2ChatsSort): V2ChatContact[] => {
    const all = modelContacts()
    if (all.length === 0) return []
    const compare = compareV2Chats(sort, {
      isUnread: (id) => {
        const contact = all.find((candidate) => candidate.id === id)
        return contact ? isContactUnread(contact) : isRowUnread(id)
      },
      manualOrder: prefs.manualOrder("root"),
    })
    return [
      hierarchy().main,
      ...[...hierarchy().agentGroups].sort(compare),
      ...[...hierarchy().connectionGroups].sort(compare),
    ]
  }
  const isSearchResult = (id: string | null): boolean =>
    sessionById().has(id ?? "main") || agentMainSessionById().has(id ?? "main")
  const contacts = createMemo(() =>
    anchoredOrder(prefs.sort()).filter(
      (contact) =>
        !isSearching() ||
        contact.conversations.some((row) => isSearchResult(row.id))
    )
  )
  const recentThreads = createMemo(() =>
    hierarchy()
      .flatThreads.filter((row) => !isSearching() || isSearchResult(row.id))
      .sort(
        compareV2Chats(prefs.sort(), {
          isUnread: isRowUnread,
          manualOrder: prefs.manualOrder("recents"),
        })
      )
  )
  const linkedContacts = (contact: V2ChatContact) =>
    [hierarchy().main, ...hierarchy().agentGroups].filter((candidate) =>
      contact.linkedAgentIds?.includes(candidate.agentId ?? "")
    )
  const agentThreadCounts = createMemo(
    () => new Map(displayAgents().map((agent) => [agent.id, agent.threadCount]))
  )
  /**
   * A row's second line. Chat counts read like a developer inspecting the
   * rail, so the row shows what the contact IS instead: its latest activity.
   * ("1 chat" under every single-thread agent said nothing; the unread dot is
   * the signal that matters.) Streaming takes over the line while a reply is
   * in flight.
   */
  const rowSubtitle = (contact: V2ChatContact): string =>
    formatActivity(contact.updatedAt)
  /**
   * The size a group's default expansion is judged on. The rail pages recent
   * rows, so an agent's loaded threads can be a fraction of what it owns; the
   * authoritative `threadCount` (which includes its main thread) decides
   * instead, including Main's conversations before later pages are loaded.
   */
  const groupSize = (contact: V2ChatContact, loaded: number): number => {
    if (
      (contact.kind !== "agent" && contact.kind !== "ditto") ||
      !contact.agentId
    )
      return loaded
    const total = agentThreadCounts().get(contact.agentId) ?? 0
    return Math.max(loaded, total)
  }
  const threadsFor = (contact: V2ChatContact): V2ChatContactConversation[] => {
    const threads = contact.conversations
    if (!grouped() || threads.length === 0) return []
    const sorted = [...threads].sort(
      compareV2Chats(prefs.sort(), {
        isUnread: isRowUnread,
        manualOrder: prefs.manualOrder(contact.folderKey ?? contact.id),
      })
    )
    const main = sorted.find((thread) => thread.id === contact.mainThreadId)
    return main ? [main, ...sorted.filter((thread) => thread !== main)] : sorted
  }
  const [folderPrefs, setFolderPrefs] = createSignal(loadConnectorFolderPrefs())
  // Shares the V1 sidebar's `agent:<id>` keys and its >8 auto-collapse, so a
  // hundred folded threads under Main Ditto do not bury every other identity,
  // and collapsing an agent in one shell collapses it in the other.
  const isGroupOpen = (contact: V2ChatContact, size: number): boolean =>
    isConnectorFolderOpen(folderPrefs(), contact.folderKey ?? contact.id, size)
  const toggleGroup = (contact: V2ChatContact, size: number): void => {
    const key = contact.folderKey ?? contact.id
    const next = { ...folderPrefs(), [key]: !isGroupOpen(contact, size) }
    setFolderPrefs(next)
    persistConnectorFolderPrefs(next)
  }
  // Manual order starts as whatever is on screen. Seeding it from the settled
  // recency order is what makes "Manual order" feel like a freeze rather than
  // a reshuffle.
  createEffect(() => {
    if (prefs.sort() !== "manual") return
    const flat = !grouped()
    const recentIDs = hierarchy().flatThreads.map((row) => row.id ?? "main")
    if (flat) {
      untrack(() => prefs.seedManualOrder("recents", recentIDs))
      return
    }
    // untrack: the seed writes the same stored order anchoredOrder reads, so a
    // tracked read would re-enter this effect for no reason.
    untrack(() =>
      prefs.seedManualOrder(
        "root",
        anchoredOrder("updated").map((contact) => contact.id)
      )
    )
  })
  const [reorderStatus, setReorderStatus] = createSignal("")
  const [dragId, setDragId] = createSignal<string | null>(null)
  const [dropIndex, setDropIndex] = createSignal<number | null>(null)
  let suppressDragClick = false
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

  const beginDrag = (contact: V2ChatContact, event: PointerEvent): void => {
    suppressDragClick = false
    if (prefs.sort() !== "manual" || contact.kind === "ditto") return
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
        if (index !== -1 && sameSection(contact, contacts()[index]))
          setDropIndex(index)
      })
    }

    const finish = (event: PointerEvent): void => {
      if (armTimer) clearTimeout(armTimer)
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", finish)
      window.removeEventListener("pointercancel", finish)
      const id = dragId()
      const to = dropIndex()
      setDragId(null)
      setDropIndex(null)
      suppressDragClick = armed
      if (event.type === "pointercancel") return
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
  const sameSection = (left: V2ChatContact, right?: V2ChatContact): boolean =>
    !!right &&
    left.kind !== "ditto" &&
    right.kind !== "ditto" &&
    (left.kind === "agent") === (right.kind === "agent")
  const nudgeContact = (contact: V2ChatContact, delta: number): void => {
    const ids = contacts().map((candidate) => candidate.id)
    const from = ids.indexOf(contact.id)
    const to = from + delta
    if (from === -1 || !sameSection(contact, contacts()[to])) return
    prefs.moveInManualOrder("root", ids, contact.id, to)
    setReorderStatus(`${contact.name}, position ${to + 1} of ${ids.length}`)
  }
  const [selectedContactId, setSelectedContactId] = createSignal<string | null>(
    null
  )
  const [selectedTab, setSelectedTab] = createSignal<ContactTab>("chats")
  const selectedContact = createMemo(() =>
    contacts().find(
      (contact) => contact.id === (props.detailContactId ?? selectedContactId())
    )
  )
  const rowRefs = new Map<string, HTMLButtonElement>()

  const openContact = (contact: V2ChatContact): void => {
    if (isDesktop()) {
      setSelectedContactId(contact.id)
      setSelectedTab("chats")
    } else if (!canOpenMainThread(contact)) {
      props.onNavigate?.()
      shellNavigation.openContactDetails?.(contact.id)
      return
    }
    openMainThread(contact)
    if (!isDesktop()) {
      const threadId = contact.mainThreadId ?? contact.conversations[0]?.id
      if (threadId)
        shellNavigation.setContactContext?.({ contactId: contact.id, threadId })
    }
  }

  const closeContact = (): void => {
    if (props.onCloseDetails) {
      props.onCloseDetails()
      return
    }
    const id = selectedContactId()
    setSelectedContactId(null)
    queueMicrotask(() => {
      if (id) rowRefs.get(id)?.focus()
    })
  }

  const openConversation = (
    id: string | null,
    fetchedSession?: Session
  ): void => {
    shellNavigation.setContactContext?.(null)
    if (fetchedSession) registerThreadMetadata(fetchedSession, displayAgents())
    else if (id !== null) {
      const session = sessionById().get(id) ?? agentMainSessionById().get(id)
      if (session) registerThreadMetadata(session, displayAgents())
    }
    if (id === null || id === "main") surfaces.openMainAgent()
    else surfaces.openThread(id)
    props.onNavigate?.()
  }

  const loadOlder = async (kind: "recent" | "pinned") => {
    if (kind === "recent") await fetchNextPage()
    else await fetchNextPinnedPage()
  }

  const canOpenMainThread = (contact: V2ChatContact): boolean =>
    contact.kind === "ditto" ||
    !!contact.agentId ||
    (contact.kind !== "connection" && contact.conversations.length > 0)

  const openLatestConversation = (contact: V2ChatContact): void => {
    const active = contact.conversations.find(
      (conversation) => conversation.id === activeThreadId()
    )
    const id = active?.id ?? contact.conversations[0]?.id
    if (id != null) openConversation(id)
  }

  /**
   * Open the agent's MAIN thread, not merely its latest chat. Main Ditto's
   * main thread is the fixed "main" stream (no row of its own); every other
   * agent has a real main-thread id, and the feed fetches by id — the thread
   * does not need to be in the loaded lanes. Registering the stand-in session
   * first is what lets the row render a title immediately. Apps and Routers
   * have no main thread of their own; their "main" is their latest chat.
   */
  const openMainThread = (contact: V2ChatContact): void => {
    if (!canOpenMainThread(contact)) return
    if (contact.kind === "ditto") {
      openConversation(null)
      return
    }
    if (contact.agentId && contact.kind !== "app") {
      const id = contact.mainThreadId ?? contact.agentId
      const session = sessionById().get(id) ?? agentMainSessionById().get(id)
      if (session) registerThreadMetadata(session, displayAgents())
      if (id === "main") surfaces.openMainAgent()
      else surfaces.openThread(id)
      props.onNavigate?.()
      return
    }
    openLatestConversation(contact)
  }

  const newThread = (contact: V2ChatContact): void => {
    if (!contact.agentId) return
    surfaces.openNewChat()
    startNewAgentThread({ agentId: contact.agentId, agentName: contact.name })
    props.onNavigate?.()
  }

  return (
    <section class="v2-chat-contacts" aria-label="Chats">
      <Show
        when={selectedContact()}
        fallback={
          <nav class="v2-chat-contacts__directory" aria-label="Chat contacts">
            <Show when={!props.hideSearch}>
              <div class="v2-chat-contacts__tools">
                <label class="sr-only" for="v2-chat-contacts-search">
                  Search chats
                </label>
                <div class="v2-chat-contacts__search">
                  <Search size={16} aria-hidden="true" />
                  <input
                    id="v2-chat-contacts-search"
                    type="search"
                    value={searchQuery()}
                    placeholder="Search chats"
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
                      <X size={15} />
                    </button>
                  </Show>
                </div>
              </div>
            </Show>
            <Show when={isPending()}>
              <div class="v2-chat-contacts__state" role="status">
                Loading chat contacts…
              </div>
            </Show>
            <Show
              when={
                isSearching() &&
                !serverThreadSearch.isFetching() &&
                contacts().length === 0
              }
            >
              <div class="v2-chat-contacts__state">
                No chats found for "{normalizedSearchQuery()}".
              </div>
            </Show>
            <Show when={isError() && contacts().length === 1}>
              <div class="v2-chat-contacts__state">
                Some chat contacts could not be loaded.
              </div>
            </Show>
            <Show
              when={grouped()}
              fallback={
                <ConversationList
                  conversations={recentThreads()}
                  onMove={
                    prefs.sort() === "manual"
                      ? (id, delta) => {
                          const ids = recentThreads().map(
                            (row) => row.id ?? "main"
                          )
                          const next = mergeVisibleManualOrder(
                            prefs.manualOrder("recents"),
                            moveManualId(ids, id, ids.indexOf(id) + delta)
                          )
                          // The visible move is already applied; persist the
                          // merged order without shifting its hidden slots.
                          prefs.moveInManualOrder(
                            "recents",
                            next,
                            id,
                            next.indexOf(id)
                          )
                        }
                      : undefined
                  }
                  activeThreadId={activeThreadId()}
                  isStreaming={isConversationStreaming}
                  isUnread={isRowUnread}
                  onOpen={openConversation}
                  sourcesOnly
                  sessionFor={(id) => sessionById().get(id ?? "main")}
                />
              }
            >
              <For each={contacts()}>
                {(contact, index) => {
                  const threads = () => threadsFor(contact)
                  const isActive = () =>
                    contact.conversations.some(
                      (conversation) => conversation.id === activeThreadId()
                    )
                  // Folder keys carry colons ("agent:main"), which are legal in
                  // an HTML id but need escaping in a CSS selector — so keep the
                  // id itself selector-safe.
                  const listId = () =>
                    `v2-chat-agent-threads-${(
                      contact.folderKey ?? contact.id
                    ).replace(/[^a-zA-Z0-9_-]/g, "-")}`
                  const open = () =>
                    isGroupOpen(contact, groupSize(contact, threads().length))
                  const row = (
                    <button
                      ref={(element) => rowRefs.set(contact.id, element)}
                      type="button"
                      class="v2-chat-contact-row"
                      classList={{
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
                        "is-reorderable":
                          prefs.sort() === "manual" && contact.kind !== "ditto",
                      }}
                      aria-label={`Open ${contact.name}`}
                      aria-current={isActive() ? "page" : undefined}
                      data-chat-contact-kind={contact.kind}
                      data-chat-row-id={contact.id}
                      onClick={(event) => {
                        // A drag ends on pointerup; don't also open the contact.
                        if (suppressDragClick) {
                          suppressDragClick = false
                          event.preventDefault()
                          return
                        }
                        if (dragId() !== null) return
                        openContact(contact)
                      }}
                      onPointerDown={(event) => beginDrag(contact, event)}
                      onKeyDown={(event) => {
                        suppressDragClick = false
                        // Manual mode only: elsewhere the order is derived and
                        // nudging it would be a lie.
                        if (prefs.sort() !== "manual" || !event.altKey) return
                        if (event.key === "ArrowUp") {
                          event.preventDefault()
                          nudgeContact(contact, -1)
                        } else if (event.key === "ArrowDown") {
                          event.preventDefault()
                          nudgeContact(contact, 1)
                        }
                      }}
                    >
                      <ContactMark contact={contact} />
                      <span class="v2-chat-contact-row__copy">
                        <strong>{contact.name}</strong>
                        <StreamingSubtitle
                          streaming={isContactStreaming(contact)}
                          text={rowSubtitle(contact)}
                        />
                        <ConnectionBadges contact={contact} />
                      </span>
                      <span class="v2-chat-contact-row__end">
                        <Show when={isContactUnread(contact)}>
                          <span
                            class="v2-chat-contact-row__unread"
                            aria-hidden="true"
                          />
                        </Show>
                        <Show when={threads().length === 0}>
                          <V2Icon name="forward" />
                        </Show>
                      </span>
                    </button>
                  )
                  const section = () =>
                    contact.kind === "agent"
                      ? "Agents"
                      : contact.kind === "ditto"
                        ? ""
                        : "Connections"
                  const previousSection = () => {
                    const previous = contacts()[index() - 1]
                    return previous?.kind === "agent"
                      ? "Agents"
                      : previous?.kind === "ditto"
                        ? ""
                        : "Connections"
                  }
                  return (
                    <>
                      <Show when={section() && section() !== previousSection()}>
                        <h3 class="v2-chat-contacts__section-title">
                          {section()}
                        </h3>
                      </Show>
                      <Show when={threads().length > 0} fallback={row}>
                        <div
                          class="v2-chat-contact-group"
                          data-chat-contact-kind={contact.kind}
                        >
                          <div class="v2-chat-contact-group__head">
                            {row}
                            {/* Keep the right chevron separate from the row:
                            it expands threads while the name opens the contact. */}
                            <button
                              type="button"
                              class="v2-chat-contact-group__toggle"
                              classList={{ "is-open": open() }}
                              aria-expanded={open()}
                              aria-controls={listId()}
                              aria-label={`${contact.name} threads`}
                              onClick={() =>
                                toggleGroup(
                                  contact,
                                  groupSize(contact, threads().length)
                                )
                              }
                            >
                              <V2Icon name="forward" />
                            </button>
                            {/* Aim the composer at this agent. No thread exists
                            until the first message is sent — usePendingAgentThread
                            holds the target, and NewChat/SendMessage already
                            consume it. Retiring the legacy sidebar left
                            startNewAgentThread with no caller, which is why
                            every new chat landed on the Main agent. */}
                            <Show when={contact.agentId}>
                              {(agentId) => (
                                <button
                                  type="button"
                                  class="v2-chat-contact-group__new"
                                  aria-label={`New thread in ${contact.name}`}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    newThread({
                                      ...contact,
                                      agentId: agentId(),
                                    })
                                  }}
                                >
                                  <V2Icon name="edit" />
                                </button>
                              )}
                            </Show>
                          </div>
                          <Show when={open()}>
                            <div
                              id={listId()}
                              class="v2-chat-contact-group__threads"
                            >
                              <ConversationList
                                containerClass="v2-chat-contact-group__list"
                                conversations={threads()}
                                activeThreadId={activeThreadId()}
                                isStreaming={isConversationStreaming}
                                isUnread={isRowUnread}
                                onOpen={openConversation}
                                sessionFor={(id) =>
                                  sessionById().get(id ?? "main")
                                }
                              />
                            </div>
                          </Show>
                        </div>
                      </Show>
                    </>
                  )
                }}
              </For>
            </Show>
            <Show when={isSearching()}>
              <InfiniteListSentinel
                class="v2-chat-contacts__sentinel"
                hasMore={() => serverThreadSearch.hasNextPage()}
                isFetching={() => serverThreadSearch.isFetching()}
                fetchNext={() => void serverThreadSearch.fetchNextPage()}
                label="search results"
                quiet
              />
            </Show>
            <Show when={!isSearching()}>
              {/* Recent and pinned are separate lanes with separate cursors.
                  Both controls stay reachable, but only recent AUTO-loads
                  while it has pages: two armed sentinels would both fire on
                  the same scroll to the bottom. maxAutoPages={0} leaves the
                  pinned button working, just never self-arming. The top-level
                  directory loads older pages on scroll, so the buttons stay
                  operable but out of sight (quiet). */}
              <InfiniteListSentinel
                class="v2-chat-contacts__sentinel"
                hasMore={hasNextPage}
                isFetching={isFetchingNextPage}
                fetchNext={() => void loadOlder("recent")}
                label="chats"
                quiet
              />
              <InfiniteListSentinel
                class="v2-chat-contacts__sentinel"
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
          <div class="v2-chat-contact-detail">
            <header class="v2-chat-contact-detail__topbar">
              <button
                type="button"
                class="v2-chat-contact-detail__back"
                aria-label={
                  props.onCloseDetails
                    ? "Close contact details"
                    : "Back to chat contacts"
                }
                onClick={closeContact}
              >
                <V2Icon name={props.onCloseDetails ? "close" : "back"} />
                <span>{props.onCloseDetails ? "Close" : "Chats"}</span>
              </button>
            </header>

            <section
              class="v2-chat-contact-profile"
              aria-label={`${contact().name} details`}
            >
              <ContactMark contact={contact()} large />
              <div class="v2-chat-contact-profile__identity">
                <h2>{contact().name}</h2>
                <p>{formatActivity(contact().updatedAt)}</p>
                <ConnectionBadges contact={contact()} />
              </div>
              <div class="v2-chat-contact-profile__actions">
                <Show when={canOpenMainThread(contact())}>
                  <button
                    type="button"
                    onClick={() => openMainThread(contact())}
                  >
                    <MessageCircle size={18} />
                    <span>Main Thread</span>
                  </button>
                </Show>
                <Show when={contact().agentId}>
                  <button type="button" onClick={() => newThread(contact())}>
                    <V2Icon name="chat-plus" size={18} />
                    <span>New thread</span>
                  </button>
                </Show>
                <button
                  type="button"
                  onClick={() => {
                    surfaces.openSettings(settingsTabForContact(contact()))
                    props.onNavigate?.()
                  }}
                >
                  <SlidersHorizontal size={18} />
                  <span>Customize</span>
                </button>
              </div>
            </section>

            <Show when={linkedContacts(contact()).length > 0}>
              <section
                class="v2-chat-contact-linked-agents"
                aria-label="Linked agents"
              >
                <h3>Linked agents</h3>
                <For each={linkedContacts(contact())}>
                  {(agent) => (
                    <button type="button" onClick={() => openContact(agent)}>
                      <ContactMark contact={agent} />
                      <span>{agent.name}</span>
                      <V2Icon name="forward" />
                    </button>
                  )}
                </For>
              </section>
            </Show>

            <div
              class="v2-chat-contact-tabs"
              role="tablist"
              aria-label={`${contact().name} resources`}
            >
              <For each={CONTACT_TABS}>
                {(tab) => (
                  <button
                    type="button"
                    role="tab"
                    id={`v2-chat-contact-tab-${tab.id}`}
                    aria-controls={`v2-chat-contact-panel-${tab.id}`}
                    aria-selected={selectedTab() === tab.id}
                    tabindex={selectedTab() === tab.id ? 0 : -1}
                    classList={{ "is-active": selectedTab() === tab.id }}
                    onClick={() => setSelectedTab(tab.id)}
                    onKeyDown={(event) => {
                      const index = CONTACT_TABS.findIndex(
                        (item) => item.id === tab.id
                      )
                      const next =
                        event.key === "ArrowRight"
                          ? (index + 1) % CONTACT_TABS.length
                          : event.key === "ArrowLeft"
                            ? (index + CONTACT_TABS.length - 1) %
                              CONTACT_TABS.length
                            : event.key === "Home"
                              ? 0
                              : event.key === "End"
                                ? CONTACT_TABS.length - 1
                                : null
                      if (next === null) return
                      event.preventDefault()
                      setSelectedTab(CONTACT_TABS[next].id)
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
              id={`v2-chat-contact-panel-${selectedTab()}`}
              class="v2-chat-contact-panel"
              role="tabpanel"
              aria-labelledby={`v2-chat-contact-tab-${selectedTab()}`}
            >
              <Switch>
                <Match when={selectedTab() === "chats"}>
                  {/* A chat app, a Router, or Main Ditto gets its OWN lane:
                      the server pages and searches that one scope, so a
                      contact that was never in a loaded sidebar page is still
                      reachable here (Main Ditto's scope is provider "ditto" —
                      the server's lane for plain chat threads). A named agent
                      gets its agent-scoped thread lane. Only kinds with
                      neither list what the directory already holds. */}
                  <Show
                    when={
                      contact().kind === "app" ||
                      contact().kind === "router" ||
                      contact().kind === "ditto" ||
                      contact().kind === "agent"
                    }
                    fallback={
                      <Show
                        when={contact().sections}
                        fallback={
                          <ConversationList
                            conversations={contact().conversations}
                            activeThreadId={activeThreadId()}
                            isStreaming={isConversationStreaming}
                            isUnread={isRowUnread}
                            onOpen={openConversation}
                            sessionFor={(id) => sessionById().get(id ?? "main")}
                          />
                        }
                      >
                        {(sections) => (
                          <For each={sections()}>
                            {(section: V2ChatContactSection) => (
                              <section
                                class="v2-chat-contact-section"
                                aria-label={section.label || undefined}
                              >
                                <Show when={section.label}>
                                  <p class="v2-chat-contact-panel__eyebrow">
                                    {section.label}
                                  </p>
                                </Show>
                                <ConversationList
                                  conversations={section.conversations}
                                  activeThreadId={activeThreadId()}
                                  isStreaming={isConversationStreaming}
                                  isUnread={isRowUnread}
                                  onOpen={openConversation}
                                  sessionFor={(id) =>
                                    sessionById().get(id ?? "main")
                                  }
                                />
                              </section>
                            )}
                          </For>
                        )}
                      </Show>
                    }
                  >
                    <ScopedChatsPanel
                      contact={contact()}
                      activeThreadId={activeThreadId()}
                      isStreaming={isConversationStreaming}
                      isUnread={isRowUnread}
                      isSessionUnread={isThreadUnread}
                      loadedSessions={displaySessions()}
                      onOpen={openConversation}
                    />
                  </Show>
                </Match>
                <Match when={selectedTab() === "links"}>
                  <Show
                    when={contact().resourceAgentId}
                    fallback={
                      <ContactEmptyState
                        icon={<Link2 size={20} />}
                        title="No linked resource scope"
                        detail="Open an agent to browse its saved links."
                      />
                    }
                  >
                    {(agentId) => (
                      <Suspense
                        fallback={
                          <div class="v2-chat-contacts__state">
                            Loading links…
                          </div>
                        }
                      >
                        <ContactArtifacts agentId={agentId()} mode="links" />
                      </Suspense>
                    )}
                  </Show>
                </Match>
                <Match when={selectedTab() === "files"}>
                  <Show
                    when={contact().resourceAgentId}
                    fallback={
                      <ContactEmptyState
                        icon={<FileText size={20} />}
                        title="Files aren’t linked yet"
                        detail="This chat does not expose a verified agent resource scope."
                      />
                    }
                  >
                    {(agentId) => (
                      <Suspense
                        fallback={
                          <div class="v2-chat-contacts__state">
                            Loading files…
                          </div>
                        }
                      >
                        <ContactArtifacts agentId={agentId()} mode="files" />
                      </Suspense>
                    )}
                  </Show>
                </Match>
                <Match when={selectedTab() === "images"}>
                  <Show
                    when={contact().resourceAgentId}
                    fallback={
                      <ContactEmptyState
                        icon={<ImageIcon size={20} />}
                        title="Images aren’t linked yet"
                        detail="This chat does not expose a verified agent resource scope."
                      />
                    }
                  >
                    {(agentId) => (
                      <Suspense
                        fallback={
                          <div class="v2-chat-contacts__state">
                            Loading images…
                          </div>
                        }
                      >
                        <ContactArtifacts agentId={agentId()} mode="images" />
                      </Suspense>
                    )}
                  </Show>
                </Match>
              </Switch>
            </section>
          </div>
        )}
      </Show>
    </section>
  )
}

/**
 * One chat app's, one Router's, Main Ditto's, or one named agent's own screen.
 *
 * The list, the search and the pagination are all SERVER-scoped to this one
 * contact. That is the difference that matters: filtering the rows the
 * directory happens to have loaded can only ever surface conversations from
 * the first page or two, so an old contact in a busy account would be
 * invisible no matter what the user typed. Apps/Routers/Main Ditto page
 * through the bounded sidebar endpoint (provider/router scope); a named agent
 * reads its agent thread list, which has no cursor, so search filters the
 * returned threads client-side.
 */
function ScopedChatsPanel(props: {
  contact: V2ChatContact
  activeThreadId: string | null
  isStreaming: (conversation: { id: string | null }) => boolean
  isUnread: (id: string | null) => boolean
  isSessionUnread: (session: Session) => boolean
  loadedSessions: readonly Session[]
  onOpen: (id: string | null, session?: Session) => void
}) {
  const [search, setSearch] = createSignal("")
  const isAgentLane = () => props.contact.kind === "agent"
  const mainThreadId = () => props.contact.mainThreadId ?? "main"
  const fallbackSessions = createMemo(() => {
    const ids = new Set(
      props.contact.conversations.map(
        (conversation) => conversation.id ?? mainThreadId()
      )
    )
    return props.loadedSessions.filter((session) => ids.has(session.id))
  })
  const agentThreads = useV2AgentScopedThreads({
    agentId: () => (isAgentLane() ? (props.contact.agentId ?? "") : ""),
    search,
    fallbackSessions,
    enabled: isAgentLane,
  })
  const lane = useV2ProviderScopedThreads({
    provider: () =>
      props.contact.kind === "app"
        ? (props.contact.provider ?? "")
        : props.contact.kind === "ditto"
          ? "ditto"
          : "",
    router: () =>
      props.contact.kind === "router" ? (props.contact.routerId ?? "") : "",
    search,
    fallbackSessions,
    enabled: () => !isAgentLane(),
  })
  const searching = () => search().trim().length > 0
  const laneSessions = () =>
    isAgentLane() ? agentThreads.sessions() : lane.sessions()
  const laneSessionById = createMemo(
    () => new Map(laneSessions().map((session) => [session.id, session]))
  )

  const conversations = createMemo((): V2ChatContactConversation[] => {
    const rows = laneSessions().map((session) => ({
      // Preserve Main's Stage 1 shortcut/openMainAgent behavior when its
      // actual Session is returned by the scoped endpoint.
      id:
        props.contact.kind === "ditto" && session.id === mainThreadId()
          ? null
          : session.id,
      title: session.title || "Untitled chat",
      status: session.status,
      updatedAt: session.updatedAt,
    }))
    if (searching()) return rows
    // Hooks merge real loaded sessions with server pages. Preserve only the
    // remaining directory stand-ins here, including Stage 1's Main shortcut.
    const ids = new Set(rows.map((row) => row.id ?? mainThreadId()))
    const loadedIds = new Set(fallbackSessions().map((session) => session.id))
    const merged = [
      ...rows,
      ...props.contact.conversations.filter((conversation) => {
        const id = conversation.id ?? mainThreadId()
        return !ids.has(id) && !loadedIds.has(id)
      }),
    ]
    const main = merged.find((row) => (row.id ?? "main") === mainThreadId())
    return main ? [main, ...merged.filter((row) => row !== main)] : merged
  })

  const laneBusy = () =>
    isAgentLane() ? agentThreads.isPending() : lane.isPending()
  const laneFetching = () =>
    isAgentLane() ? agentThreads.isFetching() : lane.isFetching()
  const laneFailed = () =>
    isAgentLane() ? agentThreads.isError() : lane.isError()

  const emptyMessage = () =>
    searching()
      ? `No chats in ${props.contact.name} match "${search().trim()}".`
      : `No chats in ${props.contact.name} yet.`

  return (
    <div class="v2-chat-contact-scoped">
      <div class="v2-chat-contacts__search">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          value={search()}
          placeholder={`Search ${props.contact.name}`}
          aria-label={`Search ${props.contact.name}`}
          onInput={(event) => setSearch(event.currentTarget.value)}
        />
        <Show when={search().trim()}>
          <button
            type="button"
            aria-label={`Clear ${props.contact.name} search`}
            onClick={() => setSearch("")}
          >
            <X size={15} />
          </button>
        </Show>
      </div>

      <Show when={laneBusy() && conversations().length === 0}>
        <div class="v2-chat-contacts__state" role="status">
          Loading {props.contact.name} chats…
        </div>
      </Show>
      <Show when={laneFailed() && conversations().length === 0}>
        <div class="v2-chat-contacts__state">
          {props.contact.name} chats could not be loaded.
        </div>
      </Show>
      <Show
        when={
          conversations().length === 0 &&
          !laneFetching() &&
          !laneBusy() &&
          !laneFailed()
        }
      >
        <div class="v2-chat-contacts__state">{emptyMessage()}</div>
      </Show>

      <ConversationList
        conversations={conversations()}
        activeThreadId={props.activeThreadId}
        sessionFor={(id) => laneSessionById().get(id ?? mainThreadId())}
        isStreaming={props.isStreaming}
        isUnread={(id) => {
          const session = laneSessionById().get(id ?? mainThreadId())
          return session ? props.isSessionUnread(session) : props.isUnread(id)
        }}
        onOpen={(id) =>
          props.onOpen(id, laneSessionById().get(id ?? mainThreadId()))
        }
      />
      <Show when={isAgentLane() && agentThreads.isCapped()}>
        <p class="v2-chat-contact-scoped__limit">
          Showing the latest 200 threads returned for this agent. Older loaded
          chats remain available.
        </p>
      </Show>

      {/* The agent lane has no cursor (single bounded response), so only the
          server-paged lanes render a load-more sentinel. */}
      <Show when={!isAgentLane()}>
        <InfiniteListSentinel
          class="v2-chat-contacts__sentinel"
          hasMore={lane.hasNextPage}
          isFetching={lane.isFetching}
          isError={lane.isError}
          fetchNext={() => void lane.fetchNextPage()}
          label={`${props.contact.name} chats`}
          quiet
        />
      </Show>
    </div>
  )
}

function ConversationList(props: {
  conversations: V2ChatContactConversation[]
  activeThreadId: string | null
  isStreaming: (conversation: { id: string | null }) => boolean
  isUnread: (id: string | null) => boolean
  onOpen: (id: string | null) => void
  /**
   * Defaults to the detail panel's class. The inline agent lists pass their
   * own so `.v2-chat-contact-conversations .v2-chat-conversation-button` keeps meaning "a row in
   * the open contact", which is what the simulator harness counts.
   */
  containerClass?: string
  sourcesOnly?: boolean
  onMove?: (id: string, delta: number) => void
  sessionFor?: (id: string | null) => Session | undefined
}) {
  return (
    <div class={props.containerClass ?? "v2-chat-contact-conversations"}>
      <Key
        each={props.conversations}
        by={(conversation) => conversation.id ?? "main"}
      >
        {(conversation) => (
          <div
            class="v2-thread-row-wrap v2-chat-conversation-row"
            classList={{ "has-menu": !!props.sessionFor?.(conversation().id) }}
          >
            <button
              type="button"
              class="v2-chat-conversation-button"
              aria-label={`${conversation().title}, ${props.isStreaming(conversation()) ? "Streaming" : props.sourcesOnly ? (conversation().detail ?? "Main Ditto") : conversationSubtitle(conversation())}${props.isUnread(conversation().id) ? ", Unread" : ""}`}
              classList={{
                "is-active":
                  (conversation().id ?? "main") ===
                  (props.activeThreadId ?? "main"),
                "is-streaming": props.isStreaming(conversation()),
              }}
              onClick={() => props.onOpen(conversation().id)}
            >
              <MessageCircle size={17} />
              <span>
                <strong>{conversation().title}</strong>
                <StreamingSubtitle
                  streaming={props.isStreaming(conversation())}
                  text={
                    props.sourcesOnly
                      ? (conversation().detail ?? "Main Ditto")
                      : conversationSubtitle(conversation())
                  }
                />
              </span>
              <Show when={props.isUnread(conversation().id)}>
                <span class="v2-chat-contact-row__unread" aria-hidden="true" />
              </Show>
            </button>
            <Show when={props.onMove}>
              <span class="v2-chat-conversation-reorder">
                <button
                  type="button"
                  aria-label={`Move ${conversation().title} up`}
                  disabled={props.conversations[0]?.id === conversation().id}
                  onClick={() =>
                    props.onMove?.(conversation().id ?? "main", -1)
                  }
                >
                  <V2Icon name="back" />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${conversation().title} down`}
                  disabled={
                    props.conversations.at(-1)?.id === conversation().id
                  }
                  onClick={() => props.onMove?.(conversation().id ?? "main", 1)}
                >
                  <V2Icon name="forward" />
                </button>
              </span>
            </Show>
            <Show when={props.sessionFor?.(conversation().id)}>
              {(session) => <V2ThreadRowMenu session={session()} />}
            </Show>
          </div>
        )}
      </Key>
    </div>
  )
}

/** The row's second line: "Streaming" while a reply is in flight, else `text`. */
function StreamingSubtitle(props: { streaming: boolean; text: string }) {
  return (
    <small classList={{ "is-streaming": props.streaming }}>
      <Show when={props.streaming} fallback={props.text}>
        <span class="v2-streaming-dot" aria-hidden="true" />
        Streaming
      </Show>
    </small>
  )
}

function ConnectionBadges(props: { contact: V2ChatContact }) {
  const badges = () => [
    ...new Set(
      (props.contact.connections ?? []).map((connection) => {
        if (connection.kind === "inference_endpoint") return "Router"
        if (connection.kind === "cli") return "CLI"
        if (connection.kind.startsWith("mcp")) return "MCP"
        return connection.name || "Connection"
      })
    ),
  ]
  return (
    <Show when={badges().length > 0}>
      <span class="v2-contact-connection-badges" aria-label="Connected through">
        <For each={badges()}>{(label) => <span>{label}</span>}</For>
      </span>
    </Show>
  )
}

function ContactMark(props: { contact: V2ChatContact; large?: boolean }) {
  return (
    <span
      class="v2-chat-contact-mark"
      classList={{ "is-large": props.large }}
      aria-hidden="true"
    >
      <Switch fallback={<UserRound size={props.large ? 28 : 20} />}>
        <Match when={props.contact.kind === "ditto"}>
          <V2Glyph size={props.large ? 36 : 24} />
        </Match>
        <Match when={props.contact.kind === "app"}>
          <ConnectorLogo
            logoKey={props.contact.logoKey || props.contact.provider || ""}
            size={props.large ? 32 : 22}
          />
        </Match>
        {/* Neither consolidated kind is a person: a Router gets the code glyph
            (coding harnesses stream through it), external agents the plug —
            the same marks the mobile directory uses. */}
        <Match when={props.contact.kind === "router"}>
          <V2Icon name="code-mode" size={props.large ? 30 : 20} />
        </Match>
        <Match
          when={
            props.contact.kind === "agents" ||
            props.contact.kind === "connection"
          }
        >
          <V2Icon name="plug" size={props.large ? 30 : 20} />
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
    <div class="v2-chat-contact-empty">
      <span aria-hidden="true">{props.icon}</span>
      <strong>{props.title}</strong>
      <p>{props.detail}</p>
    </div>
  )
}

function ContactArtifacts(props: {
  agentId: string
  mode: "files" | "images" | "links"
}) {
  const query = useAgentArtifactsInfinite(
    () => props.agentId,
    () => ({}),
    () => 50
  )
  const viewer = useArtifactViewer()
  const artifacts = createMemo(() => {
    if (query.isPending) return []
    const items = query.data?.pages.flatMap((page) => page.items) ?? []
    return props.mode === "images"
      ? items.filter((artifact) => isImageArtifact(artifact))
      : props.mode === "links"
        ? items.filter(isBookmarkArtifact)
        : items.filter(
            (artifact) =>
              !isImageArtifact(artifact) && !isBookmarkArtifact(artifact)
          )
  })

  return (
    <>
      <Show when={query.isPending}>
        <div class="v2-chat-contacts__state" role="status">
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
          title={`${props.mode === "images" ? "Images" : props.mode === "links" ? "Links" : "Files"} could not be loaded`}
          detail="Try again after the agent connection is available."
        />
      </Show>
      <Show
        when={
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
              : props.mode === "links"
                ? "Saved links will appear here."
                : "Shared and generated files will appear here."
          }
        />
      </Show>
      <div
        class="v2-chat-contact-artifacts"
        classList={{ "is-images": props.mode === "images" }}
      >
        <For each={artifacts()}>
          {(artifact) => (
            <button
              type="button"
              aria-label={`Open ${artifact.title || artifact.path}`}
              onClick={() => viewer.viewArtifact(artifact.id, props.agentId)}
            >
              <Show
                when={props.mode === "images"}
                fallback={
                  props.mode === "links" ? (
                    <Link2 size={18} />
                  ) : (
                    <FileText size={18} />
                  )
                }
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
                <strong>{artifact.title || artifact.path}</strong>
                <small>{artifact.path}</small>
              </span>
            </button>
          )}
        </For>
      </div>
      <Show when={query.hasNextPage}>
        <button
          type="button"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? "Loading more…" : "Load more resources"}
        </button>
      </Show>
    </>
  )
}
