import { createMemo, For, Match, onMount, Show, Switch } from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  friendDisplayName,
  type Friendship,
  friendshipCounterpart,
} from "@/api/friends"
import AtlasPipeline from "@/components/memories/AtlasPipeline"
import { V2SubjectDirectory } from "@/components/SubjectSurface"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  formatV2FileUpdatedAt,
  V2FileCategoryTabs,
  V2FileDirectoryRow,
  v2FileKind,
  type V2FilesDestination,
  V2StorageGroupSelector,
} from "@/components/v2/V2FileDirectoryControls"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import { isV2FileCategory } from "@/components/v2/v2FilesState"
import {
  showV2FriendsView,
  V2FriendsSidebarDirectory,
  v2FriendsView,
  type V2FriendsView,
} from "@/components/v2/V2FriendsSurface"
import { V2SearchControls } from "@/components/v2/V2SearchSurface"
import V2ThreadList from "@/components/v2/V2ThreadList"
import {
  FLAG_APPS,
  FLAG_COMPANIES,
  FLAG_DEDICATED_GRAPHS,
} from "@/api/features"
import {
  SETTINGS_SECTION_ORDER,
  settingsNavItems,
} from "@/components/modals/Settings/settingsNav"
import { useFriendRequests, useFriends } from "@/hooks/useFriends"
import { useFeatures } from "@/hooks/useFeatures"
import {
  mainSurface,
  memoriesTab,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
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
        <Match when={mainSurface() === "settings"}>
          <V2SettingsSidebarContext onNavigate={props.onNavigate} />
        </Match>
      </Switch>
    </div>
  )
}

