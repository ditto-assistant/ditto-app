import { FileText, ImageIcon, Search } from "lucide-solid"
import type { JSX } from "@solidjs/web"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { useAgentArtifactsInfinite } from "@/hooks/useAgentArtifacts"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { msg, T, useT } from "@/i18n"
import { isImageArtifact, safeBrowserURL } from "@/lib/artifactTypes"
import {
  type ChatSearchHit,
  MIN_CHAT_SEARCH_LENGTH,
  searchChatMessages,
} from "@/lib/chatSearch"
import { queryData } from "@/lib/queryData"
import { scrollGuardedTo } from "@/lib/scroll-reset-guard"
import { formatChatTimestamp } from "@/lib/time"
import {
  type ChatSearchMediaTab,
  focusRequest,
  takeChatSearchRequest,
} from "./chatSearchRequest"
import "./ChatSearchMedia.css"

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
  const scroller = document.querySelector<HTMLElement>(".messages-scroll-view")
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
  // The feed's reset guard would put a reveal of the first message (scrolled
  // to the top) back where the reader was, so it is told this is on purpose.
  const offset =
    row.getBoundingClientRect().top - scroller.getBoundingClientRect().top
  scrollGuardedTo(scroller, scroller.scrollTop + offset - REVEAL_MARGIN_PX)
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
 * Search and media for the open chat (DITTO-1996): its messages matched on
 * the client, and the images and files sent in it. Chat attachments are
 * stored under the chat's id, so the agent artifact list scoped to that id
 * is this chat's media.
 */
export default function ChatSearchMedia(props: {
  threadId: string
  onRevealMessage?: () => void
}): JSX.Element {
  const t = useT()
  const history = useConversationHistory()
  const [tab, setTab] = createSignal<ChatSearchMediaTab>("messages")
  const [query, setQuery] = createSignal("")
  let input: HTMLInputElement | undefined

  const activeTab = tab
  const selectTab = (next: ChatSearchMediaTab) => setTab(next)
  // Each header request opens its tab and focuses the field, including one
  // made while the panel was already open (Solid 2: the first argument is the
  // tracked source, the second the effect).
  createEffect(focusRequest, () => {
    const requested = takeChatSearchRequest()
    if (!requested) return
    setTab(requested)
    if (requested === "messages")
      queueMicrotask(() => input?.focus({ preventScroll: true }))
  })

  const hits = createMemo(() => searchChatMessages(history.messages(), query()))
  const searching = () => query().trim().length >= MIN_CHAT_SEARCH_LENGTH

  const openHit = (hit: ChatSearchHit) => {
    if (revealChatMessage(hit.messageId, hit.role)) props.onRevealMessage?.()
  }

  const tabs = (): { id: ChatSearchMediaTab; label: string }[] => [
    { id: "messages", label: t(msg("Messages")) },
    { id: "media", label: t(msg("Media")) },
    { id: "files", label: t(msg("Files")) },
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
          onInput={(event) => {
            setQuery(event.currentTarget.value)
            if (activeTab() !== "messages") selectTab("messages")
          }}
        />
      </label>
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
              onClick={() => selectTab(item.id)}
            >
              {item.label}
            </button>
          )}
        </For>
      </div>
      <div class="chat-search-media__body">
        <Show when={activeTab() === "messages"}>
          <Show
            when={searching()}
            fallback={
              <p class="chat-search-media__hint">
                <T>Type to search the messages in this chat.</T>
              </p>
            }
          >
            <Show
              when={hits().length > 0}
              fallback={
                <p class="chat-search-media__hint" role="status">
                  <T>No messages match.</T>
                </p>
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
            <Button
              variant="outline"
              class="min-h-11 w-full"
              onClick={() => void history.fetchNextPage()}
            >
              <T>Search older messages</T>
            </Button>
          </Show>
        </Show>
        <Show when={activeTab() === "media"}>
          <ChatArtifacts threadId={props.threadId} mode="media" />
        </Show>
        <Show when={activeTab() === "files"}>
          <ChatArtifacts threadId={props.threadId} mode="files" />
        </Show>
      </div>
    </section>
  )
}

function ChatArtifacts(props: {
  threadId: string
  mode: "media" | "files"
}): JSX.Element {
  const t = useT()
  const viewer = useArtifactViewer()
  const query = useAgentArtifactsInfinite(
    () => props.threadId,
    () =>
      props.mode === "media" ? { kind: "image" } : { surface: "documents" },
    () => 30
  )
  const items = createMemo(() => {
    const all = queryData(query)?.pages.flatMap((page) => page.items) ?? []
    return props.mode === "media"
      ? all.filter((artifact) => isImageArtifact(artifact))
      : all.filter((artifact) => !isImageArtifact(artifact))
  })
  return (
    <>
      <Show when={query.isPending}>
        <p class="chat-search-media__hint" role="status">
          {props.mode === "media"
            ? t(msg("Loading media…"))
            : t(msg("Loading files…"))}
        </p>
      </Show>
      <Show when={query.isError && items().length === 0}>
        <p class="chat-search-media__hint" role="alert">
          {props.mode === "media"
            ? t(msg("Couldn’t load this chat’s media."))
            : t(msg("Couldn’t load this chat’s files."))}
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
          {props.mode === "media"
            ? t(msg("Images sent in this chat will appear here."))
            : t(msg("Files sent in this chat will appear here."))}
        </p>
      </Show>
      <div
        class={[
          "chat-search-media__artifacts",
          { "is-media": props.mode === "media" },
        ]}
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
                when={
                  props.mode === "media" &&
                  safeBrowserURL(
                    artifact().previewURL ||
                      artifact().fileURL ||
                      artifact().downloadURL
                  )
                }
                fallback={
                  props.mode === "media" ? (
                    <ImageIcon size={20} aria-hidden="true" />
                  ) : (
                    <FileText size={18} aria-hidden="true" />
                  )
                }
              >
                {(url) => (
                  <img src={url()} alt="" loading="lazy" decoding="async" />
                )}
              </Show>
              <Show when={props.mode === "files"}>
                <span>
                  <strong>{artifact().title || artifact().path}</strong>
                  <small>{artifact().path}</small>
                </span>
              </Show>
            </button>
          )}
        </For>
      </div>
      <Show when={query.hasNextPage}>
        <Button
          variant="outline"
          class="min-h-11 w-full"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage
            ? t(msg("Loading more…"))
            : t(msg("Load more"))}
        </Button>
      </Show>
    </>
  )
}
