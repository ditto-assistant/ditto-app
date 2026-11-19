import { createMemo, createSignal, For, Show } from "solid-js"
import { ArrowUpRight, Brain, ChevronRight, FileText, Link } from "lucide-solid"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useDesktopExternalLink } from "@/hooks/useDesktopExternalLink"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { copyTextToClipboard } from "@/lib/clipboard"
import { conversationContext } from "./conversationContextData"
import { msg, T, useT } from "@/i18n"
import "./ConversationContext.css"

export default function ConversationContext() {
  const history = useConversationHistory()
  const viewer = useArtifactViewer()
  const t = useT()
  const [linkFeedback, setLinkFeedback] = createSignal<{
    url: string
    message: string
  }>()
  // The app toaster is hidden while this drawer is open.
  const openDesktopLink = useDesktopExternalLink((url) =>
    setLinkFeedback({ url, message: t(msg("Couldn't open this link.")) })
  )
  const copySource = async (url: string) => {
    const feedback = linkFeedback()
    if (feedback?.url !== url) return
    const copied = await copyTextToClipboard(url)
    if (linkFeedback() !== feedback) return
    setLinkFeedback({
      url,
      message: copied
        ? t(msg("Link copied"))
        : t(msg("Failed to copy to clipboard")),
    })
  }
  const context = createMemo(() => conversationContext(history.messages()))
  const hasContent = () =>
    context().files.length +
      context().sources.length +
      context().recalled.length >
    0
  return (
    <div class="conversation-context">
      <Show when={history.isLoading() && !hasContent()}>
        <p class="context-note" role="status">
          <T>Loading chat details…</T>
        </p>
      </Show>
      <Show when={history.isError()}>
        <p class="context-note" role="alert">
          <T>Chat details could not load.</T>{" "}
          <button type="button" onClick={() => history.refetch()}>
            <T>Try again</T>
          </button>
        </p>
      </Show>
      <Show when={!hasContent() && !history.isLoading() && !history.isError()}>
        <p class="context-empty">
          <Show
            when={history.hasNextPage() || history.hasUnrevealedPages()}
            fallback={
              <T>No files, links, or memories used in this chat yet.</T>
            }
          >
            <T>No files, links, or memories in the loaded messages.</T>
          </Show>
        </p>
      </Show>
      <Show when={context().files.length + context().sources.length > 0}>
        <section aria-labelledby="v2-context-files-heading">
          <h3 id="v2-context-files-heading">
            <T>Files & links</T>{" "}
            <span>{context().files.length + context().sources.length}</span>
          </h3>
          <For each={context().files}>
            {(file) => (
              <button
                type="button"
                class="context-file"
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true })
                  viewer.viewArtifact(file.id, file.agentId)
                }}
              >
                <FileText size={19} aria-hidden="true" />
                <span>
                  <strong>{file.title}</strong>
                  <small>
                    {file.origin === "created" ? (
                      <T>Created here</T>
                    ) : file.origin === "attached" ? (
                      <T>Attached</T>
                    ) : (
                      <T>Referenced</T>
                    )}
                  </small>
                </span>
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            )}
          </For>
          <For each={context().sources}>
            {(source) => (
              <>
                <a
                  class="context-source"
                  href={source.url}
                  onClick={openDesktopLink}
                  onAuxClick={openDesktopLink}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Link size={18} aria-hidden="true" />
                  <span>
                    <strong>{source.title}</strong>
                    <Show when={source.title !== new URL(source.url).hostname}>
                      <small>{new URL(source.url).hostname}</small>
                    </Show>
                  </span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>
                <Show when={linkFeedback()?.url === source.url}>
                  <div class="flex flex-wrap items-center gap-x-2 px-2 pb-1 text-xs">
                    <span role="status">{linkFeedback()?.message}</span>
                    <button
                      type="button"
                      class="font-medium text-primary underline focus-visible:outline-2"
                      onClick={() => void copySource(source.url)}
                    >
                      <T>Copy link</T>
                    </button>
                  </div>
                </Show>
              </>
            )}
          </For>
        </section>
      </Show>
      <Show when={history.hasNextPage() || history.hasUnrevealedPages()}>
        <button
          class="context-load-more"
          type="button"
          disabled={history.isFetchingNextPage()}
          onClick={() => history.fetchNextPage()}
        >
          {history.isFetchingNextPage() ? (
            <T>Loading older messages…</T>
          ) : (
            <T>Include older messages</T>
          )}
        </button>
      </Show>
    </div>
  )
}

export function ConversationMemories() {
  const t = useT()
  const history = useConversationHistory()
  const memories = useMemoryViewer()
  const context = createMemo(() => conversationContext(history.messages()))
  return (
    <div class="conversation-context context-memories">
      <Show when={context().recalled.length > 0}>
        <details class="contact-resource-disclosure">
          <summary>
            <span class="context-memories-label">
              <T>Memories used</T> <span>{context().recalled.length}</span>
            </span>
          </summary>
          <For each={context().recalled}>
            {(memory) => (
              <button
                class="context-recall"
                type="button"
                aria-label={
                  [
                    memory.title ||
                      (!memory.preview && !memory.source
                        ? t(msg("Open memory"))
                        : undefined),
                    memory.source,
                    memory.date?.split(/[T ]/)[0],
                    memory.preview,
                  ]
                    .filter(Boolean)
                    .join(", ") || undefined
                }
                onClick={() => memories.viewMemory(memory.id)}
              >
                <span class="context-recall__icon" aria-hidden="true">
                  <Show when={memory.source} fallback={<Brain size={18} />}>
                    <ConnectorLogo
                      provider={memory.source?.toLowerCase()}
                      size={19}
                    />
                  </Show>
                </span>
                <span class="context-recall__content">
                  <Show when={memory.title || memory.source}>
                    <strong>{memory.title || memory.source}</strong>
                  </Show>
                  <Show when={memory.preview}>
                    <span class="context-recall__excerpt">
                      {memory.preview}
                    </span>
                  </Show>
                  <Show when={memory.source || memory.date}>
                    <small>
                      {[memory.source, memory.date?.split(/[T ]/)[0]]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </Show>
                  <Show
                    when={!memory.preview && !memory.title && !memory.source}
                  >
                    <span>
                      <T>Open memory</T>
                    </span>
                  </Show>
                </span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            )}
          </For>
        </details>
      </Show>
    </div>
  )
}
