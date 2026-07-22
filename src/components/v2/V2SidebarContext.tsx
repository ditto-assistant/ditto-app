import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  friendDisplayName,
  type Friendship,
  friendshipCounterpart,
} from "@/api/friends"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  showV2FileArtifact,
  showV2FilesCreate,
  showV2FilesList,
} from "@/components/v2/V2FilesSurface"
import {
  showV2FriendsView,
  V2FriendsSidebarDirectory,
  v2FriendsView,
  type V2FriendsView,
} from "@/components/v2/V2FriendsSurface"
import { V2SearchControls } from "@/components/v2/V2SearchSurface"
import V2ThreadList from "@/components/v2/V2ThreadList"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useAgentArtifactsInfinite,
} from "@/hooks/useAgentArtifacts"
import { useFriendRequests, useFriends } from "@/hooks/useFriends"
import {
  mainSurface,
  requestFiles,
  requestFriends,
  requestSearch,
} from "@/hooks/useHomeScreen"
import { useHippiusStorage } from "@/hooks/useHippiusStorage"
import { useThreads } from "@/hooks/useThreads"
import { v2DestinationForSurface } from "@/lib/v2Shell"

interface V2SidebarContextProps {
  desktop?: boolean
  onNavigate?: () => void
}

function initialsForFriendship(friendship: Friendship): string {
  const person = friendshipCounterpart(friendship)
  return (friendDisplayName(person) || person?.username || "D")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("")
}

function artifactLabel(artifact: AgentArtifact): string {
  return artifact.title || artifact.originalFilename || artifact.path
}

function artifactKind(artifact: AgentArtifact): string {
  const raw =
    artifact.originalFilename ||
    artifact.path ||
    artifact.fileType ||
    artifact.artifactType ||
    "FILE"
  const extension = raw.includes(".") ? raw.split(".").pop() : raw
  return (extension || "FILE").slice(0, 4).toUpperCase()
}

export default function V2SidebarContext(props: V2SidebarContextProps) {
  const activeDestination = createMemo(() =>
    v2DestinationForSurface(mainSurface())
  )

  return (
    <div class="v2-sidebar-context">
      <Switch>
        <Match when={activeDestination() === "chats"}>
          <V2ThreadList onNavigate={props.onNavigate} />
        </Match>
        <Match when={activeDestination() === "friends"}>
          <Show
            when={props.desktop}
            fallback={<V2FriendsSidebarContext onNavigate={props.onNavigate} />}
          >
            <section class="v2-sidebar-section" aria-label="Friends sidebar">
              <V2FriendsSidebarDirectory />
            </section>
          </Show>
        </Match>
        <Match when={activeDestination() === "files"}>
          <V2FilesSidebarContext
            desktop={props.desktop}
            onNavigate={props.onNavigate}
          />
        </Match>
        <Match when={activeDestination() === "search"}>
          <V2SearchSidebarContext
            desktop={props.desktop}
            onNavigate={props.onNavigate}
          />
        </Match>
      </Switch>
    </div>
  )
}

