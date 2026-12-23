import { ChevronRight } from "lucide-solid"
import { createMemo, For, Show } from "solid-js"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import {
  SETTINGS_SECTION_ORDER,
  settingsPageIdForTab,
  settingsSectionLabel,
} from "@/components/modals/Settings/settingsNav"
import { BrandIcon } from "./Brand"
import { useStudioSettingsItems } from "./StudioSettingsLayout"

/**
 * Desktop Settings names its section in the top bar, and that name is the
 * section switcher. It renders identically whether the sidebar panel is open
 * or folded, so folding the panel never inserts a strip of its own above the
 * page (the panel remains the primary list of sections).
 */
export default function SettingsHeaderSwitcher(props: {
  activeTab: SettingsSurfaceTab
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const items = useStudioSettingsItems()
  const groups = createMemo(() =>
    SETTINGS_SECTION_ORDER.filter((section) =>
      items().some((item) => item.section === section)
    )
  )
  const spaceTitle = () => t(msg("Settings"))
  // Entries are pages; the active tab may be any tab on one of them.
  const activeId = () =>
    settingsPageIdForTab(props.activeTab, items()) ?? props.activeTab
  const current = () => items().find((item) => item.id === activeId())
  const select = (tab: SettingsSurfaceTab) => {
    if (tab === activeId()) return
    surfaces.openSettings(tab)
  }
  return (
    <span class="settings-header-switcher">
      <span class="settings-header-space">{spaceTitle()}</span>
      <Show when={current()}>
        {(item) => (
          <>
            {/* The chevron is silent, so assistive tech and copied text get
                a comma instead of "SettingsConnectors". */}
            <span class="sr-only">, </span>
            <ChevronRight
              size={14}
              class="settings-header-separator"
              aria-hidden="true"
            />
            <DropdownMenu modal={false} placement="bottom-start">
              <DropdownMenuTrigger
                class="settings-header-trigger"
                aria-label={t(msg("{{space}} section: {{section}}"), {
                  space: spaceTitle(),
                  section: t(item().label),
                })}
              >
                <span>{t(item().label)}</span>
                <BrandIcon name="down" size={14} />
              </DropdownMenuTrigger>
              <DropdownMenuContent class="floating-menu portal-scope settings-header-menu">
                <DropdownMenuRadioGroup
                  value={activeId()}
                  onChange={(tab) => select(tab as SettingsSurfaceTab)}
                >
                  <For each={groups()}>
                    {(section) => (
                      <DropdownMenuGroup>
                        <DropdownMenuLabel class="settings-header-menu-label">
                          {t(settingsSectionLabel(section))}
                        </DropdownMenuLabel>
                        <For
                          each={items().filter(
                            (entry) => entry.section === section
                          )}
                        >
                          {(entry) => (
                            <DropdownMenuRadioItem
                              value={entry.id}
                              closeOnSelect
                              class="settings-header-menu-item"
                            >
                              <span
                                class="studio-settings-link-icon"
                                aria-hidden="true"
                              >
                                {entry.icon}
                              </span>
                              <span>{t(entry.label)}</span>
                            </DropdownMenuRadioItem>
                          )}
                        </For>
                      </DropdownMenuGroup>
                    )}
                  </For>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </Show>
    </span>
  )
}
