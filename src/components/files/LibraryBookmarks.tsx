import { removesListItem } from "@/lib/doubleClick"
import {
  createEffect,
  createMemo,
  For,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import { formatLibraryActivity } from "@/components/files/libraryModel"
import { BrandIcon } from "@/components/shell/Brand"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import {
  useBookmarkedMessages,
  useDeleteAgentArtifact,
} from "@/hooks/useAgentArtifacts"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { msg, Plural, useT } from "@/i18n"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import { plainText } from "@/lib/plainText"
import { loadedPages } from "@/lib/queryData"
import { moveFocusFromPressed } from "@/lib/restoreFocusIfDropped"
import { matchesSearchWords } from "@/lib/searchWords"

interface BookmarkRow {
  artifact: AgentArtifact
  title: string
  /** How the reply starts. Empty in an encrypted Space, which keeps no copy. */
  reply: string
  from: string
}

const messageId = (bookmark: AgentArtifact): string =>
  String(bookmark.metadata?.conversationId ?? "")
/** The server drops `sourcePairID` once the message is deleted. */
const opensMessage = (bookmark: AgentArtifact): boolean =>
  !!bookmark.sourcePairID && messageId(bookmark) !== ""

/**
 * The Library's Bookmarks: the messages kept from every chat, newest first.
 * They are messages, not files, so a row opens the message (the window links
 * to its chat) and can only be removed.
 */
export default function LibraryBookmarks(props: {
  searchField: () => HTMLInputElement | undefined
}) {
  const t = useT()
  const directory = useFilesDirectory()
  const query = useBookmarkedMessages()
  const removal = useDeleteAgentArtifact()
  const viewer = useMemoryViewer()
  const graph = useActiveGraphState()

  const agentNames = createMemo(() => {
    const names = new Map<string, string>()
    for (const option of directory.agentOptions())
      for (const id of option.agentIds) names.set(id, option.label)
    return names
  })
  const rows = createMemo((): BookmarkRow[] =>
    loadedPages(query)
      .flatMap((page) => page.items)
      // The server puts a bookmark first again when its message is deleted.
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map((artifact) => ({
        artifact,
        title:
          plainText(artifact.title, 200) ||
          artifact.title.trim() ||
          t(msg("Saved message")),
        reply: plainText(
          String(
            artifact.metadata?.bookmarkReply ??
              artifact.metadata?.assistantMessage ??
              ""
          ),
          300
        ),
        from: agentNames().get(artifact.agentId) ?? "",
      }))
  )
  const search = () => directory.query().trim()
  const shown = createMemo(() =>
    rows().filter((row) =>
      matchesSearchWords(`${row.title} ${row.reply} ${row.from}`, search())
    )
  )

  // Bookmarks are few, and search runs over the loaded ones: load them all.
  const loadsMore = () =>
    !query.isPending && !query.isError && !!query.hasNextPage
  createEffect(
    () => loadsMore() && !query.isFetchingNextPage,
    (next) => {
      if (next) void query.fetchNextPage()
    }
  )
  // A message deleted from its window leaves a bookmark that opens nothing.
  onSettled(() =>
    onMemoryUpdated(({ detail }) => {
      if (detail.action === "deleted") void query.refetch()
    })
  )

  const retry = (event: MouseEvent) => {
    // The retry button disappears as loading resumes.
    if (event.currentTarget === document.activeElement)
      moveFocusFromPressed(event, { field: props.searchField() })
    void query.refetch()
  }

  const remove = (
    event: MouseEvent & { currentTarget: HTMLElement },
    artifact: AgentArtifact
  ): void => {
    // The row goes away at once: move to the next one, the previous one, or
    // the open tab after the last.
    const row = event.currentTarget.closest("li")
    const neighbor = row?.nextElementSibling ?? row?.previousElementSibling
    moveFocusFromPressed(event, {
      control:
        neighbor?.querySelector<HTMLElement>(".library-bookmark-remove") ??
        document.getElementById("v2-library-tab-bookmarks"),
    })
    void removal.mutate({
      agentId: artifact.agentId,
      artifactId: artifact.id,
      bookmark: true,
    })
  }

  return (
    <div
      class="library-bookmarks"
      aria-busy={query.isPending ? "true" : "false"}
    >
      <p class="sr-only" role="status" data-testid="bookmark-result-count">
        <Show when={search() && !query.isPending && !loadsMore()}>
          <Show
            when={shown().length > 0}
            fallback={t(msg("No matching bookmarks"))}
          >
            <Plural n={shown().length} one="1 result" other="{n} results" />
          </Show>
        </Show>
      </p>
      <Switch>
        <Match when={query.isPending || (loadsMore() && shown().length === 0)}>
          <div class="library-skeleton" role="status">
            <span class="sr-only">{t(msg("Loading bookmarks…"))}</span>
            <For each={[0, 1, 2, 3]}>
              {() => <span class="library-skeleton-row" />}
            </For>
          </div>
        </Match>
        <Match when={query.isError && rows().length === 0}>
          <div class="library-empty" role="alert">
            <h2>{t(msg("Your bookmarks could not be loaded"))}</h2>
            <p>{t(msg("Check your connection and try again."))}</p>
            <button type="button" onClick={retry}>
              {t(msg("Try again"))}
            </button>
          </div>
        </Match>
        <Match when={rows().length === 0}>
          <div class="library-empty">
            <span aria-hidden="true">
              <BrandIcon name="bookmark" />
            </span>
            <h2>{t(msg("No bookmarks yet"))}</h2>
            <p>
              {t(
                msg(
                  "In a chat, open a message's menu and choose Bookmark to keep it here."
                )
              )}
            </p>
          </div>
        </Match>
        <Match when={shown().length === 0}>
          <div class="library-empty">
            <h2>{t(msg("No matching bookmarks"))}</h2>
            <p>{t(msg("Try other words or clear the search."))}</p>
            <button
              type="button"
              onClick={(event) => {
                moveFocusFromPressed(event, { field: props.searchField() })
                directory.setQuery("")
              }}
            >
              {t(msg("Clear search"))}
            </button>
          </div>
        </Match>
        <Match when={shown().length > 0}>
          <ul class="library-rows" aria-label={t(msg("Bookmarks"))}>
            <For each={shown()} keyed={(row) => row.artifact.id}>
              {(row) => (
                <li class="library-row library-bookmark">
                  <Show
                    when={opensMessage(row().artifact)}
                    fallback={
                      <div class="library-row-main">
                        <BookmarkContent row={row()} deleted />
                      </div>
                    }
                  >
                    <button
                      type="button"
                      class="library-row-main"
                      aria-busy={
                        viewer.isLoading(messageId(row().artifact))
                          ? "true"
                          : "false"
                      }
                      onClick={() =>
                        // By its id in the chat and not `sourcePairID`, which
                        // only finds the person's own messages: in a shared
                        // Space a teammate may have sent it.
                        void viewer.viewMemory(
                          messageId(row().artifact),
                          graph().kgID
                        )
                      }
                    >
                      <BookmarkContent row={row()} />
                    </button>
                  </Show>
                  <Show when={graph().canWrite}>
                    <span class="library-row-actions">
                      <button
                        ref={removesListItem}
                        type="button"
                        class="library-bookmark-remove"
                        title={t(msg("Remove bookmark"))}
                        aria-label={t(msg("Remove bookmark {{name}}"), {
                          name: row().title,
                        })}
                        onKeyDown={(event) => {
                          // Focus moves to the next row's button: a held Enter
                          // would remove them one after another.
                          if (event.repeat && event.key === "Enter")
                            event.preventDefault()
                        }}
                        onClick={(event) => remove(event, row().artifact)}
                      >
                        <BrandIcon name="trash" />
                      </button>
                    </span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Match>
      </Switch>
      <Show when={query.isError && rows().length > 0}>
        <div class="library-refresh-error" role="status">
          <span>
            {t(msg("Could not refresh. Showing the bookmarks already loaded."))}
          </span>
          <button type="button" onClick={retry}>
            {t(msg("Try again"))}
          </button>
        </div>
      </Show>
    </div>
  )
}

function BookmarkContent(props: { row: BookmarkRow; deleted?: boolean }) {
  const t = useT()
  const when = () =>
    formatLibraryActivity(
      {
        activityAt: Date.parse(props.row.artifact.createdAt) || 0,
        activityKind: "created",
      },
      t,
      Date.now(),
      true
    )
  return (
    <>
      <span class="library-glyph" aria-hidden="true">
        <BrandIcon name="bookmark" />
      </span>
      <span class="library-bookmark-text">
        <strong>{props.row.title}</strong>
        <Show when={props.row.reply}>
          <span class="library-bookmark-reply">{props.row.reply}</span>
        </Show>
        <Show when={props.deleted}>
          <small>{t(msg("This message was deleted."))}</small>
        </Show>
      </span>
      <span class="library-row-activity">
        <Show when={props.row.from}>
          <span class="library-bookmark-from">{props.row.from}</span>
        </Show>
        <span class="library-bookmark-when">
          {props.row.from ? ` · ${when()}` : when()}
        </span>
      </span>
    </>
  )
}
