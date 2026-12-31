import { createMemo, createSignal, For, onSettled, Show } from "solid-js"
import { BrandIcon } from "@/components/shell/Brand"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { msg, T, useT } from "@/i18n"
import type { DesktopLocalChatHistory } from "@/types/desktopCapabilities"
import { readSignedOutChats } from "./signedOutChats"
import "./SignedOutChatsDialog.css"

/** Reads, and only reads, the chats made in this app while signed out. */
export default function SignedOutChatsDialog(props: {
  uid: string
  onClose: () => void
}) {
  const t = useT()
  const [history, setHistory] = createSignal<DesktopLocalChatHistory | null>(
    null
  )
  const [selectedId, setSelectedId] = createSignal<string | null>(null)
  const [failed, setFailed] = createSignal(false)
  const [query, setQuery] = createSignal("")
  let latest = 0

  const load = async (sessionId?: string) => {
    const request = ++latest
    setFailed(false)
    if (sessionId) setSelectedId(sessionId)
    const result = await readSignedOutChats(props.uid, sessionId)
    // A chat picked later wins over one still loading.
    if (request !== latest) return
    if (!result) {
      setFailed(true)
      return
    }
    setHistory(result)
    setSelectedId(result.activeSession)
  }
  onSettled(() => {
    void load()
  })

  const sessions = createMemo(() => {
    const wanted = query().trim().toLowerCase()
    const all = history()?.sessions ?? []
    return wanted
      ? all.filter((chat) => (chat.title ?? "").toLowerCase().includes(wanted))
      : all
  })
  /** Never one chat's messages under another chat's selected row. */
  const messages = () =>
    history()?.activeSession === selectedId() ? history()?.messages : undefined

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent class="signed-out-chats sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            <T>Local chats</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Chats from when you were signed out. They are saved on this
              computer, not in your Ditto account. Log out to continue one.
            </T>
          </DialogDescription>
        </DialogHeader>
        <Show when={failed()}>
          <div role="alert" class="signed-out-chats__note">
            <p>
              <T>Couldn't read the chats on this computer.</T>
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void load(selectedId() ?? undefined)}
            >
              <T>Try again</T>
            </Button>
          </div>
        </Show>
        <Show when={history()}>
          <div class="signed-out-chats__panes">
            <nav
              class="signed-out-chats__list"
              aria-label={t(msg("Local chats"))}
            >
              <label class="directory-search">
                <BrandIcon name="search" size={15} />
                <input
                  type="search"
                  class="directory-search-input"
                  value={query()}
                  onInput={(event) => setQuery(event.currentTarget.value)}
                  placeholder={t(msg("Search chats"))}
                  aria-label={t(msg("Search chats"))}
                />
              </label>
              <Show
                when={sessions().length > 0}
                fallback={
                  <p class="signed-out-chats__note">
                    <T>No chats match.</T>
                  </p>
                }
              >
                <For each={sessions()} keyed={(chat) => chat.session_id}>
                  {(chat) => (
                    <button
                      type="button"
                      class="signed-out-chats__row"
                      aria-current={
                        chat().session_id === selectedId() ? "true" : undefined
                      }
                      onClick={() => void load(chat().session_id)}
                    >
                      <span>
                        {chat().title || t(msg("Local conversation"))}
                      </span>
                      <small>
                        {new Date(chat().updated_at).toLocaleDateString()}
                      </small>
                    </button>
                  )}
                </For>
              </Show>
            </nav>
            <div
              class="signed-out-chats__messages"
              role="region"
              aria-label={t(msg("Messages"))}
              tabindex="0"
            >
              <For each={messages() ?? []} keyed={(message) => message.id}>
                {(message) => (
                  <article
                    class="signed-out-chats__message"
                    data-role={message().role}
                  >
                    <strong>
                      {message().role === "user"
                        ? t(msg("You"))
                        : t(msg("Ditto"))}
                    </strong>
                    <Show
                      when={message().role === "assistant"}
                      fallback={
                        <p class="whitespace-pre-wrap break-words">
                          {message().content}
                        </p>
                      }
                    >
                      <div class="prose dark:prose-invert max-w-none">
                        <MarkdownRenderer math disableDittoLinks>
                          {message().content}
                        </MarkdownRenderer>
                      </div>
                    </Show>
                  </article>
                )}
              </For>
            </div>
          </div>
        </Show>
      </DialogContent>
    </Dialog>
  )
}
