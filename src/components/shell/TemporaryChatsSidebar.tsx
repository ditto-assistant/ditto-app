import { removesListItem } from "@/lib/doubleClick"
import {
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { BrandIcon } from "@/components/shell/Brand"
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
export default function TemporaryChatsSidebar(props: {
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
    <section class="sidebar-section" aria-label="Temporary chats">
      <header class="sidebar-section-header">
        <span>
          <strong>Temporary chats</strong>
          <small>Not saved to memory.</small>
        </span>
      </header>

      <button
        type="button"
        class="temporary-new"
        onClick={startNew}
        data-testid="temporary-chat-new"
      >
        <BrandIcon name="chat-plus" />
        <span>New temporary chat</span>
      </button>

      <Switch>
        <Match when={chats().length === 0}>
          <p class="sidebar-state">
            Chat history is kept only on this device. Ditto deletes it after 24
            hours, or the next time you open the app after that. Files Ditto
            creates, screenshots it takes, requests you're asked to approve and
            what you confirm, connect or save are kept on our servers.
          </p>
        </Match>
        <Match when={true}>
          <ul class="temporary-list">
            <For each={chats()}>
              {(chat) => (
                <li
                  class={[
                    "temporary-row",
                    {
                      "is-active": activeTemporaryChatID() === chat.id,
                    },
                  ]}
                >
                  <button
                    type="button"
                    class="temporary-open"
                    aria-current={
                      activeTemporaryChatID() === chat.id ? "page" : undefined
                    }
                    onClick={() => openChat(chat.id)}
                  >
                    <span class="temporary-title">
                      {chat.title || "Temporary chat"}
                    </span>
                    <small class="temporary-left">
                      {formatTemporaryChatTimeLeft(chat.expiresAt, now())} left
                    </small>
                  </button>
                  <button
                    ref={removesListItem}
                    type="button"
                    class="temporary-remove"
                    aria-label={`Delete temporary chat “${chat.title || "Temporary chat"}”`}
                    onClick={() => removeTemporaryChat(chat.id)}
                  >
                    <BrandIcon name="close" />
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
          class="temporary-clear"
          onClick={() => clearTemporaryChats()}
        >
          Delete all temporary chats
        </button>
      </Show>
    </section>
  )
}
