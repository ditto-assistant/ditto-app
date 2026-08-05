import { createEffect, createMemo, For, Match, Show, Switch } from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { friendDisplayName, type FriendUser } from "@/api/friends"
import { V2Icon } from "@/components/v2/V2Brand"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import { v2Initials } from "@/components/v2/v2DisplayIdentity"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useAgentArtifactsInfinite,
} from "@/hooks/useAgentArtifacts"
import { useUserSearch } from "@/hooks/useFriends"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import {
  useSurfaceCoordinator,
  type V2SearchFilter,
} from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"

const SEARCH_SCOPES: ReadonlyArray<{
  detail: string
  filter: Exclude<V2SearchFilter, "all">
  icon: "chat" | "folder" | "people"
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
    label: "Friends",
  },
  {
    detail: "Files available in this workspace",
    filter: "files",
    icon: "folder",
    label: "Storage",
  },
]

function initialsFor(person: FriendUser): string {
  return v2Initials(
    { displayName: friendDisplayName(person), username: person.username },
    "D"
  )
}

export default function V2SearchSurface() {
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const surfaces = useSurfaceCoordinator()
  const query = surfaces.searchQuery
  const filter = surfaces.searchFilter
  const { sessions } = useThreads()
  const files = useV2FilesDirectory()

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

  const chats = createMemo(() => {
    const term = normalizedQuery()
    if (!term) return []
    return sessions()
      .filter((session) =>
        [session.title, session.type]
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

  const showChats = () => filter() === "all" || filter() === "chats"
  const showPeople = () => filter() === "all" || filter() === "people"
  const showFiles = () => filter() === "all" || filter() === "files"
  const hasResults = () =>
    (showChats() && chats().length > 0) ||
    (showPeople() && people().length > 0) ||
    (showFiles() && artifacts().length > 0)
  const isSearching = () =>
    normalizedQuery().length >= 2 &&
    ((showPeople() && (peopleQuery.isPending || peopleQuery.isLoading)) ||
      (showFiles() && (artifactsQuery.isPending || artifactsQuery.isLoading)))

  const openArtifact = (artifact: AgentArtifact): void => {
    files.openArtifact(artifact)
  }

  const searchScope = (filter: Exclude<V2SearchFilter, "all">): void => {
    surfaces.openSearch({ filter, focus: true })
  }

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

      <div class="v2-depth-scroll">
        <Show when={!isDesktop()}>
          <V2SearchControls />
        </Show>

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
                    <h1 id="v2-search-idle-heading">Search Ditto</h1>
                    <p>
                      Find chats, Friends, and files available in this
                      workspace.
                    </p>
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
                          onClick={() => searchScope(scope.filter)}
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
              <Show when={showChats() && chats().length > 0}>
                <section
                  class="v2-search-result-group"
                  aria-label="Chat results"
                >
                  <header class="v2-search-result-heading">
                    <h2>Chats</h2>
                    <span>{chats().length}</span>
                  </header>
                  <For each={chats()}>
                    {(session) => (
                      <button
                        type="button"
                        class="v2-search-result"
                        onClick={() => surfaces.openThread(session.id)}
                      >
                        <span class="v2-result-copy">
                          <strong>{session.title || "Untitled chat"}</strong>
                          <small>
                            {session.type === "external"
                              ? "External conversation"
                              : "Ditto conversation"}
                          </small>
                        </span>
                        <span class="v2-result-kind">Chat</span>
                      </button>
                    )}
                  </For>
                </section>
              </Show>

              <Show when={showPeople() && people().length > 0}>
                <section
                  class="v2-search-result-group"
                  aria-label="Friends results"
                >
                  <header class="v2-search-result-heading">
                    <h2>Friends</h2>
                    <span>{people().length}</span>
                  </header>
                  <For each={people()}>
                    {(person) => (
                      <div class="v2-search-result">
                        <span class="v2-result-avatar">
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
                        <span class="v2-result-kind">Friend</span>
                      </div>
                    )}
                  </For>
                </section>
              </Show>

              <Show when={showFiles() && artifacts().length > 0}>
                <section
                  class="v2-search-result-group"
                  aria-label="File results"
                >
                  <header class="v2-search-result-heading">
                    <h2>Files</h2>
                    <span>{artifacts().length}</span>
                  </header>
                  <For each={artifacts()}>
                    {(artifact) => (
                      <button
                        type="button"
                        class="v2-search-result"
                        onClick={() => openArtifact(artifact)}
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
                </section>
              </Show>
            </Match>
          </Switch>
        </div>
      </div>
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
      </div>
    </div>
  )
}
