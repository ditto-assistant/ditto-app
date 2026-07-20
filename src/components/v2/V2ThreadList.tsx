import { createMemo, For, Show } from "solid-js"
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import { useThreads } from "@/hooks/useThreads"
import {
  mainSurface,
  requestMainAgent,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"

export default function V2ThreadList(props: { onNavigate?: () => void }) {
  const {
    activeThreadId,
    isError,
    isPending,
    sessions,
    setActiveThreadId,
    setEditingSession,
  } = useThreads()
  const modal = useModal()
  const visibleSessions = createMemo(() =>
    sessions().filter((session) => session.id !== "main")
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

  const openNewAgent = (): void => {
    setEditingSession(null)
    modal.createOpenHandler(ModalId.newThread)()
    props.onNavigate?.()
  }

  return (
    <section class="v2-thread-directory" aria-label="Chats and agents">
      <header>
        <span>Agents</span>
        <button type="button" onClick={openNewAgent} aria-label="New agent">
          <V2Icon name="plus" />
        </button>
      </header>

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
              <small>
                {session.type === "external"
                  ? "Connected source"
                  : "Ditto conversation"}
              </small>
            </span>
          </button>
        )}
      </For>
    </section>
  )
}
