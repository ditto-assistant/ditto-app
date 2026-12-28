import { hasShortcutModifier } from "@/components/modals/Settings/settingsKeyboard"
import { createMemo, For, Show } from "solid-js"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"
import { focusSettingsNavigationItem } from "@/components/modals/Settings/MobileSettingsSections"
import { SettingsNavCount } from "@/components/workflows/WorkflowsNavCount"
import {
  SETTINGS_SECTION_ORDER,
  type SettingsNavItem,
  settingsPageIdForTab,
  settingsSectionLabel,
} from "@/components/modals/Settings/settingsNav"

interface StudioSettingsNavProps {
  activeTab: SettingsSurfaceTab
  items: SettingsNavItem[]
  onSelect: (tab: SettingsSurfaceTab) => void
  collapsed?: boolean
  class?: string
}

/**
 * One tab order and focus policy wherever Settings navigation is shown: a
 * vertical list grouped by section. The former Customize pages are the Ditto
 * and Connections sections (DITTO-2472).
 */
export default function StudioSettingsNav(props: StudioSettingsNavProps) {
  const t = useT()
  const items = createMemo(() => props.items)
  const groups = createMemo(() =>
    SETTINGS_SECTION_ORDER.filter((section) =>
      items().some((item) => item.section === section)
    )
  )
  // The list holds pages; any tab of a page selects that page's entry.
  const activeId = createMemo(
    () => settingsPageIdForTab(props.activeTab, items()) ?? props.activeTab
  )
  const orderedItems = createMemo(() =>
    groups().flatMap((section) =>
      items().filter((item) => item.section === section)
    )
  )
  const selectWithKeyboard = (event: KeyboardEvent) => {
    if (hasShortcutModifier(event)) return
    const ids = orderedItems().map((item) => item.id)
    const current = ids.indexOf(activeId())
    if (current < 0) return
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? ids.length - 1
          : ["ArrowRight", "ArrowDown"].includes(event.key)
            ? (current + 1) % ids.length
            : ["ArrowLeft", "ArrowUp"].includes(event.key)
              ? (current - 1 + ids.length) % ids.length
              : null
    if (next === null) return
    event.preventDefault()
    const navigation = event.currentTarget as HTMLElement
    props.onSelect(ids[next])
    queueMicrotask(() =>
      focusSettingsNavigationItem(
        // In the desktop panel the list is its own scroller; elsewhere the
        // sidebar scrolls.
        navigation.closest<HTMLElement>(
          ".studio-panel > nav, .studio-sidebar"
        ) ?? navigation,
        document.getElementById(`studio-settings-tab-${ids[next]}`) ?? undefined
      )
    )
  }
  const SectionLink = (linkProps: { id: SettingsSurfaceTab }) => {
    const item = () => items().find((entry) => entry.id === linkProps.id)
    const label = () => t(item()?.label ?? "")
    // Folded to icons, a section is named by a tooltip to its right, as the
    // rail's agents are. Spelled out, the row names itself: no tooltip.
    return (
      <Tooltip
        placement="right"
        gutter={10}
        open={props.collapsed ? undefined : false}
      >
        <TooltipTrigger
          id={`studio-settings-tab-${linkProps.id}`}
          type="button"
          aria-label={props.collapsed ? label() : undefined}
          role="tab"
          aria-selected={activeId() === linkProps.id ? "true" : "false"}
          aria-controls="studio-settings-content"
          tabindex={activeId() === linkProps.id ? 0 : -1}
          class={[
            "studio-settings-link",
            { "is-danger": item()?.customClass === "danger" },
          ]}
          onClick={() => props.onSelect(linkProps.id)}
        >
          <span class="studio-settings-link-icon" aria-hidden="true">
            {item()?.icon}
          </span>
          <span>{label()}</span>
          <Show when={!props.collapsed}>
            <SettingsNavCount tab={linkProps.id} />
          </Show>
        </TooltipTrigger>
        <Show when={props.collapsed}>
          <TooltipContent class="studio-rail__tooltip">
            {label()}
          </TooltipContent>
        </Show>
      </Tooltip>
    )
  }
  return (
    <nav
      class={[
        `studio-settings-nav ${props.class ?? ""}`,
        { "is-collapsed": !!props.collapsed },
      ]}
      role="tablist"
      aria-orientation="vertical"
      aria-label={t(msg("{{space}} sections"), { space: t(msg("Settings")) })}
      onKeyDown={selectWithKeyboard}
    >
      <For each={groups()}>
        {(section) => (
          <div class="studio-settings-nav-group" role="presentation">
            <span class="studio-settings-nav-label">
              {t(settingsSectionLabel(section))}
            </span>
            <For
              each={items()
                .filter((item) => item.section === section)
                .map((item) => item.id)}
            >
              {(id) => <SectionLink id={id} />}
            </For>
          </div>
        )}
      </For>
    </nav>
  )
}
