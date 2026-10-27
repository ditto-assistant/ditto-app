import { createMemo, For, Show } from "solid-js"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"
import {
  type NavigationSpace,
  navigationSpaceTitle,
} from "@/lib/navigationSpaces"
import { focusSettingsNavigationItem } from "@/components/modals/Settings/MobileSettingsSections"
import { SettingsNavCount } from "@/components/workflows/WorkflowsNavCount"
import {
  SETTINGS_SECTION_ORDER,
  type SettingsNavItem,
  settingsSectionLabel,
} from "@/components/modals/Settings/settingsNav"

interface StudioSettingsNavProps {
  space: NavigationSpace
  activeTab: SettingsSurfaceTab
  items: SettingsNavItem[]
  onSelect: (tab: SettingsSurfaceTab) => void
  collapsed?: boolean
  class?: string
  /** Vertical list grouped by section, whatever the space (sidebar panels). */
  grouped?: boolean
  /** Accessible name when the list spans more than one space (Customize). */
  label?: string
}

/** One tab order and focus policy wherever configuration navigation is shown. */
export default function V2StudioSettingsNav(props: StudioSettingsNavProps) {
  const t = useT()
  const title = () => t(navigationSpaceTitle(props.space))
  const groups = createMemo(() =>
    SETTINGS_SECTION_ORDER.filter((section) =>
      props.items.some((item) => item.section === section)
    )
  )
  const orderedItems = createMemo(() =>
    props.space === "settings" || props.grouped
      ? groups().flatMap((section) =>
          props.items.filter((item) => item.section === section)
        )
      : props.items
  )
  const selectWithKeyboard = (event: KeyboardEvent) => {
    const ids = orderedItems().map((item) => item.id)
    const current = ids.indexOf(props.activeTab)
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
          ".v2-studio-panel > nav, .v2-studio-sidebar"
        ) ?? navigation,
        document.getElementById(`studio-settings-tab-${ids[next]}`) ?? undefined
      )
    )
  }
  const SectionLink = (linkProps: { id: SettingsSurfaceTab }) => {
    const item = () => props.items.find((entry) => entry.id === linkProps.id)
    return (
      <button
        id={`studio-settings-tab-${linkProps.id}`}
        type="button"
        title={props.collapsed ? t(item()?.label ?? "") : undefined}
        aria-label={props.collapsed ? t(item()?.label ?? "") : undefined}
        role="tab"
        aria-selected={props.activeTab === linkProps.id ? "true" : "false"}
        aria-controls="studio-settings-content"
        tabindex={props.activeTab === linkProps.id ? 0 : -1}
        class={[
          "v2-studio-settings-link",
          { "is-danger": item()?.customClass === "danger" },
        ]}
        onClick={() => props.onSelect(linkProps.id)}
      >
        <span class="v2-studio-settings-link-icon" aria-hidden="true">
          {item()?.icon}
        </span>
        <span>{t(item()?.label ?? "")}</span>
        <Show when={!props.collapsed}>
          <SettingsNavCount tab={linkProps.id} />
        </Show>
      </button>
    )
  }
  return (
    <nav
      class={[
        `v2-studio-settings-nav ${props.class ?? ""}`,
        { "is-collapsed": !!props.collapsed },
      ]}
      role="tablist"
      aria-orientation={
        props.space === "settings" || props.grouped ? "vertical" : "horizontal"
      }
      aria-label={
        props.label ?? t(msg("{{space}} sections"), { space: title() })
      }
      onKeyDown={selectWithKeyboard}
    >
      <Show
        when={props.space === "settings" || props.grouped}
        fallback={
          <For each={props.items.map((item) => item.id)}>
            {(id) => <SectionLink id={id} />}
          </For>
        }
      >
        <For each={groups()}>
          {(section) => (
            <div class="v2-studio-settings-nav-group" role="presentation">
              <span class="v2-studio-settings-nav-label">
                {t(settingsSectionLabel(section))}
              </span>
              <For
                each={props.items
                  .filter((item) => item.section === section)
                  .map((item) => item.id)}
              >
                {(id) => <SectionLink id={id} />}
              </For>
            </div>
          )}
        </For>
      </Show>
    </nav>
  )
}
