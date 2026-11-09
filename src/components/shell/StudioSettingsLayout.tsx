import { useQueryClient } from "@tanstack/solid-query"
import { createMemo, onSettled, Show } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useFeatures } from "@/hooks/useFeatures"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"
import { settingsTabLayout } from "@/lib/navigationSpaces"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { SettingsSectionSelector } from "@/components/modals/Settings/MobileSettingsSections"
import {
  type SettingsNavItem,
  settingsPageIdForTab,
  settingsPageTitleForTab,
  visibleSettingsTabItems,
} from "@/components/modals/Settings/settingsNav"
import { createListMotion } from "./listMotion"
import "./StudioSettings.css"
import type { JSX } from "@solidjs/web"

/** Project flags from the cache, so a navigation refresh cannot suspend the shell. */
export function useStudioSettingsItems() {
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
    return visibleSettingsTabItems((flag) => flags?.[flag] === true)
  })
}

interface StudioSettingsLayoutProps {
  enabled: boolean
  activeTab: SettingsSurfaceTab
  items: SettingsNavItem[]
  onSelect: (tab: SettingsSurfaceTab) => void
  children: JSX.Element
}

/** Local section navigation stays outside the content Suspense boundary. */
export default function StudioSettingsLayout(props: StudioSettingsLayoutProps) {
  let body: HTMLDivElement | undefined
  onSettled(() => {
    return createListMotion(() => body, ":scope > [data-layout-key]")
  })
  const t = useT()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  // Desktop sections live in the sidebar panel, and the top bar's title is
  // their switcher while the panel is folded (SettingsHeaderSwitcher). The
  // page never inserts a picker of its own there: folding the panel would
  // otherwise push the whole page down.
  const usesDesktopNavigation = () => isDesktop()
  const title = () => t(msg("Settings"))
  // The nav renders one entry per page, so label the panel by the entry of
  // the page that holds the active tab.
  const activeId = () =>
    `studio-settings-tab-${settingsPageIdForTab(props.activeTab, props.items) ?? props.activeTab}`
  // The former Customize pages (Apps, Agents, Models, ...) are full-width
  // directories rather than forms. They are Settings pages (DITTO-2472) but
  // keep that layout; `data-space` only selects it.
  const layout = () => settingsTabLayout(props.activeTab)
  return (
    <div
      class={
        props.enabled
          ? "studio-settings-layout"
          : "studio-settings-pass-through"
      }
      data-space={layout()}
    >
      <Show when={props.enabled && layout() === "settings"}>
        <header class="studio-settings-heading">
          <h1>{title()}</h1>
        </header>
      </Show>
      <div
        ref={(element) => {
          body = element
        }}
        class={
          props.enabled
            ? "studio-settings-body"
            : "studio-settings-pass-through"
        }
      >
        {/* Desktop Settings navigation lives in the sidebar's context
            panel, so the page carries no tab strip of its own. Phones get
            one compact section picker instead. */}
        <Show when={props.enabled && !usesDesktopNavigation()}>
          <div class="studio-settings-picker">
            <SettingsSectionSelector
              items={props.items}
              activeTab={props.activeTab}
              onSelect={props.onSelect}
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
              ? "studio-settings-content"
              : "studio-settings-pass-through"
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
              layout() !== "settings" &&
              props.activeTab !== "agents" &&
              props.activeTab !== "apps"
            }
          >
            <header
              class={
                props.activeTab === "models"
                  ? "sr-only"
                  : "studio-configuration-heading"
              }
            >
              <h1>{t(settingsPageTitleForTab(props.activeTab))}</h1>
            </header>
          </Show>
          {props.children}
        </div>
      </div>
    </div>
  )
}
