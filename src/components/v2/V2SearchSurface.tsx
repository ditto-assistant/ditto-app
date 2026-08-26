import {
  createEffect,
  createMemo,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { Memory } from "@/api/memories"
import { friendDisplayName, type FriendUser } from "@/api/friends"
import { settingsNavItems } from "@/components/modals/Settings/settingsNav"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useAgentArtifactsInfinite,
} from "@/hooks/useAgentArtifacts"
import { useUserSearch } from "@/hooks/useFriends"
import { requestSubjectView } from "@/hooks/useHomeScreen"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import {
  useSurfaceCoordinator,
  type V2SearchFilter,
} from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import { useSearchCardAnswer } from "@/hooks/useSearchCardAnswer"
import { renderGenerativeCard } from "@/components/chat-message/GenerativeCardRuntime"
import {
  type InstantGroup,
  mergeInstantResultsIntoCard,
  provisionalInstantCard,
} from "@/components/v2/v2SearchCardMerge"
import { getMemoryText } from "@/lib/memory-utils"

const SEARCH_SCOPES: ReadonlyArray<{
  detail: string
  filter: Exclude<V2SearchFilter, "all">
  icon: V2IconName
  label: string
}> = [
  {
    detail: "Conversation titles and connected chats",
    filter: "chats",
    icon: "chat",
    label: "Chats",
  },
  {
    detail: "Ditto profiles you can connect with",
    filter: "people",
    icon: "people",
    label: "People",
  },
  {
    detail: "Documents, images, audio, and projects",
    filter: "files",
    icon: "folder",
    label: "Files",
  },
  {
    detail: "Subjects and things Ditto remembers",
    filter: "memories",
    icon: "graph",
    label: "Memories",
  },
  {
    detail: "Account, connections, tasks, and preferences",
    filter: "settings",
    icon: "sliders",
    label: "Settings",
  },
]

const SEARCH_FILTERS: ReadonlyArray<{
  id: V2SearchFilter
  label: string
}> = [
  { id: "all", label: "All" },
  { id: "chats", label: "Chats" },
  { id: "people", label: "People" },
  { id: "files", label: "Files" },
  { id: "memories", label: "Memories" },
  { id: "settings", label: "Settings" },
]

function memoryTitle(memory: Memory): string {
  const text = getMemoryText(memory)
  return (text.prompt || text.response).trim() || "Untitled memory"
}

