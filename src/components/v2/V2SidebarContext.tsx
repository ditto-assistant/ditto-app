import {
  createEffect,
  createMemo,
  For,
  Match,
  on,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { AgentTasksSidebarRail } from "@/components/agent-tasks/AgentTasksSidebarRail"
import { createStore } from "solid-js/store"
import { V2FriendsSidebarDirectory } from "@/components/v2/V2FriendsSurface"
import { V2FilesSidebarDirectory } from "@/components/v2/V2FilesSurface"
import { V2Icon } from "@/components/v2/V2Brand"
import V2ThreadList from "@/components/v2/V2ThreadList"
import V2SearchHistorySidebar from "@/components/v2/V2SearchHistorySidebar"
import {
  FLAG_APPS,
  FLAG_COMPANIES,
  FLAG_DEDICATED_GRAPHS,
} from "@/api/features"
import {
  SETTINGS_SECTION_ORDER,
  settingsNavItems,
  type SettingsSection,
} from "@/components/modals/Settings/settingsNav"
import { useFeatures } from "@/hooks/useFeatures"
import {
  mainSurface,
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { v2DestinationForSurface } from "@/lib/v2Shell"

interface V2SidebarContextProps {
  desktop?: boolean
  forceSettings?: boolean
  onNavigate?: () => void
}

export default function V2SidebarContext(props: V2SidebarContextProps) {
  const activeDestination = createMemo(() => {
    if (props.forceSettings || mainSurface() === "settings") return null
    return v2DestinationForSurface(mainSurface())
  })

  return (
    <div class="v2-sidebar-context">
      <Switch>
        <Match when={props.forceSettings || mainSurface() === "settings"}>
          <V2SettingsSidebarContext onNavigate={props.onNavigate} />
        </Match>
        <Match when={activeDestination() === "chats"}>
          <V2ThreadList onNavigate={props.onNavigate} />
        </Match>
        <Match when={activeDestination() === "friends"}>
          <Show when={props.desktop}>
            <section class="v2-sidebar-section" aria-label="Friends sidebar">
              <V2FriendsSidebarDirectory />
            </section>
          </Show>
        </Match>
        <Match when={activeDestination() === "search"}>
          {/* The Search pane's left rail was empty. Prior searches are the one
              thing that belongs here: a search is cheap to run and easy to
              lose, and the card is stored, so reopening one is free. */}
          <V2SearchHistorySidebar onNavigate={props.onNavigate} />
        </Match>
        <Match when={activeDestination() === "files"}>
          <Show when={props.desktop}>
            <V2FilesSidebarDirectory />
          </Show>
        </Match>
        <Match when={mainSurface() === "agent-tasks"}>
          <Show when={props.desktop}>
            <AgentTasksSidebarRail />
          </Show>
        </Match>
      </Switch>
    </div>
  )
}

interface V2SettingsSidebarContextProps extends V2SidebarContextProps {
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
  const activeSection = createMemo<SettingsSection>(() => {
    const active = visibleItems().find(
      (item) => item.id === settingsSurfaceTab()
    )
    return active?.section ?? "Account"
  })
  const [expandedSections, setExpandedSections] = createStore<
    Record<SettingsSection, boolean>
  >({
    Account: activeSection() === "Account",
    Organizations: activeSection() === "Organizations",
    Billing: activeSection() === "Billing",
    Tasks: activeSection() === "Tasks",
    Connections: activeSection() === "Connections",
    "Software Update": activeSection() === "Software Update",
    "Danger Zone": activeSection() === "Danger Zone",
  })

  const selectSettingsTab = (
    tab: ReturnType<typeof settingsNavItems>[number]["id"]
  ): void => {
    if (props.onSelectTab) props.onSelectTab(tab)
    else surfaces.openSettings(tab)
    props.onNavigate?.()
  }
  const isActiveTab = (tab: SettingsSurfaceTab): boolean =>
    props.showActiveState !== false && settingsSurfaceTab() === tab

  const scrollActiveTabIntoView = (): void => {
    queueMicrotask(() => {
      const activeLink = settingsListRef?.querySelector<HTMLElement>(
        ".v2-sidebar-settings-link[aria-current='page']"
      )
      activeLink?.scrollIntoView?.({ block: "nearest" })
    })
  }

  onMount(scrollActiveTabIntoView)

  createEffect(
    on(
      settingsSurfaceTab,
      () => {
        setExpandedSections(activeSection(), true)
        scrollActiveTabIntoView()
      },
      { defer: true }
    )
  )

  return (
    <section class="v2-sidebar-section" aria-label="Settings sections">
      <header class="v2-sidebar-section-header">
        <span>
          <strong>Settings</strong>
          <small>Account, organizations, and connections</small>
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
            const expanded = () => expandedSections[section]
            const sectionId = `v2-settings-section-${section
              .toLowerCase()
              .replaceAll(" ", "-")}`
            return (
              <Show when={items().length > 0}>
                <div class="v2-sidebar-settings-group">
                  <button
                    type="button"
                    class="v2-sidebar-settings-group-trigger"
                    aria-label={section}
                    aria-expanded={expanded()}
                    aria-controls={sectionId}
                    onClick={() =>
                      setExpandedSections(section, (isOpen) => !isOpen)
                    }
                  >
                    <span>{section}</span>
                    <small aria-hidden="true">{items().length}</small>
                    <V2Icon name={expanded() ? "up" : "down"} />
                  </button>
                  <Show when={expanded()}>
                    <div id={sectionId} class="v2-sidebar-settings-group-items">
                      <For each={items()}>
                        {(item) => (
                          <button
                            type="button"
                            class="v2-sidebar-settings-link"
                            classList={{
                              "is-active": isActiveTab(item.id),
                              "is-danger": item.customClass === "danger",
                            }}
                            aria-current={
                              isActiveTab(item.id) ? "page" : undefined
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
                </div>
              </Show>
            )
          }}
        </For>
      </div>
    </section>
  )
}
