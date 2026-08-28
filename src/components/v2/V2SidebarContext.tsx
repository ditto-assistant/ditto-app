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
import V2ChatContactsSidebar from "@/components/v2/V2ChatContactsSidebar"
import V2TemporaryChatsSidebar from "@/components/v2/V2TemporaryChatsSidebar"

import {
  SETTINGS_SECTION_ORDER,
  type SettingsSection,
  visibleSettingsNavItems,
} from "@/components/modals/Settings/settingsNav"
import { useFeatures } from "@/hooks/useFeatures"
import {
  mainSurface,
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  v2DestinationForSurface,
  type V2PrimaryDestination,
} from "@/lib/v2Shell"

interface V2SidebarContextProps {
  desktop?: boolean
  forceDestination?: V2PrimaryDestination
  forceSettings?: boolean
  onNavigate?: () => void
}

export default function V2SidebarContext(props: V2SidebarContextProps) {
  const activeDestination = createMemo(() => {
    if (props.forceSettings || mainSurface() === "settings") return null
    return props.forceDestination ?? v2DestinationForSurface(mainSurface())
  })

  return (
    <div class="v2-sidebar-context">
      <Switch>
        <Match when={props.forceSettings || mainSurface() === "settings"}>
          <V2SettingsSidebarContext onNavigate={props.onNavigate} />
        </Match>
        <Match when={activeDestination() === "chats"}>
          <V2ChatContactsSidebar onNavigate={props.onNavigate} />
        </Match>
        <Match when={activeDestination() === "friends"}>
          <Show when={props.desktop}>
            <section class="v2-sidebar-section" aria-label="Friends sidebar">
              <V2FriendsSidebarDirectory />
            </section>
          </Show>
        </Match>
        <Match when={activeDestination() === "temporary"}>
          <V2TemporaryChatsSidebar onNavigate={props.onNavigate} />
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

const settingsSectionDomId = (section: SettingsSection): string =>
  `v2-settings-section-${section
    .toLowerCase()
    .replaceAll("&", "and")
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/(^-|-$)/g, "")}`

export function V2SettingsSidebarContext(props: V2SettingsSidebarContextProps) {
  const features = useFeatures()
  const surfaces = useSurfaceCoordinator()
  let settingsListRef: HTMLDivElement | undefined
  const visibleItems = createMemo(() => visibleSettingsNavItems(features))
  const activeSection = createMemo<SettingsSection>(() => {
    const active = visibleItems().find(
      (item) => item.id === settingsSurfaceTab()
    )
    return active?.section ?? "Account"
  })
  const [expandedSections, setExpandedSections] = createStore<
    Record<SettingsSection, boolean>
  >({
    Personalization: activeSection() === "Personalization",
    Account: activeSection() === "Account",
    Connections: activeSection() === "Connections",
    Notifications: activeSection() === "Notifications",
    "Privacy & Data": activeSection() === "Privacy & Data",
    "Plans & Usage": activeSection() === "Plans & Usage",
    Advanced: activeSection() === "Advanced",
  })

  const selectSettingsTab = (tab: SettingsSurfaceTab): void => {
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
          <small>Personalize Ditto and manage your account</small>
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
            const sectionId = settingsSectionDomId(section)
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
