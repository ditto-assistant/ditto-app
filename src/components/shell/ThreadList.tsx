import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import type { ChatAgent } from "@/api/chatAgents"
import { isSearchCardSession, type Session } from "@/api/sessions"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import { BrandIcon, Glyph } from "@/components/shell/Brand"
import CreateControl from "@/components/shell/CreateSheet"
import ThreadRowMenu from "@/components/shell/ThreadRowMenu"
import { isDittoCodeSession, withoutDittoCode } from "./dittoCodeFilter"
import { TelegramAvatar } from "./TelegramAvatar"
import { useThreads, useThreadSearch } from "@/hooks/useThreads"
import { msg, type TranslateFn, useT } from "@/i18n"
import { useThinkingLabel } from "@/hooks/useThinkingAgentName"
import { ThreadTitle } from "@/components/shell/ThreadTitle"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import {
  groupConnectorSessions,
  isConnectorFolderOpen,
  loadChatAppsOpen,
  loadConnectorFolderPrefs,
  loadExternalAgentsOpen,
  persistChatAppsOpen,
  persistConnectorFolderPrefs,
  persistExternalAgentsOpen,
  ungroupedConnectorSessions,
} from "@/lib/connectorFolders"
import { disambiguateConnectorTitles } from "@/lib/connectorThreadTitles"
import {
  isChatSidebarConnectorProvider,
  normalizeChatSidebarProvider,
} from "@/lib/chatSidebarProviders"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  keyboardShortcut,
  shortcutAriaKeyShortcuts,
  shortcutDisplayParts,
} from "@/lib/keyboardShortcuts"
import { getPlatformInfo } from "@/lib/platform"
import type { JSX } from "@solidjs/web"

