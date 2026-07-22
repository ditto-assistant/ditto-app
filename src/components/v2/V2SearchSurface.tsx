import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { friendDisplayName, type FriendUser } from "@/api/friends"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useAgentArtifactsInfinite,
} from "@/hooks/useAgentArtifacts"
import { useUserSearch } from "@/hooks/useFriends"
import { setFilesSurfaceSelection } from "@/hooks/useFilesSurfaceSelection"
import {
  requestFiles,
  requestNewChat,
  requestThreadView,
} from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useThreads } from "@/hooks/useThreads"

export type V2SearchFilter = "all" | "chats" | "people" | "files"

export const [v2SearchQuery, setV2SearchQuery] = createSignal("")
export const [v2SearchFilter, setV2SearchFilter] =
  createSignal<V2SearchFilter>("all")

function initialsFor(person: FriendUser): string {
  return (friendDisplayName(person) || person.username || "D")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("")
}

export default function V2SearchSurface() {
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const query = v2SearchQuery
  const filter = v2SearchFilter
  const { sessions, setActiveThreadId } = useThreads()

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
    setFilesSurfaceSelection({
      title: artifact.title || artifact.originalFilename || artifact.path,
      kind: artifact.artifactType || artifact.fileType,
    })
    requestFiles({
      workspaceId: artifact.agentId === "main" ? null : artifact.agentId,
    })
  }

  return (
    <section
      class="v2-depth-surface v2-search-surface"
      data-main-surface="search"
    >
      <Show when={!isDesktop()}>
        <header class="v2-depth-header">
          <button type="button" class="v2-text-action" onClick={requestNewChat}>
            Cancel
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
              <section class="v2-search-zero">
                <span aria-hidden="true">
                  <V2Icon name="search" />
                </span>
                <h2>Search starts empty</h2>
                <p>
                  Your chats, people, files, and connected sources will become
                  searchable here.
                </p>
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
                <section aria-label="Chat results">
                  <For each={chats()}>
                    {(session) => (
                      <button
                        type="button"
                        class="v2-search-result"
                        onClick={() => {
                          setActiveThreadId(session.id)
                          requestThreadView()
                        }}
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
                <section aria-label="People results">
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
                        <span class="v2-result-kind">Person</span>
                      </div>
                    )}
                  </For>
                </section>
              </Show>

              <Show when={showFiles() && artifacts().length > 0}>
                <section aria-label="File results">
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
  return (
    <div
      class="v2-search-controls"
      classList={{ "is-sidebar": !!props.sidebar }}
    >
      <label class="v2-search-field">
        <V2Icon name="search" />
        <input
          type="search"
          value={v2SearchQuery()}
          onInput={(event) => setV2SearchQuery(event.currentTarget.value)}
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
              aria-pressed={v2SearchFilter() === item}
              classList={{ "is-active": v2SearchFilter() === item }}
              onClick={() => setV2SearchFilter(item)}
            >
              {item[0].toUpperCase() + item.slice(1)}
            </button>
          )}
        </For>
      </div>
    </div>
  )
}
