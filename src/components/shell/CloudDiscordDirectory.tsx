import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { ChevronLeft } from "lucide-solid"
import type { Session } from "@/api/sessions"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { useAppScopedThreads } from "@/hooks/useAppScopedThreads"
import { useConnectorConnections } from "@/hooks/useConnectorMessages"
import { connectionForProvider } from "@/lib/connectorChat"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import {
  type CloudDiscordEntry,
  type CloudDiscordServerGroup,
  organizeCloudDiscordSessions,
} from "@/lib/cloudDiscordDirectory"
import {
  discordChannelPrefix,
  discordServerInitials,
  parseDiscordSessionDisplay,
} from "@/lib/discordMedia"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { msg, T, useT } from "@/i18n"
import { isDittoCodeSession } from "./dittoCodeFilter"
import "./DiscordDirectory.css"

const EXPANDED_STORAGE_KEY = "ditto:cloud-discord-expanded-guilds:v1"

function readExpandedGuilds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(EXPANDED_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === "string"))
    }
  } catch {
    /* ignore storage errors */
  }
  return new Set()
}

function writeExpandedGuilds(set: Set<string>): void {
  try {
    window.localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify([...set]))
  } catch {
    /* ignore storage errors */
  }
}

function UnreadIndicator(props: { label: string }) {
  return (
    <>
      <span class="ditto-discord-unread-dot" aria-hidden="true" />
      <span class="sr-only">, {props.label}</span>
    </>
  )
}

