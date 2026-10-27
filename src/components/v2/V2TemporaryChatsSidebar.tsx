import {
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { V2Icon } from "@/components/v2/V2Brand"
import { useTemporaryChatsStore } from "@/hooks/useTemporaryChatsStore"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  activeTemporaryChatID,
  clearTemporaryChats,
  formatTemporaryChatTimeLeft,
  removeTemporaryChat,
  setActiveTemporaryChatID,
  temporaryChats,
} from "@/lib/temporaryChats"

/**
 * The Temporary Chats surface's left rail: the chats still alive on this
 * device, each with the time it has left, plus the way to start another and
 * the way to wipe them all.
 *
 * Everything here is local state. There is no query and nothing to load, so
 * the rail can never suspend the shell.
 */
export default function V2TemporaryChatsSidebar(props: {
  onNavigate?: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  useTemporaryChatsStore()
  const chats = createMemo(() => temporaryChats())
  // One clock for the whole list, ticking once a minute so the "left" labels
  // count down without each row reading Date.now() on its own.
  const [now, setNow] = createSignal(Date.now())
  const tick = setInterval(() => setNow(Date.now()), 60 * 1000)
  onCleanup(() => clearInterval(tick))

  const openChat = (id: string): void => {
    setActiveTemporaryChatID(id)
    surfaces.openTemporaryChats()
    props.onNavigate?.()
  }

  const startNew = (): void => {
    setActiveTemporaryChatID(null)
    surfaces.openTemporaryChats({ focus: true })
    props.onNavigate?.()
  }

  return (
    <section class="v2-sidebar-section" aria-label="Temporary chats">
      <header class="v2-sidebar-section-header">
        <span>
          <strong>Temporary chats</strong>
          <small>Not saved to memory. Gone after a day.</small>
        </span>
      </header>

      <button
        type="button"
        class="v2-temporary-new"
        onClick={startNew}
        data-testid="temporary-chat-new"
      >
        <V2Icon name="chat-plus" />
        <span>New temporary chat</span>
      </button>

      <Switch>
        <Match when={chats().length === 0}>
          <p class="v2-sidebar-state">
            Chats you start here stay on this device and delete themselves after
            24 hours.
          </p>
        </Match>
        <Match when={true}>
          <ul class="v2-temporary-list">
            <For each={chats()}>
              {(chat) => (
                <li
                  class={[
                    "v2-temporary-row",
                    {
                      "is-active": activeTemporaryChatID() === chat.id,
                    },
                  ]}
                >
                  <button
                    type="button"
                    class="v2-temporary-open"
                    aria-current={
                      activeTemporaryChatID() === chat.id ? "page" : undefined
                    }
                    onClick={() => openChat(chat.id)}
                  >
                    <span class="v2-temporary-title">
                      {chat.title || "Temporary chat"}
                    </span>
                    <small class="v2-temporary-left">
                      {formatTemporaryChatTimeLeft(chat.expiresAt, now())} left
                    </small>
                  </button>
                  <button
                    type="button"
                    class="v2-temporary-remove"
                    aria-label={`Delete temporary chat “${chat.title || "Temporary chat"}”`}
                    onClick={() => removeTemporaryChat(chat.id)}
                  >
                    <V2Icon name="close" />
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Match>
      </Switch>

      <Show when={chats().length > 0}>
        <button
          type="button"
          class="v2-temporary-clear"
          onClick={() => clearTemporaryChats()}
        >
          Delete all temporary chats
        </button>
      </Show>
    </section>
  )
}
