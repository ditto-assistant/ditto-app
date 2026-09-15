import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  Match,
  Show,
  Switch,
} from "solid-js"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import type { ChatAgent } from "@/api/chatAgents"
import { isSearchCardSession, type Session } from "@/api/sessions"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import V2CreateControl from "@/components/v2/V2CreateSheet"
import V2ChatContactsSidebar from "@/components/v2/V2ChatContactsSidebar"
import { V2ChatsSidebarMenu } from "@/components/v2/V2ChatsSidebarMenu"
import { useThreads, useThreadSearch } from "@/hooks/useThreads"
import { msg, type TranslateFn, useT } from "@/i18n"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import { disambiguateConnectorTitles } from "@/lib/connectorThreadTitles"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  keyboardShortcut,
  shortcutAriaKeyShortcuts,
  shortcutDisplayParts,
} from "@/lib/keyboardShortcuts"
import { getPlatformInfo } from "@/lib/platform"

export default function V2ThreadList(props: {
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
    hasUnreadNextPage,
    fetchNextUnreadPage,
    isFetchingUnreadNextPage,
    isThreadUnread,
    registerThreadMetadata,
    sessions,
    unreadSessions: sidebarUnreadSessions,
  } = useThreads()
  const surfaces = useSurfaceCoordinator()
  // Which chats have a reply in flight right now (local send or background
  // stream) — the row says "Streaming" and its mark breathes.
  const { isThreadStreaming } = useThreadStreaming()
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
  const externalSessions = createMemo(() =>
    sortSessionsForDirectory(
      directorySessions().filter(
        (session) => session.id !== "main" && session.type === "external"
      ),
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
      sidebarUnreadSessions().filter((session) => !isSearchCardSession(session))
    )
  )
  const searchResults = createMemo(() => {
    const query = normalizedSearchQuery()
    if (!query) return []
    const source = [
      ...serverThreadSearch.sessions(),
      ...standaloneAgentSessions(
        serverThreadSearch.sessions(),
        serverThreadSearch.agents()
      ),
    ]
    return sortSessionsForDirectory(
      dedupeSessions(source).filter(
        (session) =>
          !isSearchCardSession(session) &&
          (filter() === "all" || isThreadUnread(session))
      ),
      isThreadUnread
    )
  })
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
    <section class="v2-thread-directory" aria-label={t(msg("Chats"))}>
      <header>
        <span>{t(msg("Chats"))}</span>
        <V2ChatsSidebarMenu variant="mobile" />
        <Show when={props.showCreate}>
          <V2CreateControl variant="compact" />
        </Show>
      </header>

      <div class="v2-chat-search" role="search">
        <label class="sr-only" for={searchInputId}>
          {t(msg("Search chats"))}
        </label>
        <V2Icon name="search" />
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
          <kbd class="v2-chat-search-shortcut" aria-hidden="true">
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
            <V2Icon name="close" />
          </button>
        </Show>
      </div>

      <div
        class="v2-chat-filters"
        role="group"
        aria-label={t(msg("Filter chats"))}
      >
        <button
          type="button"
          aria-label={t(msg("All chats"))}
          aria-pressed={filter() === "all"}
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
          aria-pressed={filter() === "unread"}
          onClick={() => setFilter("unread")}
        >
          {t(msg("Unread"))}
          <Show when={unreadCount() > 0}>
            <span class="v2-chat-filter-count">{unreadCount()}</span>
          </Show>
        </button>
      </div>

      <Show when={isSearching()}>
        <section
          class="v2-chat-search-results"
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
              <div class="v2-thread-state">
                No chats found for “{searchQuery().trim()}”.
              </div>
            }
          >
            <For each={searchResults()}>
              {(session) => (
                <button
                  type="button"
                  class="v2-thread-row"
                  classList={{
                    "is-selected":
                      mainSurface() === "chat" &&
                      activeThreadId() === session.id,
                    "is-unread": isThreadUnread(session),
                    "is-streaming": isThreadStreaming(session.id),
                  }}
                  onClick={() =>
                    session.id === "main" ? openMain() : openSession(session)
                  }
                >
                  <span class="v2-thread-mark" aria-hidden="true">
                    <Switch fallback={<V2Icon name="chat" />}>
                      <Match when={session.metadata?.provider}>
                        <ConnectorLogo
                          logoKey={
                            session.metadata?.logoKey ||
                            session.metadata?.provider ||
                            ""
                          }
                          size={16}
                        />
                      </Match>
                      <Match when={session.type === "external"}>
                        <V2Icon name="plug" />
                      </Match>
                    </Switch>
                  </span>
                  <span>
                    <strong>
                      {connectorTitles().get(session.id) ||
                        session.title ||
                        "Untitled chat"}
                    </strong>
                    <ThreadSubtitle
                      unread={isThreadUnread(session)}
                      streaming={isThreadStreaming(session.id)}
                      text={formatSearchResultSubtitle(session, t)}
                    />
                  </span>
                </button>
              )}
            </For>
            <Show when={serverThreadSearch.hasNextPage()}>
              <button
                type="button"
                class="v2-thread-row"
                disabled={serverThreadSearch.isFetching()}
                onClick={() => void serverThreadSearch.fetchNextPage()}
              >
                <span class="v2-thread-mark" aria-hidden="true">
                  <V2Icon name="search" />
                </span>
                <span>
                  <strong>
                    {serverThreadSearch.isFetching()
                      ? t(msg("Loading more chats…"))
                      : t(msg("Load more chats"))}
                  </strong>
                </span>
              </button>
            </Show>
          </Show>
        </section>
      </Show>

      <Show when={!isSearching() && filter() === "unread"}>
        <section
          class="v2-chat-unread-results"
          aria-label={t(msg("Unread chats"))}
        >
          <Show
            when={unreadSessions().length > 0}
            fallback={
              <div class="v2-thread-state">
                {t(msg("You’re all caught up. New messages will appear here."))}
              </div>
            }
          >
            <For each={unreadSessions()}>
              {(session) => (
                <button
                  type="button"
                  class="v2-thread-row is-unread"
                  classList={{
                    "is-streaming": isThreadStreaming(session.id),
                    "is-selected":
                      mainSurface() === "chat" &&
                      (session.id === "main"
                        ? activeThreadId() === null
                        : activeThreadId() === session.id),
                  }}
                  onClick={() =>
                    session.id === "main" ? openMain() : openSession(session)
                  }
                >
                  <span class="v2-thread-mark" aria-hidden="true">
                    <Switch fallback={<V2Icon name="chat" />}>
                      <Match when={session.id === "main"}>
                        <V2Glyph />
                      </Match>
                      <Match when={session.metadata?.provider}>
                        <ConnectorLogo
                          logoKey={
                            session.metadata?.logoKey ||
                            session.metadata?.provider ||
                            ""
                          }
                          size={16}
                        />
                      </Match>
                      <Match when={session.type === "external"}>
                        <V2Icon name="plug" />
                      </Match>
                    </Switch>
                  </span>
                  <span>
                    <strong>
                      {session.id === "main"
                        ? t(msg("Main Ditto"))
                        : connectorTitles().get(session.id) ||
                          session.title ||
                          t(msg("Untitled chat"))}
                    </strong>
                    <ThreadSubtitle
                      unread
                      streaming={isThreadStreaming(session.id)}
                      text={formatSearchResultSubtitle(session, t)}
                    />
                  </span>
                </button>
              )}
            </For>
          </Show>
          <Show when={hasUnreadNextPage()}>
            <button
              type="button"
              class="v2-thread-row"
              disabled={isFetchingUnreadNextPage()}
              onClick={() => void fetchNextUnreadPage()}
            >
              Load more unread
            </button>
          </Show>
        </section>
      </Show>

      <Show when={!isSearching() && filter() === "all"}>
        <V2ChatContactsSidebar
          desktop={false}
          hideSearch
          onNavigate={props.onNavigate}
        />
      </Show>
    </section>
  )
}

/**
 * "Streaming · …" wins over "Unread · …": a chat you are waiting on is news
 * before it is a backlog, and both prefixes at once would ellipse the date away
 * inside a narrow sidebar.
 */
function ThreadSubtitle(props: {
  unread: boolean
  streaming?: boolean
  text: string
}): JSX.Element {
  const t = useT()
  return (
    <small
      classList={{
        "is-unread": props.unread,
        "is-streaming": props.streaming,
      }}
    >
      <Show when={props.streaming}>
        <span class="v2-streaming-dot" aria-hidden="true" />
        <span>{t(msg("Streaming"))} · </span>
      </Show>
      <Show when={props.unread && !props.streaming}>
        <span class="v2-unread-dot" aria-hidden="true" />
        <span>{t(msg("Unread"))} · </span>
      </Show>
      {props.text}
    </small>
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