export default function V2SearchSurface() {
  const surfaces = useSurfaceCoordinator()
  const query = surfaces.searchQuery
  const filter = surfaces.searchFilter
  const { sessions } = useThreads()
  const files = useV2FilesDirectory()
  const unifiedSearch = useUnifiedMemorySearch()
  const dittoAnswer = useSearchCardAnswer()
  let memorySearchTimer: ReturnType<typeof setTimeout> | undefined

  const normalizedQuery = createMemo(() => query().trim().toLowerCase())
  const peopleQuery = useUserSearch(() => query())
  const artifactsQuery = useAgentArtifactsInfinite(
    () => ALL_AGENT_ARTIFACTS_ID,
    () => ({ compact: true }),
    () => 100,
    {
      enabled: () => normalizedQuery().length >= 2,
      allAgentIds: () => sessions().map((session) => session.id),
    }
  )

  // The artifact filter below runs client-side over whatever pages are already
  // in cache, so any unfetched page is invisible to it: a user with more than
  // one page of files was told "no results" for anything older than page one.
  // Walk the rest of the pages while a search is active. Reads here are in an
  // effect, so they never suspend.
  createEffect(() => {
    if (normalizedQuery().length < 2) return
    if (!artifactsQuery.hasNextPage) return
    if (artifactsQuery.isFetching || artifactsQuery.isFetchingNextPage) return
    void artifactsQuery.fetchNextPage()
  })

  createEffect(() => {
    const value = query().trim()
    clearTimeout(memorySearchTimer)
    dittoAnswer.clear()
    if (value.length < 2) {
      unifiedSearch.clear()
      return
    }
    // Instant hits stay on the debounce; Ditto is spawned by Enter (askDitto
    // below). Typing should not fire an agent turn per keystroke.
    memorySearchTimer = setTimeout(() => void unifiedSearch.search(value), 300)
  })
  onCleanup(() => clearTimeout(memorySearchTimer))

  const chats = createMemo(() => {
    const term = normalizedQuery()
    if (!term) return []
    return sessions()
      .filter((session) =>
        [session.title, session.type, session.status]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(term)
      )
      .slice(0, 12)
  })

  const people = createMemo<FriendUser[]>(() =>
    peopleQuery.isPending || peopleQuery.isLoading
      ? []
      : (peopleQuery.data ?? []).slice(0, 12)
  )

  const artifacts = createMemo<AgentArtifact[]>(() => {
    if (artifactsQuery.isPending || artifactsQuery.isLoading) return []
    const term = normalizedQuery()
    return (artifactsQuery.data?.pages ?? [])
      .flatMap((page) => page.items)
      .filter((artifact) =>
        [artifact.title, artifact.path, artifact.originalFilename]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(term)
      )
      .slice(0, 12)
  })

  const settings = createMemo(() => {
    const term = normalizedQuery()
    if (!term) return []
    return settingsNavItems()
      .filter((item) =>
        [item.label, item.pageTitle, item.id, ...(item.aliases ?? [])]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(term)
      )
      .slice(0, 12)
  })

  const subjects = createMemo(() => unifiedSearch.subjects.slice(0, 8))
  const memories = createMemo(() => unifiedSearch.memories.slice(0, 12))
  const show = (scope: Exclude<V2SearchFilter, "all">): boolean =>
    filter() === "all" || filter() === scope
  const isSearching = () =>
    normalizedQuery().length >= 2 &&
    ((show("people") && (peopleQuery.isPending || peopleQuery.isLoading)) ||
      (show("files") &&
        (artifactsQuery.isPending || artifactsQuery.isLoading)) ||
      (show("memories") && unifiedSearch.isSearching))

  // The instant hits, flattened into the shape the Gen UI card renders. Filter
  // scopes still apply, so "Files" narrows the panel exactly as it narrowed the
  // old result groups.
  const instantGroups = createMemo<InstantGroup[]>(() => {
    const groups: InstantGroup[] = []
    if (show("chats") && chats().length > 0) {
      groups.push({
        title: "Chats",
        hits: chats().map((session) => ({
          id: `chat:${session.id}`,
          label: session.title || "Untitled chat",
          description: session.status || "Conversation",
        })),
      })
    }
    if (show("people") && people().length > 0) {
      groups.push({
        title: "People",
        hits: people().map((person) => ({
          id: `person:${person.username}`,
          label: friendDisplayName(person) || `@${person.username}`,
          description: person.username
            ? `@${person.username}`
            : "Ditto profile",
        })),
      })
    }
    if (show("files") && artifacts().length > 0) {
      groups.push({
        title: "Files",
        hits: artifacts().map((artifact) => ({
          id: `file:${artifact.path || artifact.title}`,
          label:
            artifact.title ||
            artifact.originalFilename ||
            artifact.path ||
            "File",
          description: artifact.path || "Workspace file",
        })),
      })
    }
    if (show("memories") && (subjects().length > 0 || memories().length > 0)) {
      groups.push({
        title: "Memories",
        hits: [
          ...subjects().map((subject) => ({
            id: `subject:${subject.id}`,
            label: subject.subjectText,
            description: subject.description || "Memory subject",
          })),
          ...memories().map((memory) => ({
            id: `memory:${memory.id}`,
            label: memoryTitle(memory),
            description: "Memory",
          })),
        ],
      })
    }
    if (show("settings") && settings().length > 0) {
      groups.push({
        title: "Settings",
        hits: settings().map((item) => ({
          id: `setting:${item.id}`,
          label: item.label,
          description: item.pageTitle || "Settings",
        })),
      })
    }
    return groups
  })

  // One panel: Ditto's card with the instant hits folded in once it lands,
  // and the instant hits alone in a placeholder card until then.
  const panelCard = createMemo<string | null>(() => {
    const answered = dittoAnswer.card()
    if (answered) {
      return mergeInstantResultsIntoCard(answered, instantGroups()) ?? answered
    }
    return provisionalInstantCard(query().trim(), instantGroups())
  })

  const askDitto = (): void => {
    const value = query().trim()
    if (value.length < 2) return
    void dittoAnswer.ask(value)
  }

  // Card rows carry the same ids instantGroups() minted, so activation routes
  // back to the typed source. Without this the folded-in hits would render as
  // inert text and Search would lose click-to-open entirely.
  const activateInstantHit = (itemId: string): void => {
    const [kind, ...rest] = itemId.split(":")
    const id = rest.join(":")
    switch (kind) {
      case "chat":
        surfaces.openThread(id)
        return
      case "person":
        surfaces.setFriendsSearchQuery(query().trim())
        surfaces.openFriends("explore")
        return
      case "file": {
        const artifact = artifacts().find(
          (candidate) => (candidate.path || candidate.title) === id
        )
        if (artifact) files.openArtifact(artifact)
        return
      }
      case "subject": {
        const subject = subjects().find((candidate) => candidate.id === id)
        if (subject) {
          requestSubjectView({
            id: subject.id,
            name: subject.subjectText,
            description: subject.description,
            pairCount: subject.pairCount,
          })
        }
        return
      }
      case "memory": {
        const memory = memories().find((candidate) => candidate.id === id)
        if (memory) setPendingMemory(memory)
        return
      }
      case "setting": {
        // Look the item back up rather than casting: openSettings takes a
        // typed tab id, and a stale card could carry one that no longer exists.
        const item = settings().find((candidate) => candidate.id === id)
        if (item) surfaces.openSettings(item.id)
        return
      }
    }
  }

  return (
    <section
      class="v2-depth-surface v2-search-surface"
      data-main-surface="search"
    >
      <div class="v2-depth-scroll">
        <header class="v2-search-surface-header">
          <span>
            <p class="v2-files-eyebrow">Search</p>
            <h1>Find anything</h1>
          </span>
          <p>Search across the parts of Ditto you can access.</p>
        </header>

        <V2SearchControls onSubmit={askDitto} />

        <div class="v2-search-results" aria-live="polite">
          <Switch>
            <Match when={!normalizedQuery()}>
              <section
                class="v2-search-idle"
                aria-labelledby="v2-search-idle-heading"
              >
                <header class="v2-search-idle-intro">
                  <V2Icon name="search" />
                  <span class="v2-search-idle-copy">
                    <h2 id="v2-search-idle-heading">Choose where to look</h2>
                    <p>Your query and scope stay here when you come back.</p>
                  </span>
                </header>
                <ul
                  class="v2-search-idle-scopes"
                  aria-label="Search destinations"
                >
                  <For each={SEARCH_SCOPES}>
                    {(scope) => (
                      <li>
                        <button
                          type="button"
                          class="v2-search-idle-scope"
                          aria-label={`Search ${scope.label}`}
                          onClick={() =>
                            surfaces.openSearch({
                              filter: scope.filter,
                              focus: true,
                            })
                          }
                        >
                          <V2Icon name={scope.icon} />
                          <span class="v2-search-idle-scope-copy">
                            <strong>{scope.label}</strong>
                            <small>{scope.detail}</small>
                          </span>
                          <V2Icon name="forward" />
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              </section>
            </Match>
            <Match when={normalizedQuery().length < 2}>
              <div class="v2-directory-state">
                Enter at least two characters.
              </div>
            </Match>
            <Match when={panelCard()}>
              {(output) => (
                <div
                  class="v2-search-panel"
                  classList={{
                    "is-thinking": dittoAnswer.status() === "working",
                  }}
                >
                  <Show when={dittoAnswer.status() === "working"}>
                    <DittoThinking query={query().trim()} />
                  </Show>
                  {renderGenerativeCard(output(), {
                    placement: "chat",
                    attentionDeckEnabled: false,
                    onItemActivate: activateInstantHit,
                  })}
                </div>
              )}
            </Match>
            <Match when={dittoAnswer.status() === "error"}>
              <div class="v2-directory-state" role="alert">
                {dittoAnswer.error()}
              </div>
            </Match>
            <Match when={dittoAnswer.status() === "working"}>
              <div class="v2-search-panel is-thinking">
                <DittoThinking query={query().trim()} />
              </div>
            </Match>
            <Match when={isSearching()}>
              <div class="v2-directory-state" role="status">
                Searching…
              </div>
            </Match>
            <Match when={true}>
              <div class="v2-directory-state">No matching results.</div>
            </Match>
          </Switch>
        </div>
      </div>
    </section>
  )
}

export function V2SearchControls(props: {
  sidebar?: boolean
  /** Enter spawns Ditto. Optional so the sidebar instance stays search-only. */
  onSubmit?: () => void
}) {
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
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.isComposing) return
            event.preventDefault()
            props.onSubmit?.()
          }}
          placeholder="Search Ditto"
          aria-label="Search Ditto"
          aria-describedby="v2-search-enter-hint"
          enterkeyhint="search"
          autofocus
        />
      </label>

      <p id="v2-search-enter-hint" class="v2-search-enter-hint">
        Press Enter to ask Ditto
      </p>

      <div class="v2-search-filters" aria-label="Search filters">
        <For each={SEARCH_FILTERS}>
          {(item) => (
            <button
              type="button"
              aria-pressed={surfaces.searchFilter() === item.id}
              classList={{
                "is-active": surfaces.searchFilter() === item.id,
              }}
              onClick={() => surfaces.setSearchFilter(item.id)}
            >
              {item.label}
            </button>
          )}
        </For>
      </div>
    </div>
  )
}

/**
 * The working state for a spawned Ditto turn. Search's instant hits return in
 * milliseconds, so without a distinct signal the slower agent turn reads as
 * "nothing happened" — this names what Ditto is doing and keeps moving while
 * it does it.
 */
function DittoThinking(props: { query: string }) {
  return (
    <div class="v2-search-thinking" role="status" aria-live="polite">
      <span class="v2-search-thinking-orb" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      <span class="v2-search-thinking-copy">
        <strong>Ditto is digging through your memories</strong>
        <small>
          {props.query ? `Working on “${props.query}”` : "Working on it"}
        </small>
      </span>
    </div>
  )
}
