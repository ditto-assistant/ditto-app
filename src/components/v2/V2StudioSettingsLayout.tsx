import { useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createMemo,
  type JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useFeatures } from "@/hooks/useFeatures"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import {
  requestAI,
  requestConnections,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"
import {
  getSettingsTabSpace,
  type NavigationSpace,
  navigationSpaceTitle,
} from "@/lib/navigationSpaces"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { SettingsSectionSelector } from "@/components/modals/Settings/MobileSettingsSections"
import {
  type SettingsNavItem,
  settingsNavTitleForTab,
  visibleNavigationSpaceItems,
  visiblePersonalSettingsItems,
} from "@/components/modals/Settings/settingsNav"
import { createV2ListMotion } from "./v2ListMotion"
import "./V2StudioSettings.css"

/** Project flags from the cache, so a navigation refresh cannot suspend the shell. */
export function useStudioSettingsItems(space: Accessor<NavigationSpace>) {
  const features = useFeatures()
  const { user } = useAuth()
  const client = useQueryClient()
  return createMemo(() => {
    void features.dataUpdatedAt
    const uid = user()?.uid
    const flags = uid
      ? client.getQueryData<{ features: Record<string, boolean> }>([
          "features",
          uid,
        ])?.features
      : undefined
    const featureOn = (flag: string) => flags?.[flag] === true
    return space() === "settings"
      ? visiblePersonalSettingsItems(featureOn)
      : visibleNavigationSpaceItems(space(), featureOn)
  })
}

interface StudioSettingsLayoutProps {
  enabled: boolean
  space: NavigationSpace
  activeTab: SettingsSurfaceTab
  items: SettingsNavItem[]
  /** Items for the compact mobile picker when it spans more than one space. */
  pickerItems?: SettingsNavItem[]
  onSelect: (tab: SettingsSurfaceTab) => void
  children: JSX.Element
}

/** Local section navigation stays outside the content Suspense boundary. */
export default function V2StudioSettingsLayout(
  props: StudioSettingsLayoutProps
) {
  let body: HTMLDivElement | undefined
  onMount(() =>
    onCleanup(createV2ListMotion(() => body, ":scope > [data-layout-key]"))
  )
  const t = useT()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  // Desktop sections live in the sidebar panel, and the top bar's title is
  // their switcher while the panel is folded (V2SettingsHeaderSwitcher). The
  // page never inserts a picker of its own there: folding the panel would
  // otherwise push the whole page down.
  const usesDesktopNavigation = () => isDesktop()
  const title = () => t(navigationSpaceTitle(props.space))
  const activeId = () => `studio-settings-tab-${props.activeTab}`
  // The mobile picker can offer the other half of Customize; choosing one of
  // its sections moves to that surface instead of rendering it here.
  const selectFromPicker = (tab: SettingsSurfaceTab) => {
    const target = getSettingsTabSpace(tab)
    if (props.space === "settings" || target === props.space)
      props.onSelect(tab)
    else if (target === "ai") requestAI(tab)
    else if (target === "connections") requestConnections(tab)
    else props.onSelect(tab)
  }
  return (
    <div
      class={
        props.enabled
          ? "v2-studio-settings-layout"
          : "v2-studio-settings-pass-through"
      }
      data-space={props.space}
    >
      <Show when={props.enabled && props.space === "settings"}>
        <header class="v2-studio-settings-heading">
          <h1>{title()}</h1>
        </header>
      </Show>
      <div
        ref={(element) => {
          body = element
        }}
        class={
          props.enabled
            ? "v2-studio-settings-body"
            : "v2-studio-settings-pass-through"
        }
      >
        {/* Desktop navigation for every configuration space (Settings,
            Agents & AI, Connections) lives in the sidebar's context panel,
            so the page carries no tab strip of its own. Phones get one
            compact section picker instead. */}
        <Show when={props.enabled && !usesDesktopNavigation()}>
          <div class="v2-studio-settings-picker">
            <SettingsSectionSelector
              items={props.pickerItems ?? props.items}
              activeTab={props.activeTab}
              onSelect={selectFromPicker}
              label={t(msg("{{space}} section"), { space: title() })}
              asPageTitle
            />
          </div>
        </Show>
        <div
          data-layout-key="settings-content"
          id={props.enabled ? "studio-settings-content" : undefined}
          class={
            props.enabled
              ? "v2-studio-settings-content"
              : "v2-studio-settings-pass-through"
          }
          role={
            props.enabled && usesDesktopNavigation() ? "tabpanel" : undefined
          }
          aria-labelledby={
            props.enabled && usesDesktopNavigation() ? activeId() : undefined
          }
        >
          <Show
            when={
              props.enabled &&
              props.space !== "settings" &&
              props.activeTab !== "agents" &&
              props.activeTab !== "apps"
            }
          >
            <header
              class={
                props.activeTab === "models"
                  ? "sr-only"
                  : "v2-studio-configuration-heading"
              }
            >
              <h1>{t(settingsNavTitleForTab(props.activeTab))}</h1>
            </header>
          </Show>
          {props.children}
        </div>
      </div>
    </div>
  )
}