export default function ThreadList(props: {
  onNavigate?: () => void
  /**
   * Mobile renders this directory as the Chats surface itself, with no sidebar
   * in sight, so it carries its own Create button. The desktop sidebar exposes
   * New chat instead, while other creation remains with the owning surface.
   */
  showCreate?: boolean
}) {
  const t = useT()
  const {
    activeThreadId,
    unreadCount,
    sidebarCounts,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
    hasPinnedNextPage,
    fetchNextPinnedPage,
    isFetchingPinnedNextPage,
    hasUnreadNextPage,
    fetchNextUnreadPage,
    isFetchingUnreadNextPage,
    isError,
    isPending,
    isThreadUnread,
    registerThreadMetadata,
    sessions,
    unreadSessions: sidebarUnreadSessions,
  } = useThreads()
  const surfaces = useSurfaceCoordinator()
  // Which chats have a reply in flight right now (local send or background
  // stream) — the row says "<agent> is thinking…" and its mark breathes.
  const { isThreadStreaming } = useThreadStreaming()
  const thinkingLabel = useThinkingLabel()
  const streamingCount = (items: Session[]): number =>
    items.filter((session) => isThreadStreaming(session.id)).length
  const mainStreaming = (): boolean => isThreadStreaming("main")
  const { isMac } = getPlatformInfo()
  const searchInputId = createUniqueId()
  let searchInputRef: HTMLInputElement | undefined
  const [searchQuery, setSearchQuery] = createSignal("")
  const [filter, setFilter] = createSignal<"all" | "unread">("all")
  const normalizedSearchQuery = createMemo(() =>
    searchQuery().trim().toLocaleLowerCase()
  )
  const isSearching = createMemo(() => normalizedSearchQuery().length > 0)
  const serverThreadSearch = useThreadSearch(() => searchQuery())
  const searchShortcutParts = () =>
    shortcutDisplayParts(keyboardShortcut("search-chats"), isMac)
  const directorySessions = createMemo(() =>
    sessions().filter((session) => !isSearchCardSession(session))
  )
  // Retain the raw registry for authoritative Code-agent classification while
  // keeping every rendered Chats lane free of task-owned threads.
  const chatDirectorySessions = createMemo(
    () =>
      withoutDittoCode(directorySessions(), [], directorySessions()).sessions
  )
  const mainSession = createMemo(() =>
    chatDirectorySessions().find((session) => session.id === "main")
  )
  const visibleSessions = createMemo(() =>
    sortSessionsForDirectory(
      chatDirectorySessions().filter(
        (session) => session.id !== "main" && session.type !== "external"
      ),
      isThreadUnread
    )
  )
  const externalSessions = createMemo(() =>
    sortSessionsForDirectory(
      chatDirectorySessions().filter(
        (session) => session.id !== "main" && session.type === "external"
      ),
      isThreadUnread
    )
  )
  // Connector-backed threads (metadata.provider set — Telegram, Slack, …)
  // fold into one section per service; sources with no connector origin keep
  // the loose chip row below.
  const connectorFolders = createMemo(() =>
    groupConnectorSessions(externalSessions())
  )
  // External agents (claude.ai, Cursor, an MCP client — one thread per source)
  // carry no connector origin, so they get their own collapsible section of
  // ordinary rows, folded the same way a connector is.
  const externalAgents = createMemo(() =>
    sortSessionsForDirectory(
      ungroupedConnectorSessions(externalSessions()),
      isThreadUnread
    )
  )
  // Two conversations inside one connector folder can carry the same name (a
  // group and a channel both called "Ditto Board"), and every DM whose contact
  // never resolved falls back to one placeholder — identical rows over
  // different histories. Derived per render; the sessions themselves are never
  // touched. Unique titles come back unchanged.
  const connectorTitles = createMemo(() =>
    disambiguateConnectorTitles(externalSessions())
  )
  const unreadSessions = createMemo(() =>
    sortSessionsByRecency(
      withoutDittoCode(
        sidebarUnreadSessions(),
        [],
        directorySessions()
      ).sessions.filter((session) => !isSearchCardSession(session))
    )
  )
  const searchResults = createMemo(() => {
    const query = normalizedSearchQuery()
    if (!query) return []
    const { sessions, agents } = withoutDittoCode(
      serverThreadSearch.sessions(),
      serverThreadSearch.agents(),
      directorySessions()
    )
    const source = [...sessions, ...standaloneAgentSessions(sessions, agents)]
    return sortSessionsForDirectory(
      dedupeSessions(source).filter(
        (session) =>
          !isSearchCardSession(session) &&
          !isDittoCodeSession(session) &&
          (filter() === "all" || isThreadUnread(session))
      ),
      isThreadUnread
    )
  })
  // Sessions arrive newest-first, but sort defensively: the collapsed header
  // is only useful if it names the source that actually synced last.
  const latestExternalAgent = createMemo(() =>
    externalAgents().reduce<Session | undefined>(
      (latest, session) =>
        !latest || session.updatedAt > latest.updatedAt ? session : latest,
      undefined
    )
  )
  const [externalOpen, setExternalOpen] = createSignal(loadExternalAgentsOpen())
  const [chatAppsOpen, setChatAppsOpen] = createSignal(loadChatAppsOpen())
  // The server reports Ditto chats and inference-endpoint threads as providers
  // too; neither belongs in the Chat apps total.
  const connectorProviderCounts = () =>
    sidebarCounts()?.providers.filter((row) =>
      isChatSidebarConnectorProvider(row.provider)
    )
  const connectorThreadCount = createMemo(
    () =>
      connectorProviderCounts()?.reduce((sum, row) => sum + row.total, 0) ??
      connectorFolders().reduce(
        (total, folder) => total + folder.sessions.length,
        0
      )
  )
  const connectorUnreadCount = createMemo(
    () =>
      connectorProviderCounts()?.reduce(
        (sum, row) => sum + (row.unread ?? 0),
        0
      ) ??
      externalSessions().filter(
        (session) => session.metadata?.provider && isThreadUnread(session)
      ).length
  )
  const externalAgentUnreadCount = createMemo(
    () => externalAgents().filter(isThreadUnread).length
  )
  const connectorStreamingCount = createMemo(() =>
    streamingCount(
      externalSessions().filter((session) => session.metadata?.provider)
    )
  )
  const externalAgentStreamingCount = createMemo(() =>
    streamingCount(externalAgents())
  )
  const folderUnreadCount = (items: Session[]): number =>
    sidebarCounts()?.providers.find(
      (row) =>
        normalizeChatSidebarProvider(row.provider) ===
        normalizeChatSidebarProvider(items[0]?.metadata?.provider)
    )?.unread ?? items.filter(isThreadUnread).length
  const toggleChatApps = (): void => {
    const next = !chatAppsOpen()
    setChatAppsOpen(next)
    persistChatAppsOpen(next)
  }
  const toggleExternal = (): void => {
    const next = !externalOpen()
    setExternalOpen(next)
    persistExternalAgentsOpen(next)
  }
  // Explicit choices only; folders with no pref follow the size-based default
  // (over the threshold renders collapsed, so a 100-thread Telegram doesn't
  // bury Main Ditto and every conversation — worst on mobile, where this
  // directory IS the Chats surface). Shared storage with the legacy sidebar.
  const [folderPrefs, setFolderPrefs] = createSignal<Record<string, boolean>>(
    loadConnectorFolderPrefs()
  )
  const isFolderOpen = (key: string, size: number): boolean =>
    isConnectorFolderOpen(folderPrefs(), key, size)
  const toggleFolder = (key: string, size: number): void => {
    const next = { ...folderPrefs(), [key]: !isFolderOpen(key, size) }
    setFolderPrefs(next)
    persistConnectorFolderPrefs(next)
  }

  const openMain = (): void => {
    surfaces.openMainAgent()
    props.onNavigate?.()
  }

  const openSession = (session: Session): void => {
    registerThreadMetadata(session, serverThreadSearch.agents())
    surfaces.openThread(session.id)
    props.onNavigate?.()
  }

  return (
    <section class="thread-directory" aria-label={t(msg("Chats"))}>
      <header>
        <span>{t(msg("Chats"))}</span>
        <Show when={props.showCreate}>
          <CreateControl variant="compact" />
        </Show>
      </header>

      <div class="chat-search" role="search">
        <label class="sr-only" for={searchInputId}>
          {t(msg("Search chats"))}
        </label>
        <BrandIcon name="search" />
        <input
          ref={(element) => {
            searchInputRef = element
          }}
          id={searchInputId}
          type="text"
          role="searchbox"
          inputmode="search"
          value={searchQuery()}
          placeholder={t(msg("Search chats"))}
          autocomplete="off"
          spellcheck={false}
          data-v2-chat-search-input="true"
          aria-keyshortcuts={shortcutAriaKeyShortcuts(
            keyboardShortcut("search-chats"),
            isMac
          )}
          onInput={(event) => setSearchQuery(event.currentTarget.value)}
        />
        <Show when={!isSearching()}>
          <kbd class="chat-search-shortcut" aria-hidden="true">
            <For each={searchShortcutParts()}>
              {(part) => <span>{part}</span>}
            </For>
          </kbd>
        </Show>
        <Show when={isSearching()}>
          <button
            type="button"
            aria-label={t(msg("Clear chat search"))}
            onClick={() => {
              setSearchQuery("")
              searchInputRef?.focus()
            }}
          >
            <BrandIcon name="close" />
          </button>
        </Show>
      </div>

      <div
        class="chat-filters"
        role="group"
        aria-label={t(msg("Filter chats"))}
      >
        <button
          type="button"
          aria-label={t(msg("All chats"))}
          aria-pressed={filter() === "all" ? "true" : "false"}
          onClick={() => setFilter("all")}
        >
          {t(msg("All"))}
        </button>
        <button
          type="button"
          aria-label={
            unreadCount() > 0
              ? t(msg("Unread chats, {{count}} unread"), {
                  count: unreadCount(),
                })
              : t(msg("Unread chats"))
          }
          aria-pressed={filter() === "unread" ? "true" : "false"}
          onClick={() => setFilter("unread")}
        >
          {t(msg("Unread"))}
          <Show when={unreadCount() > 0}>
            <span class="chat-filter-count">{unreadCount()}</span>
          </Show>
        </button>
      </div>

      <Show when={isSearching()}>
        <section
          class="chat-search-results"
          aria-label={t(msg("Chat search results"))}
        >
          <p aria-live="polite">
            {searchResults().length === 1
              ? t(msg("1 chat"))
              : t(msg("{{count}} chats"), { count: searchResults().length })}
          </p>
          <Show
            when={searchResults().length > 0}
            fallback={
              <div class="thread-state">
                No chats found for “{searchQuery().trim()}”.
              </div>
            }
          >
            <For each={searchResults()}>
              {(session) => (
                <button
                  type="button"
                  class={[
                    "thread-row",
                    {
                      "is-selected":
                        mainSurface() === "chat" &&
                        activeThreadId() === session.id,
                      "is-unread": isThreadUnread(session),
                      "is-streaming": isThreadStreaming(session.id),
                    },
                  ]}
                  onClick={() =>
                    session.id === "main" ? openMain() : openSession(session)
                  }
                >
                  <span class="thread-mark" aria-hidden="true">
                    <Switch fallback={<BrandIcon name="chat" />}>
                      <Match when={session.metadata?.provider}>
                        <ConnectorChatAvatar
                          threadId={session.metadata?.threadId}
                          title={
                            connectorTitles().get(session.id) || session.title
                          }
                          provider={session.metadata?.provider}
                          logoKey={
                            session.metadata?.logoKey ||
                            session.metadata?.provider ||
                            ""
                          }
                        />
                      </Match>
                      <Match when={session.type === "external"}>
                        <BrandIcon name="plug" />
                      </Match>
                    </Switch>
                  </span>
                  <span>
                    <ThreadTitle
                      threadId={session.id}
                      title={connectorTitles().get(session.id) || session.title}
                      streaming={isThreadStreaming(session.id)}
                    />
                    <ThreadSubtitle
                      unread={isThreadUnread(session)}
                      streaming={isThreadStreaming(session.id)}
                      streamingLabel={thinkingLabel(session.id)}
                      text={formatSearchResultSubtitle(session, t)}
                    />
                  </span>
                </button>
              )}
            </For>
            <InfiniteListSentinel
              class="thread-directory__sentinel"
              hasMore={() => serverThreadSearch.hasNextPage()}
              isFetching={() => serverThreadSearch.isFetching()}
              fetchNext={() => void serverThreadSearch.fetchNextPage()}
              label="search results"
            />
          </Show>
        </section>
      </Show>

      <Show when={!isSearching() && filter() === "unread"}>
        <section
          class="chat-unread-results"
          aria-label={t(msg("Unread chats"))}
        >
          <Show
            when={unreadSessions().length > 0}
            fallback={
              <div class="thread-state">
                {t(msg("You’re all caught up. New messages will appear here."))}
              </div>
            }
          >
            <For each={unreadSessions()}>
              {(session) => (
                <button
                  type="button"
                  class={[
                    "thread-row is-unread",
                    {
                      "is-streaming": isThreadStreaming(session.id),
                      "is-selected":
                        mainSurface() === "chat" &&
                        (session.id === "main"
                          ? activeThreadId() === null
                          : activeThreadId() === session.id),
                    },
                  ]}
                  onClick={() =>
                    session.id === "main" ? openMain() : openSession(session)
                  }
                >
                  <span class="thread-mark" aria-hidden="true">
                    <Switch fallback={<BrandIcon name="chat" />}>
                      <Match when={session.id === "main"}>
                        <Glyph />
                      </Match>
                      <Match when={session.metadata?.provider}>
                        <ConnectorChatAvatar
                          threadId={session.metadata?.threadId}
                          title={
                            connectorTitles().get(session.id) || session.title
                          }
                          provider={session.metadata?.provider}
                          logoKey={
                            session.metadata?.logoKey ||
                            session.metadata?.provider ||
                            ""
                          }
                        />
                      </Match>
                      <Match when={session.type === "external"}>
                        <BrandIcon name="plug" />
                      </Match>
                    </Switch>
                  </span>
                  <span>
                    <ThreadTitle
                      threadId={session.id}
                      title={
                        session.id === "main"
                          ? t(msg("Main Ditto"))
                          : connectorTitles().get(session.id) || session.title
                      }
                      streaming={isThreadStreaming(session.id)}
                    />
                    <ThreadSubtitle
                      unread
                      streaming={isThreadStreaming(session.id)}
                      streamingLabel={thinkingLabel(session.id)}
                      text={formatSearchResultSubtitle(session, t)}
                    />
                  </span>
                </button>
              )}
            </For>
          </Show>
          <InfiniteListSentinel
            class="thread-directory__sentinel"
            hasMore={hasUnreadNextPage}
            isFetching={isFetchingUnreadNextPage}
            fetchNext={() => void fetchNextUnreadPage()}
            label="unread chats"
          />
        </section>
      </Show>

      <Show when={!isSearching() && filter() === "all"}>
        <Show when={connectorFolders().length > 0}>
          <section class="connected-sources" aria-label={t(msg("Chat apps"))}>
            <button
              type="button"
              class="chat-apps-header"
              onClick={toggleChatApps}
              aria-expanded={chatAppsOpen() ? "true" : "false"}
              aria-controls="chat-apps-list"
            >
              <span class="chat-apps-mark" aria-hidden="true">
                <BrandIcon name="chat" />
              </span>
              <span class="chat-apps-label">{t(msg("Chat apps"))}</span>
              <span class="connector-folder-count">
                {connectorThreadCount()}
              </span>
              <Show when={connectorUnreadCount() > 0}>
                <span class="unread-count">
                  {connectorUnreadCount()} unread
                </span>
              </Show>
              <Show when={connectorStreamingCount() > 0}>
                <FolderStreamingDot />
              </Show>
              <span
                class={[
                  "connector-folder-chevron",
                  { "is-open": chatAppsOpen() },
                ]}
                aria-hidden="true"
              >
                <BrandIcon name="forward" />
              </span>
            </button>
            <Show when={chatAppsOpen()}>
              <div id="chat-apps-list" class="chat-apps-list">
                <For each={connectorFolders()}>
                  {(folder) => (
                    <div class="connector-folder">
                      <button
                        type="button"
                        class="connector-folder-header"
                        onClick={() =>
                          toggleFolder(folder.key, folder.sessions.length)
                        }
                        aria-expanded={
                          isFolderOpen(folder.key, folder.sessions.length)
                            ? "true"
                            : "false"
                        }
                        aria-controls={`connector-folder-${folder.key}`}
                      >
                        {/* Decorative: the folder name sits right beside it, so a
                      screen reader announcing "telegram logo Telegram" says
                      the same thing twice. */}
                        <span aria-hidden="true">
                          <ConnectorLogo logoKey={folder.logoKey} size={16} />
                        </span>
                        <span class="connector-folder-label">
                          {folder.label}
                        </span>
                        <span class="connector-folder-count">
                          {sidebarCounts()?.providers.find(
                            (row) =>
                              normalizeChatSidebarProvider(row.provider) ===
                              normalizeChatSidebarProvider(
                                folder.sessions[0]?.metadata?.provider
                              )
                          )?.total ?? folder.sessions.length}
                        </span>
                        <Show when={folderUnreadCount(folder.sessions) > 0}>
                          <span class="unread-count">
                            {folderUnreadCount(folder.sessions)} unread
                          </span>
                        </Show>
                        <Show when={streamingCount(folder.sessions) > 0}>
                          <FolderStreamingDot />
                        </Show>
                        <span
                          class={[
                            "connector-folder-chevron",
                            {
                              "is-open": isFolderOpen(
                                folder.key,
                                folder.sessions.length
                              ),
                            },
                          ]}
                          aria-hidden="true"
                        >
                          <BrandIcon name="forward" />
                        </span>
                      </button>
                      <Show
                        when={isFolderOpen(folder.key, folder.sessions.length)}
                      >
                        <div
                          id={`connector-folder-${folder.key}`}
                          class="connector-folder-list"
                        >
                          <For each={folder.sessions}>
                            {(session) => (
                              <button
                                type="button"
                                class={[
                                  "thread-row is-connector-thread",
                                  {
                                    "is-selected":
                                      mainSurface() === "chat" &&
                                      activeThreadId() === session.id,
                                    "is-unread": isThreadUnread(session),
                                    "is-streaming": isThreadStreaming(
                                      session.id
                                    ),
                                  },
                                ]}
                                onClick={() => openSession(session)}
                              >
                                {/* Decorative for the same reason, and louder: every
                              row in the folder carries the same mark, so it
                              prefixes "telegram logo" to all twelve names. */}
                                <span class="thread-mark" aria-hidden="true">
                                  <ConnectorChatAvatar
                                    threadId={session.metadata?.threadId}
                                    title={
                                      connectorTitles().get(session.id) ||
                                      session.title
                                    }
                                    provider={session.metadata?.provider}
                                    logoKey={folder.logoKey}
                                  />
                                </span>
                                <span>
                                  <ThreadTitle
                                    threadId={session.id}
                                    title={
                                      connectorTitles().get(session.id) ||
                                      session.title
                                    }
                                    streaming={isThreadStreaming(session.id)}
                                  />
                                  <ThreadSubtitle
                                    unread={isThreadUnread(session)}
                                    streaming={isThreadStreaming(session.id)}
                                    streamingLabel={thinkingLabel(session.id)}
                                    text={formatThreadUpdatedAt(
                                      session.updatedAt,
                                      t
                                    )}
                                  />
                                </span>
                              </button>
                            )}
                          </For>
                        </div>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </section>
        </Show>

        {/* External agents read as chats, because that is what they are: one
          conversation per source. Same row, same rhythm as a Ditto thread —
          only the mark differs, so the origin stays legible at a glance. The
          section folds like a connector, and starts folded: a long-lived
          account collects a row per MCP client, and expanded they bury Main
          Ditto and every real conversation. */}
        <Show when={externalAgents().length > 0}>
          <section
            class="external-agents"
            aria-label={t(msg("Connected agents"))}
          >
            <button
              type="button"
              class="external-agents-header"
              onClick={toggleExternal}
              aria-expanded={externalOpen() ? "true" : "false"}
              aria-controls="external-agents-list"
            >
              <span class="external-agents-mark" aria-hidden="true">
                <BrandIcon name="plug" />
              </span>
              <span class="external-agents-title">
                <strong>{t(msg("Connected agents"))}</strong>
                {/* Collapsed, the header carries the section's news: which source
                  spoke last, and when. Expanded, every row says it already. */}
                <Show when={!externalOpen() && latestExternalAgent()}>
                  {(latest) => (
                    <small>
                      {latest().title || t(msg("Connected source"))} ·{" "}
                      {formatSourceRecency(latest().updatedAt, t)}
                    </small>
                  )}
                </Show>
              </span>
              <span class="external-agents-counts">
                <span class="external-agents-count">
                  {externalAgents().length}
                </span>
                <Show when={externalAgentUnreadCount() > 0}>
                  <span class="unread-count">
                    {externalAgentUnreadCount()} unread
                  </span>
                </Show>
                <Show when={externalAgentStreamingCount() > 0}>
                  <FolderStreamingDot />
                </Show>
              </span>
              <span
                class={[
                  "external-agents-chevron",
                  { "is-open": externalOpen() },
                ]}
                aria-hidden="true"
              >
                <BrandIcon name="forward" />
              </span>
            </button>
            <Show when={externalOpen()}>
              <div id="external-agents-list" class="external-agents-list">
                <For each={externalAgents()}>
                  {(session) => (
                    <button
                      type="button"
                      class={[
                        "thread-row",
                        {
                          "is-selected":
                            mainSurface() === "chat" &&
                            activeThreadId() === session.id,
                          "is-unread": isThreadUnread(session),
                          "is-streaming": isThreadStreaming(session.id),
                        },
                      ]}
                      title={t(msg("{{status}}; last sync {{when}}"), {
                        status: session.status || t(msg("Connected")),
                        when: formatSourceSync(session.updatedAt, t),
                      })}
                      onClick={() => openSession(session)}
                    >
                      <SourceMark title={session.title} />
                      <span>
                        <strong>
                          {session.title || t(msg("Connected source"))}
                        </strong>
                        <ThreadSubtitle
                          unread={isThreadUnread(session)}
                          streaming={isThreadStreaming(session.id)}
                          streamingLabel={thinkingLabel(session.id)}
                          text={formatSourceSubtitle(session.updatedAt, t)}
                        />
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </section>
        </Show>

        <button
          type="button"
          class={[
            "thread-row",
            {
              "is-selected":
                mainSurface() === "chat" && activeThreadId() === null,
              "is-unread": !!mainSession() && isThreadUnread(mainSession()!),
              "is-streaming": mainStreaming(),
            },
          ]}
          onClick={openMain}
        >
          <span class="thread-mark">
            <Glyph />
          </span>
          <span>
            <strong>{t(msg("Main Ditto"))}</strong>
            <ThreadSubtitle
              unread={!!mainSession() && isThreadUnread(mainSession()!)}
              streaming={mainStreaming()}
              streamingLabel={thinkingLabel("main")}
              text={t(msg("All conversations"))}
            />
          </span>
        </button>

        <Show when={isPending()}>
          <div class="thread-state" role="status">
            {t(msg("Loading conversations…"))}
          </div>
        </Show>
        <Show when={isError() && visibleSessions().length === 0}>
          <div class="thread-state">
            {t(msg("Conversations could not be loaded."))}
          </div>
        </Show>
        <Show
          when={!isPending() && !isError() && visibleSessions().length === 0}
        >
          <div class="thread-state">
            {t(msg("New chats will appear here."))}
          </div>
        </Show>

        <For each={visibleSessions()}>
          {(session) => (
            // The menu is a sibling of the row, not a child: nesting a button
            // inside a button is invalid and would swallow the row's click.
            <div class="thread-row-wrap">
              <button
                type="button"
                class={[
                  "thread-row",
                  {
                    "is-selected":
                      mainSurface() === "chat" &&
                      activeThreadId() === session.id,
                    "is-unread": isThreadUnread(session),
                    "is-streaming": isThreadStreaming(session.id),
                  },
                ]}
                onClick={() => openSession(session)}
              >
                <span class="thread-mark">
                  <BrandIcon name="chat" />
                </span>
                <span>
                  <ThreadTitle
                    threadId={session.id}
                    title={session.title}
                    streaming={isThreadStreaming(session.id)}
                  />
                  <ThreadSubtitle
                    unread={isThreadUnread(session)}
                    streaming={isThreadStreaming(session.id)}
                    streamingLabel={thinkingLabel(session.id)}
                    text={formatThreadUpdatedAt(session.updatedAt, t)}
                  />
                </span>
              </button>
              <ThreadRowMenu
                session={session}
                onArchived={props.onNavigate}
                onNavigate={props.onNavigate}
              />
            </div>
          )}
        </For>

        {/* Paging belongs BELOW the rows it appends: above them it reads as a
            broken chat row, and a phone — whose only chats surface this is —
            has no sidebar sentinel to fall back on. Recent and pinned are
            separate lanes with separate cursors; only recent auto-loads while
            it has pages, since two armed sentinels would both fire on the same
            scroll to the bottom. Mirrors ChatContactsSidebar, minus `quiet`:
            here the button is the visible way to page a list too short to
            scroll. */}
        <InfiniteListSentinel
          class="thread-directory__sentinel"
          hasMore={hasNextPage}
          isFetching={isFetchingNextPage}
          fetchNext={() => void fetchNextPage()}
          label="chats"
        />
        <InfiniteListSentinel
          class="thread-directory__sentinel"
          hasMore={hasPinnedNextPage}
          isFetching={isFetchingPinnedNextPage}
          fetchNext={() => void fetchNextPinnedPage()}
          label="pinned chats"
          maxAutoPages={hasNextPage() ? 0 : 5}
        />
      </Show>
    </section>
  )
}

/**
 * "Ditto is thinking… · …" wins over "Unread · …": a chat you are waiting on is news
 * before it is a backlog, and both prefixes at once would ellipse the date away
 * inside a narrow sidebar.
 */
function ThreadSubtitle(props: {
  unread: boolean
  streaming?: boolean
  /** "<agent> is thinking…" while `streaming` (DITTO-1996). */
  streamingLabel: string
  text: string
}): JSX.Element {
  const t = useT()
  return (
    <small
      class={{
        "is-unread": props.unread,
        "is-streaming": props.streaming,
      }}
    >
      <Show when={props.streaming}>
        <span class="streaming-dot" aria-hidden="true" />
        <span>{props.streamingLabel} · </span>
      </Show>
      <Show when={props.unread && !props.streaming}>
        <span class="unread-dot" aria-hidden="true" />
        <span>{t(msg("Unread"))} · </span>
      </Show>
      {props.text}
    </small>
  )
}

/** A collapsed section's only sign that a chat inside it is streaming. */
function FolderStreamingDot(): JSX.Element {
  const t = useT()
  return (
    <span
      class="streaming-dot is-folder"
      role="img"
      aria-label={t(msg("Streaming"))}
      title={t(msg("Streaming"))}
    />
  )
}

function sortSessionsForDirectory(
  items: Session[],
  isUnread: (session: Session) => boolean
): Session[] {
  return [...items].sort(
    (a, b) =>
      Number(isUnread(b)) - Number(isUnread(a)) ||
      sessionUpdatedAtTime(b) - sessionUpdatedAtTime(a)
  )
}

function sortSessionsByRecency(items: Session[]): Session[] {
  return [...items].sort(
    (a, b) => sessionUpdatedAtTime(b) - sessionUpdatedAtTime(a)
  )
}

function dedupeSessions(items: readonly Session[]): Session[] {
  const out: Session[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
  }
  return out
}

function standaloneAgentSessions(
  sessions: readonly Session[],
  agents: readonly ChatAgent[]
) {
  const sessionIds = new Set(sessions.map((session) => session.id))
  const agentIds = new Set(
    sessions
      .map((session) => session.agentId)
      .filter((id): id is string => Boolean(id))
  )
  return agents
    .filter(
      (agent) =>
        agent.status !== "archived" &&
        agent.status !== "deleted" &&
        !sessionIds.has(agent.mainThreadId || agent.id) &&
        !agentIds.has(agent.id)
    )
    .map((agent) => synthesizeAgentMainThread(agent))
}

function sessionUpdatedAtTime(session: Session): number {
  const value = Date.parse(session.updatedAt)
  return Number.isNaN(value) ? 0 : value
}

function formatSearchResultSubtitle(session: Session, t: TranslateFn): string {
  const provider = session.metadata?.connector || session.metadata?.provider
  const updated = formatThreadUpdatedAt(session.updatedAt, t)
  return provider ? `${provider} · ${updated}` : updated
}

type SourceKind = "telegram" | "slack" | "gmail" | "messages" | "generic"

/**
 * Telegram chats use a photo or colored initial at the same size. Other
 * connectors keep their provider mark.
 */
function ConnectorChatAvatar(props: {
  threadId: string | undefined
  logoKey: string
  title: string
  provider: string | undefined
}) {
  return (
    <Show
      when={props.provider?.toLowerCase() === "telegram"}
      fallback={<ConnectorLogo logoKey={props.logoKey} size={14} />}
    >
      <TelegramAvatar threadId={props.threadId} title={props.title} size={34} />
    </Show>
  )
}

function sourceKindFromTitle(title: string): SourceKind {
  const normalized = title.trim().toLowerCase()
  if (/telegram|\btg\b/.test(normalized)) return "telegram"
  if (/slack/.test(normalized)) return "slack"
  if (/gmail|google mail/.test(normalized)) return "gmail"
  if (/imessage|messages/.test(normalized)) return "messages"
  return "generic"
}

/**
 * The row's leading mark. A recognised source keeps its brand glyph; anything
 * else gets the plug — one distinct icon type that separates an external agent
 * from a Ditto chat (speech bubble) or Main Ditto (the Ditto glyph) without
 * inventing a per-source letter tile.
 */
function SourceMark(props: { title: string }): JSX.Element {
  const kind = sourceKindFromTitle(props.title)
  return (
    <span
      class="thread-mark is-source"
      data-source-kind={kind}
      aria-hidden="true"
    >
      <Show when={kind !== "generic"} fallback={<BrandIcon name="plug" />}>
        <svg viewBox="0 0 24 24">
          <Show when={kind === "telegram"}>
            <path d="M3.3 11.3 20.2 4.8l-3.1 14.3-5.2-4.1-2.7 2.6.4-4.3 7.8-5.1-9.7 3.8-4.4-1.4Z" />
          </Show>
          <Show when={kind === "slack"}>
            <path d="M8.8 3.5a2.1 2.1 0 1 1 0 4.2H6.7V5.6c0-1.2.9-2.1 2.1-2.1Zm0 5.3h5.3a2.1 2.1 0 1 1 0 4.2H8.8a2.1 2.1 0 1 1 0-4.2Zm11.7 2.1a2.1 2.1 0 1 1-4.2 0V8.8h2.1c1.2 0 2.1.9 2.1 2.1Zm-5.3 0v5.3a2.1 2.1 0 1 1-4.2 0v-5.3a2.1 2.1 0 1 1 4.2 0Zm-2.1 9.6a2.1 2.1 0 1 1 0-4.2h2.1v2.1c0 1.2-.9 2.1-2.1 2.1Zm-2.2-5.3H5.6a2.1 2.1 0 1 1 0-4.2h5.3a2.1 2.1 0 1 1 0 4.2ZM3.5 13.1a2.1 2.1 0 1 1 4.2 0v2.1H5.6c-1.2 0-2.1-.9-2.1-2.1Zm5.3-2.2V5.6a2.1 2.1 0 1 1 4.2 0v5.3a2.1 2.1 0 1 1-4.2 0Z" />
          </Show>
          <Show when={kind === "gmail"}>
            <path d="M3.5 6.2 12 12.6l8.5-6.4v11.6H17V11l-5 3.7L7 11v6.8H3.5V6.2Z" />
          </Show>
          <Show when={kind === "messages"}>
            <path d="M4.2 5.2h15.6v11.2h-8.9l-4.8 3.1 1-3.1H4.2V5.2Z" />
          </Show>
        </svg>
      </Show>
    </span>
  )
}

/**
 * Compact recency for the collapsed header. The rows can afford the full
 * "Synced Apr 30, 3:30 AM"; the header shares one line with the source name,
 * the count and the chevron inside a ~180px sidebar, where the long form is
 * ellipsed away exactly at the part that carries the information.
 */
// These build sentences, so they take `t` rather than returning a bare key —
// word order around the date differs by language.
function formatSourceRecency(value: string, t: TranslateFn): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return t(msg("connected"))
  const elapsed = Date.now() - date.getTime()
  if (elapsed < 60_000) return t(msg("just now"))
  if (elapsed < 3_600_000) {
    return t(msg("{{n}} min ago"), {
      n: Math.max(1, Math.floor(elapsed / 60_000)),
    })
  }
  if (elapsed < 86_400_000) return t(msg("today"))
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

function formatSourceSubtitle(value: string, t: TranslateFn): string {
  const synced = formatSourceSync(value, t)
  return synced === t(msg("unknown"))
    ? t(msg("Connected"))
    : t(msg("Synced {{when}}"), { when: synced })
}

function formatSourceSync(value: string, t: TranslateFn): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return t(msg("unknown"))
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

function formatThreadUpdatedAt(value: string, t: TranslateFn): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return t(msg("Conversation"))
  const elapsed = Date.now() - date.getTime()
  if (elapsed < 60_000) return t(msg("Updated just now"))
  if (elapsed < 3_600_000) {
    return t(msg("Updated {{n}} min ago"), {
      n: Math.max(1, Math.floor(elapsed / 60_000)),
    })
  }
  if (elapsed < 86_400_000) return t(msg("Updated today"))
  return t(msg("Updated {{date}}"), {
    date: date.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    }),
  })
}