function V2FriendsSidebarContext(props: V2SidebarContextProps) {
  const friendsQuery = useFriends()
  const requestsQuery = useFriendRequests()
  const friends = createMemo<Friendship[]>(() =>
    friendsQuery.isPending || friendsQuery.isLoading
      ? []
      : (friendsQuery.data ?? [])
  )
  const requestCount = createMemo(() =>
    requestsQuery.isPending || requestsQuery.isLoading
      ? 0
      : (requestsQuery.data ?? []).length
  )

  const openView = (view: V2FriendsView): void => {
    showV2FriendsView(view)
    requestFriends()
    props.onNavigate?.()
  }

  return (
    <section class="v2-sidebar-section" aria-label="Friends sidebar">
      <header class="v2-sidebar-section-header">
        <span>
          <strong>Friends</strong>
          <small>
            {friendsQuery.isPending || friendsQuery.isLoading
              ? "Loading contacts"
              : `${friends().length} ${friends().length === 1 ? "contact" : "contacts"}`}
          </small>
        </span>
      </header>

      <div class="v2-sidebar-segmented" aria-label="Friends view">
        <For each={["contacts", "explore"] as const}>
          {(view) => (
            <button
              type="button"
              classList={{ "is-active": v2FriendsView() === view }}
              aria-pressed={v2FriendsView() === view}
              onClick={() => openView(view)}
            >
              {view === "contacts" ? "Contacts" : "Explore"}
            </button>
          )}
        </For>
      </div>

      <Show when={requestCount() > 0}>
        <button
          type="button"
          class="v2-sidebar-status-row"
          onClick={() => openView("contacts")}
        >
          <V2Icon name="people" />
          <span>
            <strong>
              {requestCount()} {requestCount() === 1 ? "request" : "requests"}
            </strong>
            <small>Review pending connections</small>
          </span>
        </button>
      </Show>

      <div class="v2-sidebar-compact-list" aria-label="Contacts">
        <Switch>
          <Match when={friendsQuery.isPending || friendsQuery.isLoading}>
            <div class="v2-sidebar-state" role="status">
              Loading contacts…
            </div>
          </Match>
          <Match when={friendsQuery.isError && friends().length === 0}>
            <div class="v2-sidebar-state">Contacts could not be loaded.</div>
          </Match>
          <Match when={friends().length === 0}>
            <button
              type="button"
              class="v2-sidebar-empty-action"
              onClick={() => openView("explore")}
            >
              <V2Icon name="plus" />
              <span>
                <strong>Find people</strong>
                <small>Search real Ditto profiles</small>
              </span>
            </button>
          </Match>
          <Match when={friends().length > 0}>
            <For each={friends().slice(0, 7)}>
              {(friendship) => {
                const person = () => friendshipCounterpart(friendship)
                return (
                  <div class="v2-sidebar-person-row">
                    <span>{initialsForFriendship(friendship)}</span>
                    <span>
                      <strong>
                        {friendDisplayName(person()) || "Ditto user"}
                      </strong>
                      <small>
                        {person()?.username
                          ? `@${person()?.username}`
                          : "Ditto connection"}
                      </small>
                    </span>
                  </div>
                )
              }}
            </For>
            <Show when={friends().length > 7}>
              <button
                type="button"
                class="v2-sidebar-more"
                onClick={() => openView("contacts")}
              >
                View {friends().length - 7} more
              </button>
            </Show>
          </Match>
        </Switch>
      </div>
    </section>
  )
}

