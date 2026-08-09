import { createEffect, For, Show } from "solid-js"
import QuickSearch from "@/components/QuickSearch"
import { V2Icon } from "@/components/v2/V2Brand"
import V2SegmentedGroup from "@/components/v2/V2SegmentedGroup"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

/**
 * The Search destination.
 *
 * Presentation is V2's — a full primary surface with the dock and the mobile
 * back affordance. The search itself is the same `QuickSearch` palette prod
 * runs, in its `presentation="surface"` mode, so results come from
 * `useUnifiedMemorySearch` (subjects + memories, graph-scoped and debounced)
 * alongside agents, settings, and capabilities.
 *
 * The previous surface reimplemented search as a client-side filter over
 * already-loaded sessions and artifacts plus a friends lookup. It never
 * queried memories or subjects at all, so the thing Ditto is actually for —
 * finding what it remembers — returned nothing here.
 */
export default function V2SearchSurface() {
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const surfaces = useSurfaceCoordinator()

  return (
    <section
      class="v2-depth-surface v2-search-surface"
      data-main-surface="search"
    >
      <Show when={!isDesktop()}>
        <header class="v2-depth-header">
          <button
            type="button"
            class="v2-header-back"
            aria-label="Back to chats"
            onClick={surfaces.openNewChat}
          >
            <V2Icon name="back" />
            <span class="v2-header-back-label">Chats</span>
          </button>
        </header>
      </Show>

      <QuickSearch
        presentation="surface"
        isOpen
        initialQuery={surfaces.searchQuery()}
        onClose={surfaces.openNewChat}
      />
    </section>
  )
}

/**
 * Entry-point field for the shell. It stages a term on the coordinator and
 * hands off to the surface, which seeds `QuickSearch` from it — so the surface
 * owns exactly one input and there is no second field competing with it.
 */
export function V2SearchControls(props: { sidebar?: boolean }) {
  const surfaces = useSurfaceCoordinator()
  let searchInputRef: HTMLInputElement | undefined

  createEffect(() => {
    if (surfaces.searchFocusRequest() < 1) return
    queueMicrotask(() => searchInputRef?.focus())
  })

  return (
    <div
      class="v2-search-controls"
      classList={{ "is-sidebar": !!props.sidebar }}
    >
      <label class="v2-search-field">
        <V2Icon name="search" />
        <input
          ref={(element) => {
            searchInputRef = element
          }}
          type="search"
          value={surfaces.searchQuery()}
          onInput={(event) =>
            surfaces.setSearchQuery(event.currentTarget.value)
          }
          placeholder="Search Ditto"
          aria-label="Search Ditto"
          autofocus
        />
      </label>

      <V2SegmentedGroup class="v2-search-filters" label="Search filters">
        <For each={["all", "chats", "people", "files"] as const}>
          {(item) => (
            <button
              type="button"
              aria-pressed={surfaces.searchFilter() === item}
              classList={{ "is-active": surfaces.searchFilter() === item }}
              onClick={() => surfaces.setSearchFilter(item)}
            >
              {item === "people"
                ? "Friends"
                : item[0].toUpperCase() + item.slice(1)}
            </button>
          )}
        </For>
      </V2SegmentedGroup>
    </div>
  )
}
