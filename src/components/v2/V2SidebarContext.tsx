import { SettingsNavCount } from "@/components/workflows/WorkflowsNavCount"
import {
  createEffect,
  createMemo,
  For,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { createStore } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { useAuth } from "@/hooks/useAuth"
import { V2FriendsSidebarDirectory } from "@/components/v2/V2FriendsSurface"
import { V2FilesSidebarDirectory } from "@/components/v2/V2FilesSurface"
import { V2Icon } from "@/components/v2/V2Brand"
import V2ChatContactsSidebar from "@/components/v2/V2ChatContactsSidebar"
import V2TemporaryChatsSidebar from "@/components/v2/V2TemporaryChatsSidebar"

import { useT } from "@/i18n"
import {
  SETTINGS_SECTION_ORDER,
  type SettingsSection,
  settingsSectionLabel,
  visibleNavigationSpaceItems,
} from "@/components/modals/Settings/settingsNav"
import { useFeatures } from "@/hooks/useFeatures"
import {
  mainSurface,
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  isNavigationSpace,
  type NavigationSpace,
  navigationSpaceTitle,
} from "@/lib/navigationSpaces"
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
        <Match when={props.forceSettings || isNavigationSpace(mainSurface())}>
          <V2SettingsSidebarContext
            space={
              props.forceSettings
                ? "settings"
                : (mainSurface() as NavigationSpace)
            }
            onNavigate={props.onNavigate}
            desktop={props.desktop}
          />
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
      </Switch>
    </div>
  )
}

interface V2SettingsSidebarContextProps extends V2SidebarContextProps {
  space?: NavigationSpace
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
  const t = useT()
  const features = useFeatures()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const surfaces = useSurfaceCoordinator()
  let settingsListRef: HTMLDivElement | undefined
  // Project the flags off the query CACHE, never `features.data`. This nav is
  // always-mounted shell chrome, so a tracked `.data` read registers the
  // app-root Suspense owner and a later features reset then remounts
  // #main-content, losing scroll and focus everywhere (#2628). Missing
  // scope/cache fails closed.
  const featureOn = (flag: string): boolean => {
    const uid = user()?.uid
    void features.dataUpdatedAt
    if (!uid) return false
    return (
      queryClient.getQueryData<{ features: Record<string, boolean> }>([
        "features",
        uid,
      ])?.features[flag] === true
    )
  }
  const space = () => props.space ?? "settings"
  const title = () => navigationSpaceTitle(space())
  const visibleItems = createMemo(() =>
    visibleNavigationSpaceItems(space(), featureOn)
  )
  const activeSection = createMemo<SettingsSection>(() => {
    const active = visibleItems().find(
      (item) => item.id === settingsSurfaceTab()
    )
    return active?.section ?? "Account"
  })
  const [expandedSections, setExpandedSections] = createStore(
    Object.fromEntries(
      SETTINGS_SECTION_ORDER.map((section) => [
        section,
        activeSection() === section,
      ])
    ) as Record<SettingsSection, boolean>
  )

  const selectSettingsTab = (tab: SettingsSurfaceTab): void => {
    if (props.onSelectTab) props.onSelectTab(tab)
    else if (space() === "ai") surfaces.openAI(tab)
    else if (space() === "connections") surfaces.openConnections(tab)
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

  onSettled(scrollActiveTabIntoView)

  createEffect(settingsSurfaceTab, (_tab, previous) => {
    if (previous === undefined) return
    setExpandedSections((sections) => {
      sections[activeSection()] = true
    })
    queueMicrotask(scrollActiveTabIntoView)
  })

  return (
    <section class="v2-sidebar-section" aria-label={`${title()} sections`}>
      <Show when={!props.desktop}>
        <header class="v2-sidebar-section-header">
          <span>
            <strong>{title()}</strong>
            <small>
              {space() === "ai"
                ? "Configure your agents and intelligence"
                : space() === "connections"
                  ? "Manage connected services and tools"
                  : "Personalize Ditto and manage your account"}
            </small>
          </span>
        </header>
      </Show>

      <div
        ref={(element) => {
          settingsListRef = element
        }}
        class="v2-sidebar-settings-list"
      >
        <Show when={space() !== "settings"}>
          <For each={visibleItems()}>
            {(item) => (
              <button
                type="button"
                class={[
                  "v2-sidebar-settings-link",
                  { "is-active": isActiveTab(item.id) },
                ]}
                aria-current={isActiveTab(item.id) ? "page" : undefined}
                onClick={() => selectSettingsTab(item.id)}
              >
                <span aria-hidden="true">{item.icon}</span>
                <strong>{t(item.label)}</strong>
                <SettingsNavCount tab={item.id} />
              </button>
            )}
          </For>
        </Show>
        <Show when={space() === "settings"}>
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
                      aria-label={t(settingsSectionLabel(section))}
                      aria-expanded={expanded() ? "true" : "false"}
                      aria-controls={sectionId}
                      onClick={() =>
                        setExpandedSections((sections) => {
                          sections[section] = !sections[section]
                        })
                      }
                    >
                      <span>{t(settingsSectionLabel(section))}</span>
                      <small aria-hidden="true">{items().length}</small>
                      <V2Icon name={expanded() ? "up" : "down"} />
                    </button>
                    <Show when={expanded()}>
                      <div
                        id={sectionId}
                        class="v2-sidebar-settings-group-items"
                      >
                        <For each={items()}>
                          {(item) => (
                            <button
                              type="button"
                              class={[
                                "v2-sidebar-settings-link",
                                {
                                  "is-active": isActiveTab(item.id),
                                  "is-danger": item.customClass === "danger",
                                },
                              ]}
                              aria-current={
                                isActiveTab(item.id) ? "page" : undefined
                              }
                              onClick={() => selectSettingsTab(item.id)}
                            >
                              <span aria-hidden="true">{item.icon}</span>
                              <strong>{t(item.label)}</strong>
                              <SettingsNavCount tab={item.id} />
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
        </Show>
      </div>
    </section>
  )
}