export function CloudDiscordPane(props: {
  mobile?: boolean
  onBack: () => void
  onBeforeOpen?: () => void
  onNavigate?: () => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const [search, setSearch] = createSignal("")
  const [accountFilter, setAccountFilter] = createSignal("all")
  const [expandedGuilds, setExpandedGuilds] =
    createSignal<Set<string>>(readExpandedGuilds())

  const lane = useAppScopedThreads({
    provider: () => "discord",
    agentId: () => "",
    search,
    enabled: () => true,
  })
  const connections = useConnectorConnections(() => true)
  const discordConnection = createMemo(() =>
    connectionForProvider(untrackedQueryData(connections) ?? [], "discord")
  )

  const rows = createMemo(() =>
    lane
      .sessions()
      .filter(
        (session) =>
          session.status !== "archived" &&
          session.status !== "deleted" &&
          !isDittoCodeSession(session)
      )
  )

  const hasBotSessions = createMemo(() =>
    rows().some((s) => s.metadata?.source !== "desktop-local")
  )

  const availableAccountIds = createMemo(() => {
    const ids = new Set<string>()
    for (const session of rows()) {
      const display = parseDiscordSessionDisplay(session)
      if (display.isDesktopSynced && display.accountId) {
        ids.add(display.accountId)
      }
    }
    return ids
  })

  const effectiveAccountFilter = createMemo(() => {
    const current = accountFilter()
    if (current === "all") return "all"
    if (current === "__bot__") {
      return hasBotSessions() ? "__bot__" : "all"
    }
    return availableAccountIds().has(current) ? current : "all"
  })

  createEffect(
    () =>
      effectiveAccountFilter() !== accountFilter()
        ? effectiveAccountFilter()
        : null,
    (next) => {
      if (next !== null) {
        setAccountFilter(next)
      }
    }
  )

  const directory = createMemo(() =>
    organizeCloudDiscordSessions(rows(), search(), effectiveAccountFilter())
  )

  const showAccountSwitcher = createMemo(() => {
    return (
      directory().accounts.length > 1 ||
      (directory().accounts.length >= 1 && hasBotSessions())
    )
  })

  const openSession = (session: Session): void => {
    props.onBeforeOpen?.()
    threads.registerThreadMetadata(session)
    surfaces.openThread(session.id)
    props.onNavigate?.()
  }

  const isServerExpanded = (server: CloudDiscordServerGroup): boolean => {
    if (search().trim().length > 0) return true
    const key = server.guildKey
    if (expandedGuilds().has(`!${key}`)) return false
    if (expandedGuilds().has(key)) return true
    const activeId = threads.activeThreadId()
    if (
      activeId &&
      server.categories.some((cat) =>
        cat.channels.some(
          (node) =>
            node.channel.session.id === activeId ||
            node.threads.some((th) => th.session.id === activeId)
        )
      )
    ) {
      return true
    }
    return directory().servers.length <= 2
  }

  const toggleServer = (server: CloudDiscordServerGroup): void => {
    if (search().trim().length > 0) return
    const key = server.guildKey
    const next = new Set(expandedGuilds())
    const collapsed = `!${key}`
    if (isServerExpanded(server)) {
      next.delete(key)
      next.add(collapsed)
    } else {
      next.delete(collapsed)
      next.add(key)
    }
    setExpandedGuilds(next)
    writeExpandedGuilds(next)
  }

  const syncStatus = createMemo(() => {
    const conn = discordConnection()
    if (!conn) return null
    if (conn.syncPaused) {
      return { tone: "offline" as const, label: t(msg("Discord sync paused")) }
    }
    if (conn.desktopOnline) {
      return {
        tone: "online" as const,
        label: t(msg("Live via Ditto Desktop")),
      }
    }
    if (
      conn.desktopOnly ||
      rows().some((s) => s.metadata?.source === "desktop-local")
    ) {
      return {
        tone: "offline" as const,
        label: t(msg("Ditto Desktop offline")),
      }
    }
    return null
  })

  const renderEntryRow = (entry: CloudDiscordEntry) => {
    const isSelected = () =>
      !props.mobile && threads.activeThreadId() === entry.session.id
    const unread = () => threads.isThreadUnread(entry.session)
    const prefix = () => discordChannelPrefix(entry.display.threadKind)
    return (
      <button
        type="button"
        class={[
          "ditto-discord-cloud-row",
          { "is-selected": isSelected(), "is-unread": unread() },
        ]}
        data-chat-thread-id={entry.session.id}
        data-discord-row-kind={entry.display.isDirect ? "dm" : "channel"}
        aria-current={isSelected() ? "page" : undefined}
        onClick={() => openSession(entry.session)}
      >
        <Show
          when={entry.display.isDirect}
          fallback={
            <span class="ditto-discord-channel-prefix" aria-hidden="true">
              {prefix() || "#"}
            </span>
          }
        >
          <Show
            when={entry.display.avatarUrl}
            fallback={
              <span class="ditto-discord-avatar-fallback" aria-hidden="true">
                {discordServerInitials(entry.display.title)}
              </span>
            }
          >
            {(url) => (
              <img
                class="ditto-discord-avatar"
                src={url()}
                alt=""
                loading="lazy"
              />
            )}
          </Show>
        </Show>
        <span class="ditto-discord-row-title">{entry.display.title}</span>
        <Show when={unread()}>
          <UnreadIndicator label={t(msg("Unread"))} />
        </Show>
      </button>
    )
  }

  return (
    <section
      class="bot-threads"
      aria-label="Discord"
      data-testid="cloud-discord-pane"
    >
      <header class="bot-threads__head">
        <button
          type="button"
          class="bot-threads__back"
          aria-label={t(msg("Back to agents"))}
          onClick={props.onBack}
        >
          <ChevronLeft size={16} />
          <span>
            <T>All agents</T>
          </span>
        </button>
      </header>

      <div class="bot-threads__identity">
        <ConnectorLogo provider="discord" size={28} />
        <h3>Discord</h3>
      </div>

      <Show when={syncStatus()}>
        {(status) => (
          <div
            class="ditto-discord-sync-bar"
            role="status"
            data-testid="cloud-discord-sync-bar"
            data-sync-tone={status().tone}
          >
            <span class="ditto-discord-sync-indicator">
              <span
                class={[
                  "ditto-discord-sync-dot",
                  status().tone === "online" ? "is-online" : "is-offline",
                ]}
                aria-hidden="true"
              />
              <span class="ditto-discord-sync-label">{status().label}</span>
            </span>
          </div>
        )}
      </Show>

      <input
        class="bot-threads__search"
        type="search"
        value={search()}
        placeholder={t(msg("Search servers, channels, and DMs…"))}
        aria-label={t(msg("Search Discord servers, channels, and DMs"))}
        onInput={(event) => setSearch(event.currentTarget.value)}
      />

      <Show when={showAccountSwitcher()}>
        <div
          class="ditto-discord-account-switcher"
          role="group"
          aria-label={t(msg("Filter Discord accounts"))}
        >
          <button
            type="button"
            class={[
              "ditto-discord-account-chip",
              { "is-active": effectiveAccountFilter() === "all" },
            ]}
            aria-pressed={effectiveAccountFilter() === "all" ? "true" : "false"}
            onClick={() => setAccountFilter("all")}
          >
            <T>All</T>
          </button>
          <For each={directory().accounts}>
            {(acct) => (
              <button
                type="button"
                class={[
                  "ditto-discord-account-chip",
                  { "is-active": effectiveAccountFilter() === acct.accountId },
                ]}
                aria-pressed={
                  effectiveAccountFilter() === acct.accountId ? "true" : "false"
                }
                onClick={() => setAccountFilter(acct.accountId)}
              >
                {acct.label}
              </button>
            )}
          </For>
          <Show when={hasBotSessions()}>
            <button
              type="button"
              class={[
                "ditto-discord-account-chip",
                { "is-active": effectiveAccountFilter() === "__bot__" },
              ]}
              aria-pressed={
                effectiveAccountFilter() === "__bot__" ? "true" : "false"
              }
              onClick={() => setAccountFilter("__bot__")}
            >
              <span>Ditto Bot</span>
              <span class="ditto-discord-chip-tag">Bot</span>
            </button>
          </Show>
        </div>
      </Show>

      <Show
        when={!lane.isPending() || rows().length > 0}
        fallback={
          <p class="bot-status" role="status">
            <T>Loading Discord chats…</T>
          </p>
        }
      >
        <div
          class="ditto-discord-directory"
          data-testid="cloud-discord-directory"
        >
          <Show when={directory().directMessages.length > 0}>
            <section
              class="ditto-discord-section"
              aria-label={t(msg("Discord Direct Messages"))}
            >
              <div class="ditto-discord-section-head">
                <span class="ditto-discord-section-title">
                  <T>Direct Messages</T> ({directory().directMessages.length})
                </span>
              </div>
              <div class="ditto-discord-dm-list">
                <For each={directory().directMessages}>
                  {(entry) => renderEntryRow(entry)}
                </For>
              </div>
            </section>
          </Show>

          <Show when={directory().servers.length > 0}>
            <section
              class="ditto-discord-section"
              aria-label={t(msg("Discord Servers"))}
            >
              <div class="ditto-discord-section-head">
                <span class="ditto-discord-section-title">
                  <T>Servers</T> ({directory().servers.length})
                </span>
              </div>
              <div class="ditto-discord-servers">
                <For each={directory().servers}>
                  {(server) => {
                    const expanded = () => isServerExpanded(server)
                    const serverHasUnread = () =>
                      server.categories.some((cat) =>
                        cat.channels.some(
                          (node) =>
                            threads.isThreadUnread(node.channel.session) ||
                            node.threads.some((th) =>
                              threads.isThreadUnread(th.session)
                            )
                        )
                      )
                    return (
                      <div
                        class="ditto-discord-server"
                        data-discord-guild-id={server.guildId}
                      >
                        <button
                          type="button"
                          class={[
                            "ditto-discord-server-header",
                            { "is-expanded": expanded() },
                          ]}
                          aria-expanded={expanded() ? "true" : "false"}
                          onClick={() => toggleServer(server)}
                        >
                          <Show
                            when={server.guildAvatarUrl}
                            fallback={
                              <span
                                class="ditto-discord-server-icon ditto-discord-server-initials"
                                aria-hidden="true"
                              >
                                {discordServerInitials(server.guildName)}
                              </span>
                            }
                          >
                            {(url) => (
                              <img
                                class="ditto-discord-server-icon"
                                src={url()}
                                alt=""
                                loading="lazy"
                              />
                            )}
                          </Show>
                          <span class="ditto-discord-server-name">
                            {server.guildName}
                          </span>
                          <Show when={serverHasUnread()}>
                            <UnreadIndicator
                              label={t(msg("Unread channels"))}
                            />
                          </Show>
                          <span
                            class="ditto-discord-chevron"
                            aria-hidden="true"
                          >
                            {expanded() ? "▾" : "▸"}
                          </span>
                        </button>
                        <Show when={expanded()}>
                          <div class="ditto-discord-server-channels">
                            <For each={server.categories}>
                              {(category) => (
                                <div class="ditto-discord-category">
                                  <Show when={category.categoryName}>
                                    <div class="ditto-discord-category-label">
                                      {category.categoryName}
                                    </div>
                                  </Show>
                                  <For each={category.channels}>
                                    {(node) => (
                                      <>
                                        {renderEntryRow(node.channel)}
                                        <Show when={node.threads.length > 0}>
                                          <div class="ditto-discord-thread-children">
                                            <For each={node.threads}>
                                              {(thread) =>
                                                renderEntryRow(thread)
                                              }
                                            </For>
                                          </div>
                                        </Show>
                                      </>
                                    )}
                                  </For>
                                </div>
                              )}
                            </For>
                          </div>
                        </Show>
                      </div>
                    )
                  }}
                </For>
              </div>
            </section>
          </Show>

          <Show when={directory().botSessions.length > 0}>
            <section
              class="ditto-discord-section"
              aria-label={t(msg("Ditto Bot chats"))}
              data-testid="cloud-discord-bot-section"
            >
              <div class="ditto-discord-section-head">
                <span class="ditto-discord-section-title">
                  Ditto Bot ({directory().botSessions.length})
                </span>
                <span class="ditto-discord-bot-badge">Bot</span>
              </div>
              <div class="ditto-discord-bot-list">
                <For each={directory().botSessions}>
                  {(session) => {
                    const isSelected = () =>
                      !props.mobile && threads.activeThreadId() === session.id
                    const unread = () => threads.isThreadUnread(session)
                    return (
                      <button
                        type="button"
                        class={[
                          "ditto-discord-cloud-row",
                          {
                            "is-selected": isSelected(),
                            "is-unread": unread(),
                          },
                        ]}
                        data-chat-thread-id={session.id}
                        aria-current={isSelected() ? "page" : undefined}
                        onClick={() => openSession(session)}
                      >
                        <ConnectorLogo provider="discord" size={16} />
                        <span class="ditto-discord-row-title">
                          {session.title || t(msg("Untitled chat"))}
                        </span>
                        <Show when={unread()}>
                          <UnreadIndicator label={t(msg("Unread"))} />
                        </Show>
                      </button>
                    )
                  }}
                </For>
              </div>
            </section>
          </Show>

          <Show when={directory().totalCount === 0 && !lane.isError()}>
            <p class="bot-status" role="status">
              {search().trim() ? (
                <T>No Discord channels or DMs match.</T>
              ) : (
                <T>No Discord chats synced yet.</T>
              )}
            </p>
          </Show>
        </div>
      </Show>

      <InfiniteListSentinel
        hasMore={lane.hasNextPage}
        isFetching={lane.isFetching}
        isError={lane.isError}
        fetchNext={() => void lane.fetchNextPage()}
        label={t(msg("Discord chats"))}
        quiet
      />
    </section>
  )
}
