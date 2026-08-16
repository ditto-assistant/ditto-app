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
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import V2CreateControl from "@/components/v2/V2CreateSheet"
import { useThreads } from "@/hooks/useThreads"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

export default function V2ThreadList(props: {
  onNavigate?: () => void
  /**
   * Mobile renders this directory as the Chats surface itself, with no sidebar
   * in sight, so it carries its own Create button. The sidebars already have
   * one in their command area and must not show a second.
   */
  showCreate?: boolean
}) {
  const {
    activeThreadId,
    fetchNextPage,
    hasNextPage,
    isError,
    isFetchingNextPage,
    isPending,
    sessions,
  } = useThreads()
  const surfaces = useSurfaceCoordinator()
  const [sourceScrollActive, setSourceScrollActive] = createSignal(false)
  const [sourceScrollOverflow, setSourceScrollOverflow] = createSignal(false)
  const [sourceScrollProgress, setSourceScrollProgress] = createSignal(0.5)
  let sourceFilters: HTMLDivElement | undefined
  let sourceScrollIdleTimer: number | undefined
  let sourceResizeObserver: ResizeObserver | undefined
  const visibleSessions = createMemo(() =>
    sessions().filter(
      (session) => session.id !== "main" && session.type !== "external"
    )
  )
  const connectedSources = createMemo(() =>
    sessions().filter(
      (session) => session.id !== "main" && session.type === "external"
    )
  )

  const readSourceScroll = (active: boolean): void => {
    if (!sourceFilters) return
    const maxScroll = Math.max(
      0,
      sourceFilters.scrollWidth - sourceFilters.clientWidth
    )
    const hasOverflow = maxScroll > 1
    setSourceScrollOverflow(hasOverflow)

    if (!hasOverflow) {
      setSourceScrollActive(false)
      setSourceScrollProgress(0.5)
      return
    }

    if (active) {
      setSourceScrollActive(true)
      setSourceScrollProgress(
        Math.min(1, Math.max(0, sourceFilters.scrollLeft / maxScroll))
      )
    }
  }

  const handleSourceScroll = (): void => {
    readSourceScroll(true)
    window.clearTimeout(sourceScrollIdleTimer)
    sourceScrollIdleTimer = window.setTimeout(() => {
      setSourceScrollActive(false)
      setSourceScrollProgress(0.5)
    }, 480)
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
    handleSourceScroll()
  }

  createEffect(() => {
    if (connectedSources().length === 0) {
      setSourceScrollActive(false)
      setSourceScrollOverflow(false)
      setSourceScrollProgress(0.5)
      return
    }
    queueMicrotask(() => readSourceScroll(false))
  })

  onMount(() => {
    readSourceScroll(false)
    if (typeof ResizeObserver !== "undefined") {
      sourceResizeObserver = new ResizeObserver(() => readSourceScroll(false))
      if (sourceFilters) sourceResizeObserver.observe(sourceFilters)
    }
  })

  onCleanup(() => {
    window.clearTimeout(sourceScrollIdleTimer)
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

      <Show when={connectedSources().length > 0}>
        <section class="v2-connected-sources" aria-label="Connections">
          <p>Connections</p>
          <div
            ref={(element) => {
              sourceFilters = element
            }}
            class="v2-source-filters"
            onScroll={handleSourceScroll}
            onWheel={handleSourceWheel}
          >
            <For each={connectedSources()}>
              {(session) => (
                <button
                  type="button"
                  classList={{ "is-selected": activeThreadId() === session.id }}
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
          <Show when={sourceScrollOverflow()}>
            <span
              class="v2-source-scroll-indicator"
              classList={{ "is-active": sourceScrollActive() }}
              style={`--v2-source-scroll-progress: ${sourceScrollProgress()}`}
              aria-hidden="true"
            >
              <span />
            </span>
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
              <small>Ditto conversation</small>
            </span>
          </button>
        )}
      </For>

      <Show when={hasNextPage()}>
        <button
          type="button"
          class="v2-thread-row"
          disabled={isFetchingNextPage()}
          onClick={() => void fetchNextPage()}
        >
          <span class="v2-thread-mark" aria-hidden="true">
            <V2Icon name="chat" />
          </span>
          <span>
            <strong>
              {isFetchingNextPage() ? "Loading more chats…" : "Load more chats"}
            </strong>
            <small>Show older conversations</small>
          </span>
        </button>
      </Show>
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
