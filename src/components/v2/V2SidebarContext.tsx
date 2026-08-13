import { createMemo, For, Match, onMount, Show, Switch } from "solid-js"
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