function V2SettingsSidebarContext(props: V2SidebarContextProps) {
  const features = useFeatures()
  const surfaces = useSurfaceCoordinator()
  let settingsListRef: HTMLDivElement | undefined
  const visibleItems = createMemo(() =>
    settingsNavItems().filter((item) => {
      const flag =
        item.id === "companies"
          ? FLAG_COMPANIES
          : item.id === "groups"
            ? FLAG_DEDICATED_GRAPHS
            : item.id === "apps" || item.id === "developer"
              ? FLAG_APPS
              : undefined
      if (!flag) return true
      if (features.isLoading || features.isPending) return false
      return features.data?.features?.[flag] === true
    })
  )

  const selectSettingsTab = (
    tab: ReturnType<typeof settingsNavItems>[number]["id"]
  ): void => {
    surfaces.openSettings(tab)
    props.onNavigate?.()
  }

  onMount(() => {
    queueMicrotask(() => {
      const activeLink = settingsListRef?.querySelector<HTMLElement>(
        ".v2-sidebar-settings-link[aria-current='page']"
      )
      activeLink?.scrollIntoView?.({ block: "center" })
    })
  })

  return (
    <section class="v2-sidebar-section" aria-label="Settings sections">
      <header class="v2-sidebar-section-header">
        <span>
          <strong>Settings</strong>
          <small>Account, preferences, and connections</small>
        </span>
      </header>

      <div
        ref={(element) => {
          settingsListRef = element
        }}
        class="v2-sidebar-settings-list"
      >
        <For each={SETTINGS_SECTION_ORDER}>
          {(section) => {
            const items = () =>
              visibleItems().filter((item) => item.section === section)
            return (
              <Show when={items().length > 0}>
                <div class="v2-sidebar-settings-group">
                  <span class="v2-sidebar-settings-label">{section}</span>
                  <For each={items()}>
                    {(item) => (
                      <button
                        type="button"
                        class="v2-sidebar-settings-link"
                        classList={{
                          "is-active": settingsSurfaceTab() === item.id,
                          "is-danger": item.customClass === "danger",
                        }}
                        aria-current={
                          settingsSurfaceTab() === item.id ? "page" : undefined
                        }
                        onClick={() => selectSettingsTab(item.id)}
                      >
                        <span aria-hidden="true">{item.icon}</span>
                        <strong>{item.label}</strong>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            )
          }}
        </For>
      </div>
    </section>
  )
}

function V2FriendsSidebarContext(props: V2SidebarContextProps) {
  const surfaces = useSurfaceCoordinator()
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
    surfaces.openFriends()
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
  const directory = useV2FilesDirectory()
  const surfaces = useSurfaceCoordinator()
  const artifacts = () =>
    props.desktop ? directory.artifacts() : directory.artifacts().slice(0, 7)
  const projects = () =>
    props.desktop ? directory.projects() : directory.projects().slice(0, 7)

  const openDestination = (destination: V2FilesDestination): void => {
    if (isV2FileCategory(destination)) {
      directory.selectCategory(destination)
      surfaces.openFiles({ workspaceId: null })
    } else {
      surfaces.openMemories(destination === "graph" ? "map" : "subjects")
    }
    props.onNavigate?.()
  }

  const createFile = (): void => {
    directory.showCreate()
    props.onNavigate?.()
  }

  const openArtifact = (artifact: AgentArtifact): void => {
    directory.openArtifact(artifact)
    props.onNavigate?.()
  }

  const openProject = async (
    project: ReturnType<typeof projects>[number]
  ): Promise<void> => {
    await directory.openProject(project)
    props.onNavigate?.()
  }

  return (
    <section class="v2-sidebar-section" aria-label="Storage sidebar">
      <header class="v2-sidebar-section-header">
        <span>
          <strong>Storage</strong>
          <small>
            {mainSurface() === "memories"
              ? "Memories and knowledge graphs"
              : directory.storageStatus()}
          </small>
        </span>
        <Show
          when={mainSurface() === "files"}
          fallback={
            <Show when={memoriesTab() === "subjects"}>
              <button
                type="button"
                class="v2-sidebar-graph-action"
                onClick={() => surfaces.openMemories("map")}
                aria-label="Open graph"
              >
                <V2Icon name="graph" size={18} />
                <span>Graph</span>
              </button>
            </Show>
          }
        >
          <button type="button" onClick={createFile} aria-label="Add file">
            <V2Icon name="doc-plus" size={24} />
          </button>
        </Show>
      </header>

      <Show when={mainSurface() !== "memories" || memoriesTab() !== "map"}>
        <div class="v2-storage-navigation is-sidebar-navigation">
          <V2StorageGroupSelector
            class="is-sidebar"
            onNavigate={props.onNavigate}
          />
          <V2FileCategoryTabs class="is-sidebar" onSelect={openDestination} />
        </div>
      </Show>

      <Show when={props.desktop && mainSurface() === "files"}>
        <label class="v2-search-field v2-sidebar-search-field">
          <V2Icon name="search" />
          <input
            type="search"
            value={directory.query()}
            onInput={(event) => directory.setQuery(event.currentTarget.value)}
            placeholder="Search files"
            aria-label="Search files"
          />
        </label>
      </Show>

      <Show
        when={
          props.desktop &&
          mainSurface() === "memories" &&
          memoriesTab() === "subjects"
        }
      >
        <AtlasPipeline v2 />
        <V2SubjectDirectory />
      </Show>

      <Show when={mainSurface() === "files"}>
        <div
          class="v2-sidebar-compact-list is-file-list"
          aria-label={`${directory.categoryLabel()} files`}
        >
          <Switch>
            <Match when={directory.categoryPending()}>
              <div class="v2-sidebar-state" role="status">
                Loading {directory.categoryLabel().toLowerCase()}…
              </div>
            </Match>
            <Match
              when={directory.categoryError() && directory.categoryEmpty()}
            >
              <div class="v2-sidebar-state">
                {directory.categoryLabel()} could not be loaded.
              </div>
            </Match>
            <Match
              when={directory.categoryEmpty() && !!directory.query().trim()}
            >
              <div class="v2-sidebar-state">No matching files.</div>
            </Match>
            <Match
              when={
                directory.categoryEmpty() && directory.sourceFilter() !== "all"
              }
            >
              <div class="v2-sidebar-state">
                No files match {directory.sourceFilterLabel()}.
              </div>
            </Match>
            <Match when={directory.categoryEmpty()}>
              <button
                type="button"
                class="v2-sidebar-empty-action"
                disabled={directory.category() === "projects"}
                onClick={
                  directory.category() === "projects" ? undefined : createFile
                }
              >
                <V2Icon
                  name={
                    directory.category() === "projects"
                      ? "folder"
                      : directory.category() === "images"
                        ? "image"
                        : directory.category() === "audio"
                          ? "mic"
                          : "doc"
                  }
                />
                <span>
                  <strong>
                    {directory.category() === "projects"
                      ? "No projects yet"
                      : `Add ${directory.categoryLabel().toLowerCase()}`}
                  </strong>
                  <small>
                    {directory.category() === "projects"
                      ? "Ditto-created projects appear here"
                      : "Create or upload into this workspace"}
                  </small>
                </span>
              </button>
            </Match>
            <Match
              when={
                directory.category() === "projects" && projects().length > 0
              }
            >
              <For each={projects()}>
                {(project) => (
                  <V2FileDirectoryRow
                    class="is-sidebar"
                    disabled={directory.openingProject() === project.projectDir}
                    kind={project.projectType === "app" ? "APP" : "CODE"}
                    title={project.name}
                    detail={`${project.fileCount} ${
                      project.fileCount === 1 ? "file" : "files"
                    }`}
                    onClick={() => void openProject(project)}
                  />
                )}
              </For>
            </Match>
            <Match
              when={
                directory.category() !== "projects" && artifacts().length > 0
              }
            >
              <For each={artifacts()}>
                {(artifact) => (
                  <V2FileDirectoryRow
                    class="is-sidebar"
                    kind={v2FileKind(artifact)}
                    title={artifactLabel(artifact)}
                    detail={formatV2FileUpdatedAt(
                      artifact.updatedAt || artifact.createdAt
                    )}
                    onClick={() => openArtifact(artifact)}
                  />
                )}
              </For>
            </Match>
          </Switch>
          <Show when={directory.projectError()}>
            <div class="v2-sidebar-state" role="alert">
              {directory.projectError()}
            </div>
          </Show>
        </div>
      </Show>
    </section>
  )
}

function V2SearchSidebarContext(props: V2SidebarContextProps) {
  const surfaces = useSurfaceCoordinator()
  const openSearch = (): void => {
    surfaces.openSearch()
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
