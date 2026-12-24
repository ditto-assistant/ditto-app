import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { ArrowUpRight, Brain, ChevronRight, FileText, Link } from "lucide-solid"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import {
  getDisambiguationHints,
  getProvenanceBadge,
  getTemporalBadge,
  hasChronologicalTrailContext,
} from "@/components/chat-message/memoryProvenance"
import { conversationContext } from "./conversationContextData"
import { msg, T, useT } from "@/i18n"
import {
  fileGroup,
  groupCounts,
  sourceGroup,
  sourceLabel,
} from "./conversationLibrary"
import { useDesktopAppLink } from "@/hooks/useDesktopAppLink"
import "./ConversationContext.css"

export default function ConversationContext(props: { threadId?: string } = {}) {
  const history = useConversationHistory()
  const viewer = useArtifactViewer()
  const context = createMemo(() => conversationContext(history.messages()))
  const t = useT()
  const [selection, setSelection] = createSignal<"files" | "links">()
  const [filter, setFilter] = createSignal("")
  const [limit, setLimit] = createSignal(4)
  const links = () =>
    (selection() ?? (context().files.length ? "files" : "links")) === "links"
  createEffect(
    () => props.threadId,
    () => {
      setSelection(undefined)
      setFilter("")
      setLimit(4)
    }
  )
  const labels = {
    images: () => t(msg("Images")),
    pages: () => t(msg("Web pages")),
    documents: () => t(msg("Documents")),
    tables: () => t(msg("Spreadsheets")),
    media: () => t(msg("Audio and video")),
    other: () => t(msg("Other files")),
  }
  const groups = createMemo(() =>
    links()
      ? groupCounts(context().sources.map(sourceGroup))
      : groupCounts(context().files.map(fileGroup))
  )
  const files = createMemo(() =>
    links()
      ? []
      : context().files.filter((f) => !filter() || fileGroup(f) === filter())
  )
  const sources = createMemo(() =>
    !links()
      ? []
      : context().sources.filter(
          (s) => !filter() || sourceGroup(s) === filter()
        )
  )
  const choose = (tab: "files" | "links", group = "") => {
    setSelection(tab)
    setFilter(group)
    setLimit(4)
  }
  const followDesktopLink = useDesktopAppLink()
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
        <section
          class="chat-library"
          aria-label={t(msg("Shared in this chat"))}
          onClick={followDesktopLink}
        >
          <div class="library-switch">
            <button
              type="button"
              aria-pressed={!links() ? "true" : "false"}
              onClick={() => choose("files")}
            >
              <T>Files</T> <span>{context().files.length}</span>
            </button>
            <button
              type="button"
              aria-pressed={links() ? "true" : "false"}
              onClick={() => choose("links")}
            >
              <T>Links</T> <span>{context().sources.length}</span>
            </button>
          </div>
          <Show when={groups().length > 1}>
            <div class="library-groups">
              <button
                type="button"
                aria-pressed={!filter() ? "true" : "false"}
                onClick={() => choose(links() ? "links" : "files")}
              >
                <T>Recent</T>
              </button>
              <For each={groups()} keyed={(entry) => entry[0]}>
                {(entry) => (
                  <button
                    type="button"
                    aria-pressed={filter() === entry()[0] ? "true" : "false"}
                    onClick={() =>
                      choose(links() ? "links" : "files", entry()[0])
                    }
                  >
                    {links()
                      ? entry()[0]
                      : labels[entry()[0] as keyof typeof labels]?.()}{" "}
                    <span>{entry()[1]}</span>
                  </button>
                )}
              </For>
            </div>
          </Show>
          <Show when={!files().length && !sources().length}>
            <p class="context-note">
              {links() ? (
                <T>No links in these messages.</T>
              ) : (
                <T>No files in these messages.</T>
              )}
            </p>
          </Show>
          <For each={files().slice(0, limit())}>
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
          <For each={sources().slice(0, limit())}>
            {(source) => (
              <a
                class="context-source"
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Link size={18} aria-hidden="true" />
                <span>
                  <strong>{sourceLabel(source)}</strong>
                  <small>{new URL(source.url).hostname}</small>
                </span>
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
          </For>
          <Show when={files().length + sources().length > 4}>
            <button
              class="context-load-more"
              type="button"
              onClick={() =>
                setLimit(
                  limit() < files().length + sources().length ? limit() + 12 : 4
                )
              }
            >
              {limit() < files().length + sources().length ? (
                <T>Show more</T>
              ) : (
                <T>Show less</T>
              )}
            </button>
          </Show>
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
  const hasTrailContext = createMemo(() =>
    hasChronologicalTrailContext(context().recalled)
  )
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
            {(memory) => {
              const provenance = () =>
                getProvenanceBadge(memory, t, { compact: true })
              const disambiguations = () => getDisambiguationHints(memory, t)
              const temporal = () =>
                getTemporalBadge(memory, hasTrailContext(), t)
              const metaLine = () =>
                [
                  memory.source,
                  memory.date?.split(/[T ]/)[0],
                  provenance()?.label,
                  ...disambiguations().map((hint) => hint.label),
                  temporal()?.label,
                ]
                  .filter(Boolean)
                  .join(" · ")
              return (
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
                      provenance()?.label,
                      ...disambiguations().map((hint) => hint.label),
                      temporal()?.label,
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
                    <Show when={metaLine()}>
                      <small>{metaLine()}</small>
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
              )
            }}
          </For>
        </details>
      </Show>
    </div>
  )
}
