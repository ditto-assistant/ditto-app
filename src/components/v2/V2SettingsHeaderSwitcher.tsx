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
  getSettingsTabSpace,
  type NavigationSpace,
} from "@/lib/navigationSpaces"
import {
  SETTINGS_SECTION_ORDER,
  settingsSectionLabel,
} from "@/components/modals/Settings/settingsNav"
import { V2Icon } from "./V2Brand"
import { useStudioSettingsItems } from "./V2StudioSettingsLayout"

/**
 * Desktop configuration spaces name their section in the top bar, and that
 * name is the section switcher. It renders identically whether the sidebar
 * panel is open or folded, so folding the panel never inserts a strip of its
 * own above the page (the panel remains the primary list of sections).
 */
export default function V2SettingsHeaderSwitcher(props: {
  space: NavigationSpace
  activeTab: SettingsSurfaceTab
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const settings = useStudioSettingsItems(() => "settings")
  const ai = useStudioSettingsItems(() => "ai")
  const connections = useStudioSettingsItems(() => "connections")
  // Customize is one menu in the panel (Agents & AI + Connections); match it.
  const items = createMemo(() =>
    props.space === "settings" ? settings() : [...ai(), ...connections()]
  )
  const groups = createMemo(() =>
    SETTINGS_SECTION_ORDER.filter((section) =>
      items().some((item) => item.section === section)
    )
  )
  const spaceTitle = () =>
    props.space === "settings" ? t(msg("Settings")) : t(msg("Customize"))
  const current = () => items().find((item) => item.id === props.activeTab)
  const select = (tab: SettingsSurfaceTab) => {
    if (tab === props.activeTab) return
    const space = getSettingsTabSpace(tab)
    if (space === "connections") surfaces.openConnections(tab)
    else if (space === "ai") surfaces.openAI(tab)
    else surfaces.openSettings(tab)
  }
  return (
    <span class="v2-settings-header-switcher">
      <span class="v2-settings-header-space">{spaceTitle()}</span>
      <Show when={current()}>
        {(item) => (
          <>
            <ChevronRight
              size={14}
              class="v2-settings-header-separator"
              aria-hidden="true"
            />
            <DropdownMenu modal={false} placement="bottom-start">
              <DropdownMenuTrigger
                class="v2-settings-header-trigger"
                aria-label={t(msg("{{space}} section: {{section}}"), {
                  space: spaceTitle(),
                  section: t(item().label),
                })}
              >
                <span>{t(item().label)}</span>
                <V2Icon name="down" size={14} />
              </DropdownMenuTrigger>
              <DropdownMenuContent class="v2-floating-menu v2-portal-scope v2-settings-header-menu">
                <DropdownMenuRadioGroup
                  value={props.activeTab}
                  onChange={(tab) => select(tab as SettingsSurfaceTab)}
                >
                  <For each={groups()}>
                    {(section) => (
                      <DropdownMenuGroup>
                        <DropdownMenuLabel class="v2-settings-header-menu-label">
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
                              class="v2-settings-header-menu-item"
                            >
                              <span
                                class="v2-studio-settings-link-icon"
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
