import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { isSearchCardSession } from "@/api/sessions"
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import V2CreateControl from "@/components/v2/V2CreateSheet"
import V2ThreadRowMenu from "@/components/v2/V2ThreadRowMenu"
import { useThreads } from "@/hooks/useThreads"
import {
  groupConnectorSessions,
  loadCollapsedConnectorFolders,
  persistCollapsedConnectorFolders,
  ungroupedConnectorSessions,
} from "@/lib/connectorFolders"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

export default function V2ThreadList(props: {
  onNavigate?: () => void
  /**
   * Mobile renders this directory as the Chats surface itself, with no sidebar
   * in sight, so it carries its own Create button. The desktop sidebar exposes
   * New chat instead, while other creation remains with the owning surface.
   */
  showCreate?: boolean
}) {
  const { activeThreadId, isError, isPending, sessions } = useThreads()
  const surfaces = useSurfaceCoordinator()
  const [sourceScrollOverflow, setSourceScrollOverflow] = createSignal(false)
  let sourceFilters: HTMLDivElement | undefined
  let sourceResizeObserver: ResizeObserver | undefined
  const visibleSessions = createMemo(() =>
    sessions().filter(
      (session) =>
        session.id !== "main" &&
        session.type !== "external" &&
        !isSearchCardSession(session)
    )
  )
  const externalSessions = createMemo(() =>
    sessions().filter(
      (session) =>
        session.id !== "main" &&
        session.type === "external" &&
        !isSearchCardSession(session)
    )
  )
  // Connector-backed threads (metadata.provider set — Telegram, Slack, …)
  // fold into one section per service; sources with no connector origin keep
  // the loose chip row below.
  const connectorFolders = createMemo(() =>
    groupConnectorSessions(externalSessions())
  )
  const connectedSources = createMemo(() =>
    ungroupedConnectorSessions(externalSessions())
  )
  const [collapsedFolders, setCollapsedFolders] = createSignal<Set<string>>(
    loadCollapsedConnectorFolders()
  )
  const isFolderOpen = (key: string): boolean => !collapsedFolders().has(key)
  const toggleFolder = (key: string): void => {
    const next = new Set(collapsedFolders())
    if (next.has(key)) {
      next.delete(key)
    } else {
      next.add(key)
    }
    setCollapsedFolders(next)
    persistCollapsedConnectorFolders(next)
  }

  const readSourceScroll = (): void => {
    if (!sourceFilters) return
    const maxScroll = Math.max(
      0,
      sourceFilters.scrollWidth - sourceFilters.clientWidth
    )
    const hasOverflow = maxScroll > 1
    setSourceScrollOverflow(hasOverflow)
  }

  const handleSourceWheel = (event: WheelEvent): void => {
    if (!sourceFilters || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
      return
    }

    const maxScroll = Math.max(
      0,
      sourceFilters.scrollWidth - sourceFilters.clientWidth
    )
    if (maxScroll <= 1) return

    const deltaScale =
      event.deltaMode === 1
        ? 16
        : event.deltaMode === 2
          ? sourceFilters.clientWidth
          : 1
    const nextScrollLeft = Math.min(
      maxScroll,
      Math.max(0, sourceFilters.scrollLeft + event.deltaY * deltaScale)
    )

    if (nextScrollLeft === sourceFilters.scrollLeft) return

    event.preventDefault()
    sourceFilters.scrollLeft = nextScrollLeft
  }

  createEffect(() => {
    if (connectedSources().length === 0) {
      setSourceScrollOverflow(false)
      return
    }
    queueMicrotask(readSourceScroll)
  })

  onMount(() => {
    readSourceScroll()
    if (typeof ResizeObserver !== "undefined") {
      sourceResizeObserver = new ResizeObserver(readSourceScroll)
      if (sourceFilters) sourceResizeObserver.observe(sourceFilters)
    }
  })

  onCleanup(() => {
    sourceResizeObserver?.disconnect()
  })

  const openMain = (): void => {
    surfaces.openMainAgent()
    props.onNavigate?.()
  }

  const openSession = (sessionID: string): void => {
    surfaces.openThread(sessionID)
    props.onNavigate?.()
  }

  const openConnectedSource = (sessionID: string): void => {
    surfaces.openThread(sessionID)
    props.onNavigate?.()
  }

  return (
    <section class="v2-thread-directory" aria-label="Chats">
      <header>
        <span>Chats</span>
        <Show when={props.showCreate}>
          <V2CreateControl variant="compact" />
        </Show>
      </header>

      <Show
        when={connectorFolders().length > 0 || connectedSources().length > 0}
      >
        <section class="v2-connected-sources" aria-label="Connections">
          <p>Connections</p>
          <For each={connectorFolders()}>
            {(folder) => (
              <div class="v2-connector-folder">
                <button
                  type="button"
                  class="v2-connector-folder-header"
                  onClick={() => toggleFolder(folder.key)}
                  aria-expanded={isFolderOpen(folder.key)}
                  aria-controls={`v2-connector-folder-${folder.key}`}
                >
                  {/* Decorative: the folder name sits right beside it, so a
                      screen reader announcing "telegram logo Telegram" says
                      the same thing twice. */}
                  <span aria-hidden="true">
                    <ConnectorLogo logoKey={folder.logoKey} size={16} />
                  </span>
                  <span class="v2-connector-folder-label">{folder.label}</span>
                  <span class="v2-connector-folder-count">
                    {folder.sessions.length}
                  </span>
                  <span
                    class="v2-connector-folder-chevron"
                    classList={{ "is-open": isFolderOpen(folder.key) }}
                    aria-hidden="true"
                  >
                    <V2Icon name="forward" />
                  </span>
                </button>
                <Show when={isFolderOpen(folder.key)}>
                  <div
                    id={`v2-connector-folder-${folder.key}`}
                    class="v2-connector-folder-list"
                  >
                    <For each={folder.sessions}>
                      {(session) => (
                        <button
                          type="button"
                          class="v2-thread-row is-connector-thread"
                          classList={{
                            "is-selected":
                              mainSurface() === "chat" &&
                              activeThreadId() === session.id,
                          }}
                          onClick={() => openSession(session.id)}
                        >
                          {/* Decorative for the same reason, and louder: every
                              row in the folder carries the same mark, so it
                              prefixes "telegram logo" to all twelve names. */}
                          <span class="v2-thread-mark" aria-hidden="true">
                            <ConnectorLogo logoKey={folder.logoKey} size={14} />
                          </span>
                          <span>
                            <strong>{session.title || "Untitled chat"}</strong>
                            <small>
                              {formatThreadUpdatedAt(session.updatedAt)}
                            </small>
                          </span>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            )}
          </For>
          <Show when={connectedSources().length > 0}>
            <div
              ref={(element) => {
                sourceFilters = element
              }}
              class="v2-source-filters"
              classList={{ "has-overflow": sourceScrollOverflow() }}
              onWheel={handleSourceWheel}
            >
              <For each={connectedSources()}>
                {(session) => (
                  <button
                    type="button"
                    classList={{
                      "is-selected": activeThreadId() === session.id,
                    }}
                    aria-pressed={activeThreadId() === session.id}
                    title={`${session.status || "Connected"}; last sync ${formatSourceSync(session.updatedAt)}`}
                    onClick={() => openConnectedSource(session.id)}
                  >
                    <V2SourceIcon title={session.title} />
                    <span>{session.title || "Connected source"}</span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </section>
      </Show>

      <button
        type="button"
        class="v2-thread-row"
        classList={{
          "is-selected": mainSurface() === "chat" && activeThreadId() === null,
        }}
        onClick={openMain}
      >
        <span class="v2-thread-mark">
          <V2Glyph />
        </span>
        <span>
          <strong>Main Ditto</strong>
          <small>All conversations</small>
        </span>
      </button>

      <Show when={isPending()}>
        <div class="v2-thread-state" role="status">
          Loading conversations…
        </div>
      </Show>
      <Show when={isError() && visibleSessions().length === 0}>
        <div class="v2-thread-state">Conversations could not be loaded.</div>
      </Show>
      <Show when={!isPending() && !isError() && visibleSessions().length === 0}>
        <div class="v2-thread-state">New chats will appear here.</div>
      </Show>

      <For each={visibleSessions()}>
        {(session) => (
          // The menu is a sibling of the row, not a child: nesting a button
          // inside a button is invalid and would swallow the row's click.
          <div class="v2-thread-row-wrap">
            <button
              type="button"
              class="v2-thread-row"
              classList={{
                "is-selected":
                  mainSurface() === "chat" && activeThreadId() === session.id,
              }}
              onClick={() => openSession(session.id)}
            >
              <span class="v2-thread-mark">
                <V2Icon name="chat" />
              </span>
              <span>
                <strong>{session.title || "Untitled chat"}</strong>
                <small>{formatThreadUpdatedAt(session.updatedAt)}</small>
              </span>
            </button>
            <V2ThreadRowMenu session={session} onArchived={props.onNavigate} />
          </div>
        )}
      </For>
    </section>
  )
}

type V2SourceKind = "telegram" | "slack" | "gmail" | "messages" | "generic"

function sourceKindFromTitle(title: string): V2SourceKind {
  const normalized = title.trim().toLowerCase()
  if (/telegram|\btg\b/.test(normalized)) return "telegram"
  if (/slack/.test(normalized)) return "slack"
  if (/gmail|google mail/.test(normalized)) return "gmail"
  if (/imessage|messages/.test(normalized)) return "messages"
  return "generic"
}

function V2SourceIcon(props: { title: string }): JSX.Element {
  const kind = sourceKindFromTitle(props.title)
  return (
    <span class="v2-source-icon" data-source-kind={kind} aria-hidden="true">
      <Show
        when={kind !== "generic"}
        fallback={(props.title.trim().slice(0, 1) || "D").toUpperCase()}
      >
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

function formatSourceSync(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "unknown"
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

function formatThreadUpdatedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "Conversation"
  const elapsed = Date.now() - date.getTime()
  if (elapsed < 60_000) return "Updated just now"
  if (elapsed < 3_600_000) {
    return `Updated ${Math.max(1, Math.floor(elapsed / 60_000))} min ago`
  }
  if (elapsed < 86_400_000) return "Updated today"
  return `Updated ${date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })}`
}
