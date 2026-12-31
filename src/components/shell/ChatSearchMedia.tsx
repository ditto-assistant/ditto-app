import { ImageIcon, Search } from "lucide-solid"
import type { JSX } from "@solidjs/web"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Loading,
  Show,
} from "solid-js"
import { useAgentArtifactsInfinite } from "@/hooks/useAgentArtifacts"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { msg, T, useT } from "@/i18n"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { isImageArtifact, safeBrowserURL } from "@/lib/artifactTypes"
import {
  type ChatSearchHit,
  MIN_CHAT_SEARCH_LENGTH,
  searchChatMessages,
} from "@/lib/chatSearch"
import {
  CHAT_SCROLL_SELECTOR,
  revealElement,
} from "@/lib/chat/scrollController"
import { queryData } from "@/lib/queryData"
import {
  moveFocusFromPressed,
  scheduleRestoreFocusIfDropped,
} from "@/lib/restoreFocusIfDropped"
import { formatChatTimestamp } from "@/lib/time"
import ConversationContext from "./ConversationContext"
import { conversationContext } from "./conversationContextData"
import { isChatMedia } from "./conversationLibrary"
import { focusRequest, takeChatSearchRequest } from "./chatSearchRequest"
import "./ChatSearchMedia.css"

type ChatLibraryTab = "files" | "links" | "media"

// Room above a revealed message so it does not sit under the feed's edge.
const REVEAL_MARGIN_PX = 16
const highlightTimers = new WeakMap<
  HTMLElement,
  ReturnType<typeof setTimeout>
>()

/**
 * Brings the matched side of a message in the open chat into view and marks
 * it briefly. A whole pair can be taller than the feed, so the prompt or the
 * reply is the target, not the pair.
 */
export function revealChatMessage(
  messageId: string,
  role: ChatSearchHit["role"] = "assistant"
): boolean {
  const scroller = document.querySelector<HTMLElement>(CHAT_SCROLL_SELECTOR)
  const pair = scroller?.querySelector<HTMLElement>(
    `[data-message-id="${CSS.escape(messageId)}"]`
  )
  if (!scroller || !pair) return false
  const row =
    pair.querySelector<HTMLElement>(
      role === "user"
        ? ".chat-message-row.is-user"
        : ".chat-message-row:not(.is-user)"
    ) ?? pair
  revealElement(row, { block: "start", insetPx: REVEAL_MARGIN_PX })
  row.classList.add("is-search-target")
  // A second reveal of the same row restarts its highlight.
  clearTimeout(highlightTimers.get(row))
  highlightTimers.set(
    row,
    setTimeout(() => row.classList.remove("is-search-target"), 1600)
  )
  return true
}

/**
 * Search and library for the open chat (DITTO-1996). Typing matches its
 * messages on the client; with nothing typed, one set of tabs lists its files,
 * links and media. Chat attachments are stored under the chat's id, so the
 * agent artifact list scoped to that id is this chat's media.
 */
