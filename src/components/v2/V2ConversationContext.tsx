import { createMemo, For, Show } from "solid-js"
import { ArrowUpRight, Brain, ChevronRight, FileText, Link } from "lucide-solid"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { conversationContext } from "./conversationContextData"
import { msg, T, useT } from "@/i18n"
import "./V2ConversationContext.css"

export default function V2ConversationContext() {
  const history = useConversationHistory()
  const viewer = useArtifactViewer()
  const context = createMemo(() => conversationContext(history.messages()))
  const hasContent = () =>
    context().files.length +
      context().sources.length +
      context().recalled.length >
    0
  return (
    <div class="v2-conversation-context">
      <Show when={history.isLoading() && !hasContent()}>
        <p class="v2-context-note" role="status">
          <T>Loading chat details…</T>
        </p>
      </Show>
      <Show when={history.isError()}>
        <p class="v2-context-note" role="alert">
          <T>Chat details could not load.</T>{" "}
          <button type="button" onClick={() => history.refetch()}>
            <T>Try again</T>
          </button>
        </p>
      </Show>
      <Show when={!hasContent() && !history.isLoading() && !history.isError()}>
        <p class="v2-context-empty">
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
                class="v2-context-file"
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
              <a
                class="v2-context-source"
                href={source.url}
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
            )}
          </For>
        </section>
      </Show>
      <Show when={history.hasNextPage() || history.hasUnrevealedPages()}>
        <button
          class="v2-context-load-more"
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

export function V2ConversationMemories() {
  const t = useT()
  const history = useConversationHistory()
  const memories = useMemoryViewer()
  const context = createMemo(() => conversationContext(history.messages()))
  return (
    <div class="v2-conversation-context v2-context-memories">
      <Show when={context().recalled.length > 0}>
        <details class="v2-contact-resource-disclosure">
          <summary>
            <span class="v2-context-memories-label">
              <T>Memories used</T> <span>{context().recalled.length}</span>
            </span>
          </summary>
          <For each={context().recalled}>
            {(memory) => (
              <button
                class="v2-context-recall"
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
                <span class="v2-context-recall__icon" aria-hidden="true">
                  <Show when={memory.source} fallback={<Brain size={18} />}>
                    <ConnectorLogo
                      provider={memory.source?.toLowerCase()}
                      size={19}
                    />
                  </Show>
                </span>
                <span class="v2-context-recall__content">
                  <Show when={memory.title || memory.source}>
                    <strong>{memory.title || memory.source}</strong>
                  </Show>
                  <Show when={memory.preview}>
                    <span class="v2-context-recall__excerpt">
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
