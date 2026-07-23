import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import { useThreads } from "@/hooks/useThreads"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

export default function V2ThreadList(props: { onNavigate?: () => void }) {
  const { activeThreadId, isError, isPending, sessions } = useThreads()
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
      </header>

      <Show when={connectedSources().length > 0}>
        <section class="v2-connected-sources" aria-label="Connected sources">
          <p>Connected sources</p>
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
                  <V2Icon name="bolt" />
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
    </section>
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