export default function ChatSearchMedia(props: {
  threadId: string
  onRevealMessage?: () => void
}): JSX.Element {
  const t = useT()
  const history = useConversationHistory()
  const [chosenTab, setTab] = createSignal<ChatLibraryTab>()
  const [query, setQuery] = createSignal("")
  let input: HTMLInputElement | undefined

  const context = createMemo(() => conversationContext(history.messages()))
  const firstTabWithContent = (): ChatLibraryTab => {
    const { files, sources } = context()
    if (files.some((file) => !isChatMedia(file, props.threadId))) return "files"
    if (sources.length > 0) return "links"
    return files.length > 0 ? "media" : "files"
  }
  // Until someone picks a tab, open on the one that has something in it.
  const activeTab = (): ChatLibraryTab => chosenTab() ?? firstTabWithContent()
  createEffect(
    () => props.threadId,
    () => {
      setTab(undefined)
      setQuery("")
    },
    { defer: true }
  )
  // Each header request opens its tab and focuses the field, including one
  // made while the panel was already open (Solid 2: the first argument is the
  // tracked source, the second the effect).
  createEffect(focusRequest, () => {
    const requested = takeChatSearchRequest()
    if (!requested) return
    if (requested === "messages")
      queueMicrotask(() => input?.focus({ preventScroll: true }))
    else {
      setQuery("")
      setTab(requested)
    }
  })

  const hits = createMemo(() => searchChatMessages(history.messages(), query()))
  const typing = () => query().trim().length > 0
  const searching = () => query().trim().length >= MIN_CHAT_SEARCH_LENGTH

  const searchOlder = async (event: MouseEvent) => {
    if (history.isFetchingNextPage()) return
    const button = event.currentTarget as HTMLButtonElement
    const keyboard = event.detail === 0 && document.activeElement === button
    const thread = props.threadId
    const term = query()
    await history.fetchNextPage()
    // Loading the last page removes the button. Leave pointer users and
    // anyone who has moved on to another search alone.
    if (keyboard)
      scheduleRestoreFocusIfDropped(() =>
        !button.isConnected && props.threadId === thread && query() === term
          ? input
          : undefined
      )
  }

  const openHit = (hit: ChatSearchHit) => {
    if (revealChatMessage(hit.messageId, hit.role)) props.onRevealMessage?.()
  }

  const tabs = (): { id: ChatLibraryTab; label: string }[] => [
    { id: "files", label: t(msg("Files")) },
    { id: "links", label: t(msg("Links")) },
    { id: "media", label: t(msg("Media")) },
  ]

  return (
    <section
      class="chat-search-media"
      aria-label={t(msg("Search this chat"))}
      data-testid="chat-search-media"
    >
      <label class="chat-search-media__field">
        <Search size={15} aria-hidden="true" />
        <input
          ref={(element) => {
            input = element
          }}
          type="search"
          value={query()}
          placeholder={t(msg("Search this chat"))}
          aria-label={t(msg("Search this chat"))}
          onInput={(event) => setQuery(event.currentTarget.value)}
        />
      </label>
      <div class="chat-search-media__body">
        <Show when={typing()}>
          <Show when={history.isError()}>
            <p class="context-note" role="alert">
              <T>Chat details could not load.</T>{" "}
              <button
                type="button"
                onClick={(event) => {
                  if (document.activeElement === event.currentTarget)
                    moveFocusFromPressed(event, { field: input })
                  void history.refetch()
                }}
              >
                <T>Try again</T>
              </button>
            </p>
          </Show>
          <Show
            when={searching()}
            fallback={
              <p class="chat-search-media__hint">
                <T>Keep typing to search this chat.</T>
              </p>
            }
          >
            <Show
              when={hits().length > 0}
              fallback={
                <Show when={!history.isError()}>
                  <p class="chat-search-media__hint" role="status">
                    <Show
                      when={history.isLoading() || history.isFetching()}
                      fallback={<T>No messages match.</T>}
                    >
                      <T>Loading chat details…</T>
                    </Show>
                  </p>
                </Show>
              }
            >
              <p class="chat-search-media__hint" role="status">
                {hits().length === 1
                  ? t(msg("1 match"))
                  : t(msg("{{count}} matches"), { count: hits().length })}
              </p>
              <ul class="chat-search-media__hits">
                <For each={hits()}>
                  {(hit) => (
                    <li>
                      <button type="button" onClick={() => openHit(hit)}>
                        <small>
                          {hit.role === "user"
                            ? t(msg("You"))
                            : t(msg("Reply"))}{" "}
                          · {formatChatTimestamp(hit.timestamp)}
                        </small>
                        <span>
                          {hit.before}
                          <mark>{hit.match}</mark>
                          {hit.after}
                        </span>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </Show>
          <Show when={searching() && history.hasNextPage()}>
            <button
              type="button"
              class="context-load-more"
              {...busyControlAttrs(history.isFetchingNextPage())}
              onClick={(event) => void searchOlder(event)}
            >
              {history.isFetchingNextPage() ? (
                <T>Loading older messages…</T>
              ) : (
                <T>Search older messages</T>
              )}
            </button>
          </Show>
        </Show>
        <Show when={!typing()}>
          <div
            class="chat-search-media__tabs"
            role="group"
            aria-label={t(msg("Show"))}
          >
            <For each={tabs()}>
              {(item) => (
                <button
                  type="button"
                  aria-pressed={activeTab() === item.id ? "true" : "false"}
                  class={{ "is-active": activeTab() === item.id }}
                  onClick={() => setTab(item.id)}
                >
                  {item.label}
                </button>
              )}
            </For>
          </div>
          <Show
            when={activeTab() === "media"}
            fallback={
              <Loading
                fallback={
                  <p class="chat-search-media__hint" role="status">
                    <T>Loading context…</T>
                  </p>
                }
              >
                <ConversationContext
                  threadId={props.threadId}
                  view={activeTab() === "links" ? "links" : "files"}
                />
              </Loading>
            }
          >
            <ChatMedia threadId={props.threadId} />
          </Show>
        </Show>
      </div>
    </section>
  )
}

function ChatMedia(props: { threadId: string }): JSX.Element {
  const t = useT()
  const viewer = useArtifactViewer()
  const query = useAgentArtifactsInfinite(
    () => props.threadId,
    () => ({ kind: "image" }),
    () => 30
  )
  let grid: HTMLDivElement | undefined
  let loadButton: HTMLButtonElement | undefined
  const loadMedia = async (event: MouseEvent) => {
    if (query.isFetching) return
    const button = event.currentTarget as HTMLButtonElement
    const keyboard = event.detail === 0 && document.activeElement === button
    const thread = props.threadId
    if (query.isError && !query.isFetchNextPageError) await query.refetch()
    else await query.fetchNextPage()
    if (!keyboard) return
    // A retry or final page can remove the button. Don't open the phone keyboard.
    scheduleRestoreFocusIfDropped(() => {
      if (
        button.isConnected ||
        !grid?.isConnected ||
        grid.closest("[hidden], [inert]") ||
        thread !== props.threadId
      )
        return
      if (loadButton?.isConnected) return loadButton
      return grid
        .closest(".chat-search-media")
        ?.querySelector<HTMLButtonElement>(
          '.chat-search-media__tabs button[aria-pressed="true"]'
        )
    })
  }
  const items = createMemo(() => {
    // A failed next page keeps earlier pages but isn't a refetch error.
    if (query.isPending) return []
    const data = query.isFetchNextPageError ? query.data : queryData(query)
    return (data?.pages.flatMap((page) => page.items) ?? []).filter(
      (artifact) => isImageArtifact(artifact)
    )
  })
  return (
    <>
      <Show when={query.isPending}>
        <p class="chat-search-media__hint" role="status">
          <T>Loading media…</T>
        </p>
      </Show>
      <Show when={query.isError}>
        <p class="chat-search-media__hint" role="alert">
          <T>Couldn’t load this chat’s media.</T>
        </p>
      </Show>
      <Show
        when={
          !query.isPending &&
          !query.isError &&
          !query.hasNextPage &&
          items().length === 0
        }
      >
        <p class="chat-search-media__hint">
          <T>Images sent in this chat will appear here.</T>
        </p>
      </Show>
      <div
        class="chat-search-media__artifacts"
        ref={(element) => {
          grid = element
        }}
      >
        <For each={items()} keyed={(artifact) => artifact.id}>
          {(artifact) => (
            <button
              type="button"
              aria-label={t(msg("Open {{name}}"), {
                name: artifact().title || artifact().path,
              })}
              onClick={() => viewer.viewArtifact(artifact().id, props.threadId)}
            >
              <Show
                when={safeBrowserURL(
                  artifact().previewURL ||
                    artifact().fileURL ||
                    artifact().downloadURL
                )}
                fallback={<ImageIcon size={20} aria-hidden="true" />}
              >
                {(url) => (
                  <img src={url()} alt="" loading="lazy" decoding="async" />
                )}
              </Show>
            </button>
          )}
        </For>
      </div>
      <Show when={query.hasNextPage || query.isError}>
        <button
          ref={(element) => {
            loadButton = element
          }}
          type="button"
          class="context-load-more"
          {...busyControlAttrs(query.isFetching)}
          onClick={(event) => void loadMedia(event)}
        >
          {query.isFetching
            ? t(msg("Loading more…"))
            : query.isError
              ? t(msg("Try again"))
              : t(msg("Load more"))}
        </button>
      </Show>
    </>
  )
}
