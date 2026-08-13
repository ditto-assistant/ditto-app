import { createMemo, For, Match, onMount, Show, Switch } from "solid-js"
import {
  friendDisplayName,
  type Friendship,
  friendshipCounterpart,
} from "@/api/friends"
import { V2Icon } from "@/components/v2/V2Brand"
import { V2FileFilterMenu } from "@/components/v2/V2FileDirectoryControls"
import V2FileDirectoryList from "@/components/v2/V2FileDirectoryList"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import { V2FriendsSidebarDirectory } from "@/components/v2/V2FriendsSurface"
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
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import {
  useSurfaceCoordinator,
  type V2FriendsView,
} from "@/hooks/useSurfaceCoordinator"
import { v2DestinationForSurface } from "@/lib/v2Shell"
import { v2Initials } from "@/components/v2/v2DisplayIdentity"

interface V2SidebarContextProps {
  desktop?: boolean
  onNavigate?: () => void
}

function initialsForFriendship(friendship: Friendship): string {
  const person = friendshipCounterpart(friendship)
  return v2Initials(
    { displayName: friendDisplayName(person), username: person?.username },
    "D"
  )
}

export default function V2SidebarContext(props: V2SidebarContextProps) {
  const activeDestination = createMemo(() => {
    if (mainSurface() === "settings") return null
    return v2DestinationForSurface(mainSurface())
  })

  return (
    <div class="v2-sidebar-context">
      <Switch>
        <Match when={mainSurface() === "settings"}>
          <V2SettingsSidebarContext onNavigate={props.onNavigate} />
        </Match>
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

interface V2SettingsSidebarContextProps extends V2SidebarContextProps {
  /**
   * Render the settings directory without navigating the shell. The mobile
   * Menu drawer drills into a tab in place, so it supplies its own handler and
   * suppresses the active-row highlight (nothing is "current" from the
   * directory's point of view until you pick something).
   */
  onSelectTab?: (tab: SettingsSurfaceTab) => void
  showActiveState?: boolean
}

export function V2SettingsSidebarContext(props: V2SettingsSidebarContextProps) {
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
    if (props.onSelectTab) props.onSelectTab(tab)
    else surfaces.openSettings(tab)
    props.onNavigate?.()
  }
  const isActiveTab = (tab: SettingsSurfaceTab): boolean =>
    props.showActiveState !== false && settingsSurfaceTab() === tab

  onMount(() => {
    queueMicrotask(() => {
      const activeLink = settingsListRef?.querySelector<HTMLElement>(
        ".v2-sidebar-settings-link[aria-current='page']"
      )
      activeLink?.scrollIntoView?.({ block: "nearest" })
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
                          "is-active": isActiveTab(item.id),
                          "is-danger": item.customClass === "danger",
                        }}
                        aria-current={isActiveTab(item.id) ? "page" : undefined}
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
    if (view === "explore") {
      surfaces.openSearch({ filter: "people", focus: true })
    } else {
      surfaces.openFriends(view)
    }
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
              classList={{ "is-active": surfaces.friendsView() === view }}
              aria-pressed={surfaces.friendsView() === view}
              onClick={() => openView(view)}
            >
              {view === "contacts" ? "Friends" : "For You"}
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

  const createFile = (): void => {
    directory.showCreate()
    props.onNavigate?.()
  }

  return (
    <section class="v2-sidebar-section" aria-label="Files sidebar">
      <header class="v2-sidebar-section-header">
        <span>
          <strong>Files</strong>
          <small>
            {mainSurface() === "memories"
              ? "Memories and knowledge graphs"
              : directory.storageStatus() || "Your documents and uploads"}
          </small>
        </span>
        <Show when={mainSurface() === "files"}>
          <button type="button" onClick={createFile} aria-label="Add file">
            <V2Icon name="doc-plus" size={24} />
          </button>
        </Show>
      </header>

      <Show when={mainSurface() === "files"}>
        <div class="v2-storage-navigation is-sidebar-navigation">
          <V2FileFilterMenu class="is-sidebar" />
        </div>
      </Show>

      <Show
        when={
          props.desktop &&
          mainSurface() === "memories" &&
          memoriesTab() === "subjects"
        }
      >
        <button
          type="button"
          class="v2-sidebar-empty-action"
          onClick={() => {
            surfaces.openFiles({ workspaceId: null })
            props.onNavigate?.()
          }}
        >
          <V2Icon name="folder" />
          <span>
            <strong>All folders</strong>
            <small>Back to Files</small>
          </span>
        </button>
      </Show>

      <Show when={mainSurface() === "files"}>
        <V2FileDirectoryList
          variant="sidebar"
          limit={props.desktop ? undefined : 7}
          onNavigate={props.onNavigate}
        />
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
      {/* One input, and it lives on the surface. The sidebar is an entry
          point on every breakpoint so desktop no longer shows a second field
          competing with the palette's own. */}
      <button
        type="button"
        class="v2-sidebar-empty-action"
        onClick={openSearch}
      >
        <V2Icon name="search" />
        <span>
          <strong>Search everything</strong>
          <small>Chats, memories, subjects, and settings</small>
        </span>
      </button>
    </section>
  )
}
