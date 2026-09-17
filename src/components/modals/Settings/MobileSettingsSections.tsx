import { useQueryClient } from "@tanstack/solid-query"
import { createMemo, For, Show } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useFeatures } from "@/hooks/useFeatures"
import {
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { T, useT } from "@/i18n"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { type SettingsNavItem, visibleSettingsNavItems } from "./settingsNav"
import "./V2SettingsMobileCraft.css"

export function SettingsSectionSelector(props: {
  items: SettingsNavItem[]
  activeTab: SettingsSurfaceTab
  onSelect: (tab: SettingsSurfaceTab) => void
}) {
  const t = useT()
  return (
    <div class="v2-settings-mobile-section">
      <label for="settings-mobile-section">
        <T>Settings section</T>
      </label>
      <select
        id="settings-mobile-section"
        value={props.activeTab}
        onChange={(event) => {
          const item = props.items.find(
            (item) => item.id === event.currentTarget.value
          )
          if (item) props.onSelect(item.id)
        }}
      >
        <For each={props.items}>
          {(item) => <option value={item.id}>{t(item.label)}</option>}
        </For>
      </select>
    </div>
  )
}

/** The Account landing bypasses Settings.tsx, but needs the same section access. */
export default function MobileSettingsSections() {
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const features = useFeatures()
  const { user } = useAuth()
  const client = useQueryClient()
  const surfaces = useSurfaceCoordinator()
  // Match Settings.tsx: project cached flags, never read pending query.data.
  const items = createMemo(() => {
    void features.dataUpdatedAt
    const uid = user()?.uid
    const flags = uid
      ? client.getQueryData<{ features: Record<string, boolean> }>([
          "features",
          uid,
        ])?.features
      : undefined
    return visibleSettingsNavItems((flag) => flags?.[flag] === true)
  })
  return (
    <Show when={!isDesktop()}>
      <SettingsSectionSelector
        items={items()}
        activeTab={settingsSurfaceTab()}
        onSelect={(tab) => surfaces.openSettings(tab)}
      />
    </Show>
  )
}
