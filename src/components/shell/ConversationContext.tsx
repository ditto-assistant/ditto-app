import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  Show,
} from "solid-js"
import {
  ArrowUpRight,
  Brain,
  ChevronRight,
  FileText,
  ImageIcon,
  Link,
} from "lucide-solid"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useAgentArtifactsInfinite } from "@/hooks/useAgentArtifacts"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import {
  getDisambiguationHints,
  getProvenanceBadge,
  getTemporalBadge,
  hasChronologicalTrailContext,
} from "@/components/chat-message/memoryProvenance"
import {
  conversationContext,
  type ConversationFile,
} from "./conversationContextData"
import { msg, T, useT } from "@/i18n"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { isImageArtifact } from "@/lib/artifactTypes"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { queryData } from "@/lib/queryData"
import { watchSideEdges } from "@/lib/scrollEdges"
import {
  fileGroup,
  groupCounts,
  isChatMedia,
  sourceGroup,
  sourceLabel,
} from "./conversationLibrary"
import { useDesktopAppLink } from "@/hooks/useDesktopAppLink"
import "./ConversationContext.css"

/**
 * One tab of the chat's library: the files or the links in this chat. Files
 * joins the ones its messages mention with the ones stored under the chat, so
 * each file is listed once.
 */
export default function ConversationContext(props: {
  threadId: string
  view: "files" | "links"
}) {
  const history = useConversationHistory()
  const viewer = useArtifactViewer()
  const context = createMemo(() => conversationContext(history.messages()))
  const t = useT()
  const [filter, setFilter] = createSignal("")
  const [limit, setLimit] = createSignal(4)
  let groupRow: HTMLDivElement | undefined
  let fileAction: HTMLButtonElement | undefined
  const links = () => props.view === "links"
  const stored = useAgentArtifactsInfinite(
    () => props.threadId,
    () => ({ surface: "documents" }),
    () => 30,
    { enabled: () => !links() }
  )
  createEffect(
    () => [props.threadId, props.view],
    () => {
      setFilter("")
      setLimit(4)
      // The same row now holds other groups: start at the picked "Recent".
      if (groupRow) groupRow.scrollLeft = 0
    }
  )
  const loadWithFocus = async (
    event: MouseEvent,
    load: () => Promise<unknown>
  ) => {
    const button = event.currentTarget as HTMLButtonElement
    const keyboard = event.detail === 0 && document.activeElement === button
    const context = button.closest(".conversation-context")
    const thread = props.threadId
    const view = props.view
    await load()
    if (!keyboard) return
    // A retry or final page can remove its button. Prefer a remaining retry,
    // then the active tab so we never bring up the phone keyboard.
    scheduleRestoreFocusIfDropped(() => {
      if (
        button.isConnected ||
        !context?.isConnected ||
        context.closest("[hidden], [inert]") ||
        thread !== props.threadId ||
        view !== props.view
      )
        return
      return (
        context.querySelector<HTMLButtonElement>('[role="alert"] button') ??
        (stored.isError && fileAction?.isConnected ? fileAction : undefined) ??
        context
          .closest(".chat-search-media")
          ?.querySelector<HTMLButtonElement>(
            '.chat-search-media__tabs button[aria-pressed="true"]'
          )
      )
    })
  }
  // The query can still report the previous error while a retry is underway.
  const [pendingFiles, setPendingFiles] = createSignal<string>()
  const filesBusy = () => pendingFiles() === props.threadId || stored.isFetching
  const loadFiles = async (event: MouseEvent) => {
    if (filesBusy()) return
    const thread = props.threadId
    setPendingFiles(thread)
    // Commit the busy state before the query suspends rendering.
    flush()
    try {
      await loadWithFocus(event, () =>
        stored.isError && !stored.isFetchNextPageError
          ? stored.refetch()
          : stored.fetchNextPage()
      )
    } finally {
      if (pendingFiles() === thread) setPendingFiles(undefined)
    }
  }
  const labels = {
    images: () => t(msg("Images")),
    pages: () => t(msg("Web pages")),
    documents: () => t(msg("Documents")),
    tables: () => t(msg("Spreadsheets")),
    media: () => t(msg("Audio and video")),
    other: () => t(msg("Other files")),
  }
  const allFiles = createMemo((): ConversationFile[] => {
    if (links()) return []
    const mentioned = context().files.filter(
      (file) => !isChatMedia(file, props.threadId)
    )
    const seen = new Set(mentioned.map((file) => file.id))
    // A failed next page retains earlier files but is not a refetch error.
    const data = stored.isFetchNextPageError ? stored.data : queryData(stored)
    const rest = (data?.pages ?? [])
      .flatMap((page) => page.items)
      .filter((item) => !isImageArtifact(item) && !seen.has(item.id))
      .map((item) => ({
        id: item.id,
        agentId: props.threadId,
        title: item.title || item.path,
        filename: item.path,
        origin: "attached" as const,
      }))
    return [...mentioned, ...rest]
  })
  const groups = createMemo(() =>
    links()
      ? groupCounts(context().sources.map(sourceGroup))
      : groupCounts(allFiles().map(fileGroup))
  )
  const files = createMemo(() =>
    allFiles().filter((f) => !filter() || fileGroup(f) === filter())
  )
  const sources = createMemo(() =>
    !links()
      ? []
      : context().sources.filter(
          (s) => !filter() || sourceGroup(s) === filter()
        )
  )
  const choose = (group = "") => {
    setFilter(group)
    setLimit(4)
  }
  const total = () => files().length + sources().length
  const loading = () =>
    history.isLoading() || (!links() && stored.isPending && !stored.isError)
  const hasOlder = () => history.hasNextPage() || history.hasUnrevealedPages()
  const followDesktopLink = useDesktopAppLink()
  return (
    <div class="conversation-context">
      <Show when={loading() && total() === 0}>
        <p class="context-note" role="status">
          {links() ? <T>Loading links…</T> : <T>Loading files…</T>}
        </p>
      </Show>
      <Show when={history.isError()}>
        <p class="context-note" role="alert">
          <T>Chat details could not load.</T>{" "}
          <button
            type="button"
            onClick={(event) =>
              void loadWithFocus(event, () => history.refetch())
            }
          >
            <T>Try again</T>
          </button>
        </p>
      </Show>
      <Show when={!links() && stored.isError}>
        <p class="context-note" role="alert">
          <T>Couldn’t load this chat’s files.</T>
        </p>
      </Show>
      <Show
        when={
          total() === 0 &&
          !loading() &&
          !history.isError() &&
          (links() || (!stored.isError && !stored.hasNextPage))
        }
      >
        <p class="context-note">
          {links() ? (
            hasOlder() ? (
              <T>No links in the loaded messages.</T>
            ) : (
              <T>Links sent in this chat will appear here.</T>
            )
          ) : hasOlder() ? (
            <T>No files in the loaded messages.</T>
          ) : (
            <T>Files sent in this chat will appear here.</T>
          )}
        </p>
      </Show>
      <Show when={total() > 0}>
        <section
          class="chat-library"
          aria-label={links() ? t(msg("Links")) : t(msg("Files"))}
          onClick={followDesktopLink}
        >
          <Show when={groups().length > 1}>
            <div
              class="library-groups"
              ref={(row) => {
                groupRow = row
                watchSideEdges(row)
              }}
            >
              <button
                type="button"
                aria-pressed={!filter() ? "true" : "false"}
                onClick={() => choose()}
              >
                <T>Recent</T>
              </button>
              <For each={groups()} keyed={(entry) => entry[0]}>
                {(entry) => (
                  <button
                    type="button"
                    aria-pressed={filter() === entry()[0] ? "true" : "false"}
                    onClick={() => choose(entry()[0])}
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
                <Show
                  when={fileGroup(file) === "images"}
                  fallback={<FileText size={19} aria-hidden="true" />}
                >
                  <ImageIcon size={19} aria-hidden="true" />
                </Show>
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
          <Show when={total() > 4}>
            <button
              class="context-load-more"
              type="button"
              onClick={() => setLimit(limit() < total() ? limit() + 12 : 4)}
            >
              {limit() < total() ? <T>Show more</T> : <T>Show less</T>}
            </button>
          </Show>
        </section>
      </Show>
      <Show when={!links() && (stored.hasNextPage || stored.isError)}>
        <button
          class="context-load-more"
          type="button"
          ref={(element) => {
            fileAction = element
          }}
          {...busyControlAttrs(filesBusy())}
          onClick={(event) => void loadFiles(event)}
        >
          {filesBusy()
            ? t(msg("Loading more…"))
            : stored.isError
              ? t(msg("Try again"))
              : t(msg("Load more files"))}
        </button>
      </Show>
      <Show when={hasOlder()}>
        <button
          class="context-load-more"
          type="button"
          {...busyControlAttrs(history.isFetchingNextPage())}
          onClick={(event) => {
            if (!history.isFetchingNextPage())
              void loadWithFocus(event, () => history.fetchNextPage())
          }}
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
            <Brain size={18} aria-hidden="true" />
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
