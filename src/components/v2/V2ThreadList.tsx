import { createMemo, For, Show } from "solid-js"
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import { useThreads } from "@/hooks/useThreads"
import {
  mainSurface,
  requestMainAgent,
  setMainSurface,
} from "@/hooks/useHomeScreen"

export default function V2ThreadList(props: { onNavigate?: () => void }) {
  const { activeThreadId, isError, isPending, sessions, setActiveThreadId } =
    useThreads()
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

  const openMain = (): void => {
    requestMainAgent()
    setActiveThreadId(null)
    props.onNavigate?.()
  }

  const openSession = (sessionID: string): void => {
    setMainSurface("chat")
    setActiveThreadId(sessionID)
    props.onNavigate?.()
  }

  const openConnectedSource = (sessionID: string): void => {
    setMainSurface("chat")
    setActiveThreadId(sessionID)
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
          <div class="v2-source-filters">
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