function V2FilesSidebarContext(props: V2SidebarContextProps) {
  const [query, setQuery] = createSignal("")
  const { sessions } = useThreads()
  const storageQuery = useHippiusStorage()
  const artifactsQuery = useAgentArtifactsInfinite(
    () => ALL_AGENT_ARTIFACTS_ID,
    () => ({ compact: true }),
    () => 100,
    { allAgentIds: () => sessions().map((session) => session.id) }
  )
  const artifacts = createMemo<AgentArtifact[]>(() => {
    if (artifactsQuery.isPending || artifactsQuery.isLoading) return []
    const term = query().trim().toLowerCase()
    const matches = (artifactsQuery.data?.pages ?? [])
      .flatMap((page) => page.items)
      .filter((artifact) => {
        if (!term) return true
        return [artifact.title, artifact.path, artifact.originalFilename]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(term)
      })
    return props.desktop ? matches : matches.slice(0, 7)
  })
  const storageStatus = createMemo(() => {
    if (storageQuery.isPending || storageQuery.isLoading)
      return "DittoStorage loading"
    if (storageQuery.isError) return "DittoStorage unavailable"
    if (!storageQuery.data?.configured) return "DittoStorage not connected"
    if (!storageQuery.data.enabled) return "DittoStorage paused"
    return "DittoStorage connected"
  })

  const openFiles = (): void => {
    showV2FilesList()
    requestFiles({ workspaceId: null })
    props.onNavigate?.()
  }

  const createFile = (): void => {
    showV2FilesCreate()
    requestFiles({ workspaceId: null })
    props.onNavigate?.()
  }

  const openArtifact = (artifact: AgentArtifact): void => {
    showV2FileArtifact(artifact)
    requestFiles({ workspaceId: null })
    props.onNavigate?.()
  }

  return (
    <section class="v2-sidebar-section" aria-label="Files sidebar">
      <header class="v2-sidebar-section-header">
        <span>
          <strong>Files</strong>
          <small>{storageStatus()}</small>
        </span>
        <button type="button" onClick={createFile} aria-label="Add file">
          <V2Icon name="plus" />
        </button>
      </header>

      <Show when={props.desktop}>
        <label class="v2-search-field v2-sidebar-search-field">
          <V2Icon name="search" />
          <input
            type="search"
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search files"
            aria-label="Search files"
          />
        </label>
      </Show>

      <nav class="v2-sidebar-file-filters" aria-label="File ownership">
        <button
          type="button"
          class="is-active"
          aria-pressed="true"
          onClick={openFiles}
        >
          Personal
        </button>
        <button
          type="button"
          disabled
          aria-pressed="false"
          title="Shared-file indexing is not available yet"
        >
          Shared with me
        </button>
        <button
          type="button"
          disabled
          aria-pressed="false"
          title="Shared-file indexing is not available yet"
        >
          Shared
        </button>
      </nav>

      <div class="v2-sidebar-compact-list" aria-label="Recent files">
        <Switch>
          <Match when={artifactsQuery.isPending || artifactsQuery.isLoading}>
            <div class="v2-sidebar-state" role="status">
              Loading files…
            </div>
          </Match>
          <Match when={artifactsQuery.isError && artifacts().length === 0}>
            <div class="v2-sidebar-state">Files could not be loaded.</div>
          </Match>
          <Match when={artifacts().length === 0 && !!query().trim()}>
            <div class="v2-sidebar-state">No matching files.</div>
          </Match>
          <Match when={artifacts().length === 0}>
            <button
              type="button"
              class="v2-sidebar-empty-action"
              onClick={createFile}
            >
              <V2Icon name="doc" />
              <span>
                <strong>Add your first file</strong>
                <small>Create or upload into Personal</small>
              </span>
            </button>
          </Match>
          <Match when={artifacts().length > 0}>
            <For each={artifacts()}>
              {(artifact) => (
                <button
                  type="button"
                  class="v2-sidebar-file-row"
                  aria-label={`Open ${artifactLabel(artifact)}`}
                  onClick={() => openArtifact(artifact)}
                >
                  <span>{artifactKind(artifact)}</span>
                  <span>
                    <strong>{artifactLabel(artifact)}</strong>
                    <small>{artifact.path || "Workspace file"}</small>
                  </span>
                </button>
              )}
            </For>
          </Match>
        </Switch>
      </div>
    </section>
  )
}

function V2SearchSidebarContext(props: V2SidebarContextProps) {
  const openSearch = (): void => {
    requestSearch()
    props.onNavigate?.()
  }

  return (
    <section class="v2-sidebar-section" aria-label="Search sidebar">
      <header class="v2-sidebar-section-header">
        <span>
          <strong>Search</strong>
          <small>Current workspace and permissions</small>
        </span>
      </header>
      <Show
        when={props.desktop}
        fallback={
          <button
            type="button"
            class="v2-sidebar-empty-action"
            onClick={openSearch}
          >
            <V2Icon name="search" />
            <span>
              <strong>Search everything</strong>
              <small>Chats, people, and files</small>
            </span>
          </button>
        }
      >
        <V2SearchControls sidebar />
      </Show>
    </section>
  )
}
