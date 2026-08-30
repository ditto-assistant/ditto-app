import { createMemo, For, Match, Show, Switch } from "solid-js"
import {
  searchHistoryCardOutput,
  type SearchHistoryEntry,
} from "@/api/searchHistory"
import { V2Icon } from "@/components/v2/V2Brand"
import { requestV2SearchRestore } from "@/components/v2/v2SearchComposer"
import {
  useClearSearchHistory,
  useDeleteSearchHistoryEntry,
  useSearchHistory,
} from "@/hooks/useSearchHistory"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

/**
 * Relative age for a history row: "2h", "3d". Short by design — the row's job
 * is to be scanned, and the query is the part worth reading.
 */
export function searchHistoryAge(createdAt: string, now: number): string {
  const then = Date.parse(createdAt)
  if (Number.isNaN(then)) return ""
  const seconds = Math.max(0, Math.round((now - then) / 1000))
  if (seconds < 60) return "now"
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d`
  return `${Math.round(days / 7)}w`
}

/**
 * Prior searches for the active graph, in the Search surface's left-hand pane.
 *
 * Clicking a row replays the stored gen_ui card instead of re-asking: the card
 * was saved whole, so the user gets back the exact answer they saw, instantly
 * and without spending a turn.
 *
 * Gated on `gen_ui` (fail-closed via useFeature): with the flag off the hook's
 * query never runs and this renders nothing, so the pane looks exactly as it
 * does today.
 */
export default function V2SearchHistorySidebar(props: {
  onNavigate?: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  const { query, entries, genUIEnabled } = useSearchHistory()
  const removeEntry = useDeleteSearchHistoryEntry()
  const clearHistory = useClearSearchHistory()

  // A single clock read per render pass, so a list of rows does not each call
  // Date.now() and drift against one another.
  const now = createMemo(() => Date.now())

  const openEntry = (entry: SearchHistoryEntry): void => {
    const card = searchHistoryCardOutput(entry)
    // A row whose card did not survive the round trip would restore to an empty
    // panel. Sending the user to Search with the query in the box is a worse
    // answer than the card, but it beats a click that does nothing.
    surfaces.openSearch()
    if (card) requestV2SearchRestore(entry.query, card)
    else surfaces.setSearchQuery(entry.query)
    props.onNavigate?.()
  }

  return (
    <Show when={genUIEnabled()}>
      <section class="v2-sidebar-section" aria-label="Search history">
        {/* The V2 rail hides `.v2-sidebar-section-header` by design (Files,
            Friends and Threads have none either), so this is here for the
            accessible name and for the contexts where headers DO show — not as
            a place to hang controls. Clear lives below the list, where it stays
            reachable. */}
        <header class="v2-sidebar-section-header">
          <span>
            <strong>Recent searches</strong>
            <small>Reopen an answer without asking again</small>
          </span>
        </header>

        <Switch>
          {/* Error only when there is nothing to show: a failed background
              refresh must not blow away a list already on screen. */}
          <Match when={query.isError && entries().length === 0}>
            <p class="v2-sidebar-state" role="alert">
              Couldn’t load your search history.
            </p>
          </Match>
          <Match when={query.isPending}>
            <p class="v2-sidebar-state" role="status">
              Loading searches…
            </p>
          </Match>
          <Match when={entries().length === 0}>
            <p class="v2-sidebar-state">
              Searches you run here will show up in this list.
            </p>
          </Match>
          <Match when={true}>
            <ul class="v2-search-history-list">
              <For each={entries()}>
                {(entry) => (
                  <li class="v2-search-history-row">
                    <button
                      type="button"
                      class="v2-search-history-open"
                      onClick={() => openEntry(entry)}
                    >
                      <span class="v2-search-history-query">{entry.query}</span>
                      <small class="v2-search-history-age">
                        {searchHistoryAge(entry.createdAt, now())}
                      </small>
                    </button>
                    <button
                      type="button"
                      class="v2-search-history-remove"
                      aria-label={`Remove search “${entry.query}”`}
                      onClick={() => removeEntry.mutate(entry.id)}
                    >
                      <V2Icon name="close" />
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Match>
        </Switch>

        <Show when={entries().length > 0}>
          <button
            type="button"
            class="v2-search-history-clear"
            onClick={() => clearHistory.mutate()}
            disabled={clearHistory.isPending}
          >
            Clear search history
          </button>
        </Show>
      </section>
    </Show>
  )
}
