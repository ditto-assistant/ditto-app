import {
  createEffect,
  createMemo,
  For,
  type JSX,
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
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import { v2Initials } from "@/components/v2/v2DisplayIdentity"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useAgentArtifactsInfinite,
} from "@/hooks/useAgentArtifacts"
import { useUserSearch } from "@/hooks/useFriends"
import { requestSubjectView } from "@/hooks/useHomeScreen"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import {
  useSurfaceCoordinator,
  type V2SearchFilter,
} from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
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

function initialsFor(person: FriendUser): string {
  return v2Initials(
    { displayName: friendDisplayName(person), username: person.username },
    "D"
  )
}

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
    if (value.length < 2) {
      unifiedSearch.clear()
      return
    }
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
  const hasResults = () =>
    (show("chats") && chats().length > 0) ||
    (show("people") && people().length > 0) ||
    (show("files") && artifacts().length > 0) ||
    (show("memories") && (subjects().length > 0 || memories().length > 0)) ||
    (show("settings") && settings().length > 0)
  const isSearching = () =>
    normalizedQuery().length >= 2 &&
    ((show("people") && (peopleQuery.isPending || peopleQuery.isLoading)) ||
      (show("files") &&
        (artifactsQuery.isPending || artifactsQuery.isLoading)) ||
      (show("memories") && unifiedSearch.isSearching))

  const openPerson = (): void => {
    surfaces.setFriendsSearchQuery(query().trim())
    surfaces.openFriends("explore")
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

        <V2SearchControls />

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
            <Match when={isSearching() && !hasResults()}>
              <div class="v2-directory-state" role="status">
                Searching Ditto…
              </div>
            </Match>
            <Match when={!hasResults()}>
              <div class="v2-directory-state">No matching results.</div>
            </Match>
            <Match when={hasResults()}>
              <Show when={show("chats") && chats().length > 0}>
                <SearchGroup title="Chats" count={chats().length}>
                  <For each={chats()}>
                    {(session) => (
                      <button
                        type="button"
                        class="v2-search-result"
                        onClick={() => surfaces.openThread(session.id)}
                      >
                        <span class="v2-result-copy">
                          <strong>{session.title || "Untitled chat"}</strong>
                          <small>{session.status || "Conversation"}</small>
                        </span>
                        <span class="v2-result-kind">Chat</span>
                      </button>
                    )}
                  </For>
                </SearchGroup>
              </Show>

              <Show when={show("people") && people().length > 0}>
                <SearchGroup title="People" count={people().length}>
                  <For each={people()}>
                    {(person) => (
                      <button
                        type="button"
                        class="v2-search-result"
                        onClick={openPerson}
                      >
                        <span class="v2-result-avatar" aria-hidden="true">
                          {initialsFor(person)}
                        </span>
                        <span class="v2-result-copy">
                          <strong>
                            {friendDisplayName(person) || `@${person.username}`}
                          </strong>
                          <small>
                            {person.username
                              ? `@${person.username}`
                              : "Ditto profile"}
                          </small>
                        </span>
                        <span class="v2-result-kind">Person</span>
                      </button>
                    )}
                  </For>
                </SearchGroup>
              </Show>

              <Show when={show("files") && artifacts().length > 0}>
                <SearchGroup title="Files" count={artifacts().length}>
                  <For each={artifacts()}>
                    {(artifact) => (
                      <button
                        type="button"
                        class="v2-search-result"
                        onClick={() => files.openArtifact(artifact)}
                      >
                        <span class="v2-result-copy">
                          <strong>
                            {artifact.title ||
                              artifact.originalFilename ||
                              artifact.path}
                          </strong>
                          <small>{artifact.path || "Workspace file"}</small>
                        </span>
                        <span class="v2-result-kind">File</span>
                      </button>
                    )}
                  </For>
                </SearchGroup>
              </Show>

              <Show when={show("memories") && subjects().length > 0}>
                <SearchGroup title="Subjects" count={subjects().length}>
                  <For each={subjects()}>
                    {(subject) => (
                      <button
                        type="button"
                        class="v2-search-result"
                        onClick={() =>
                          requestSubjectView({
                            id: subject.id,
                            name: subject.subjectText,
                            description: subject.description,
                            pairCount: subject.pairCount,
                          })
                        }
                      >
                        <span class="v2-result-copy">
                          <strong>{subject.subjectText}</strong>
                          <small>
                            {subject.description || "Memory subject"}
                          </small>
                        </span>
                        <span class="v2-result-kind">Subject</span>
                      </button>
                    )}
                  </For>
                </SearchGroup>
              </Show>

              <Show when={show("memories") && memories().length > 0}>
                <SearchGroup title="Memories" count={memories().length}>
                  <For each={memories()}>
                    {(memory) => (
                      <button
                        type="button"
                        class="v2-search-result"
                        onClick={() => setPendingMemory(memory)}
                      >
                        <span class="v2-result-copy">
                          <strong>{memoryTitle(memory)}</strong>
                          <small>Open memory</small>
                        </span>
                        <span class="v2-result-kind">Memory</span>
                      </button>
                    )}
                  </For>
                </SearchGroup>
              </Show>

              <Show when={show("settings") && settings().length > 0}>
                <SearchGroup title="Settings" count={settings().length}>
                  <For each={settings()}>
                    {(item) => (
                      <button
                        type="button"
                        class="v2-search-result"
                        onClick={() => surfaces.openSettings(item.id)}
                      >
                        <span class="v2-result-icon" aria-hidden="true">
                          {item.icon}
                        </span>
                        <span class="v2-result-copy">
                          <strong>{item.label}</strong>
                          <small>{item.pageTitle || "Settings"}</small>
                        </span>
                        <span class="v2-result-kind">Setting</span>
                      </button>
                    )}
                  </For>
                </SearchGroup>
              </Show>
            </Match>
          </Switch>
        </div>
      </div>
    </section>
  )
}

function SearchGroup(props: {
  title: string
  count: number
  children: JSX.Element
}) {
  return (
    <section
      class="v2-search-result-group"
      aria-label={`${props.title} results`}
    >
      <header class="v2-search-result-heading">
        <h2>{props.title}</h2>
        <span>{props.count}</span>
      </header>
      {props.children}
    </section>
  )
}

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
