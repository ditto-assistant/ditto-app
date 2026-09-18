import { useQueryClient } from "@tanstack/solid-query"
import { ChevronDown } from "lucide-solid"
import {
  createContext,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Show,
} from "solid-js"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useAuth } from "@/hooks/useAuth"
import { useFeatures } from "@/hooks/useFeatures"
import {
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import {
  type SettingsNavItem,
  visibleNavigationSpaceItems,
} from "./settingsNav"
import "./V2SettingsMobileCraft.css"

/** A surrounding Account surface keeps the picker mounted across section routes. */
export const MobileSettingsSectionOwnerContext = createContext(false)

export function SettingsSectionSelector(props: {
  items: SettingsNavItem[]
  activeTab: SettingsSurfaceTab
  onSelect: (tab: SettingsSurfaceTab) => void
  label?: string
}) {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const currentLabelId = createUniqueId()
  const sectionLabel = () => props.label ?? t(msg("Settings section"))
  const currentItem = () =>
    props.items.find((item) => item.id === props.activeTab)
  return (
    <div class="v2-settings-mobile-section">
      <label for="settings-mobile-section">{sectionLabel()}</label>
      <DropdownMenu
        modal={false}
        open={open()}
        onOpenChange={setOpen}
        placement="bottom-start"
        sameWidth
        fitViewport
      >
        <DropdownMenuTrigger
          id="settings-mobile-section"
          class="v2-settings-section-trigger"
          aria-label={sectionLabel()}
          aria-describedby={currentLabelId}
          onKeyDown={(event) => {
            // The menu may be visible before its deferred autofocus runs.
            // Own Escape at the trigger before Settings' document hotkey.
            if (event.key !== "Escape" || !open()) return
            event.preventDefault()
            event.stopPropagation()
            setOpen(false)
          }}
        >
          <span id={currentLabelId}>
            {currentItem() ? t(currentItem()!.label) : sectionLabel()}
          </span>
          <ChevronDown size={18} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          class="v2-portal-scope v2-settings-section-menu"
          aria-label={sectionLabel()}
        >
          <DropdownMenuRadioGroup
            value={props.activeTab}
            onChange={(value) => {
              const item = props.items.find((item) => item.id === value)
              if (item) props.onSelect(item.id)
            }}
          >
            {/* Flag refreshes rebuild item objects. Key by tab ID so the open
                menu retains focused/scroll-target rows, but read labels live. */}
            <For each={props.items.map((item) => item.id)}>
              {(id) => {
                const item = () => props.items.find((item) => item.id === id)
                return (
                  <DropdownMenuRadioItem
                    class="v2-settings-section-option"
                    value={id}
                    closeOnSelect
                    textValue={t(item()?.label ?? "")}
                  >
                    {t(item()?.label ?? "")}
                  </DropdownMenuRadioItem>
                )
              }}
            </For>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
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
    return visibleNavigationSpaceItems(
      "settings",
      (flag) => flags?.[flag] === true
    )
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
