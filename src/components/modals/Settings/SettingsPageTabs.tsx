import { createMemo, For, Show } from "solid-js"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useT } from "@/i18n"
import { type SettingsNavItem, settingsTabLabel } from "./settingsNav"
import "./SettingsPageTabs.css"

/**
 * The tab strip of a Settings page that groups several tabs (DITTO-2597).
 * Each tab keeps its own `/settings/<tab>` URL; the strip only switches
 * between the tabs of the page that holds the active one, and renders nothing
 * on a page with a single tab.
 */
export default function SettingsPageTabs(props: {
  items: readonly SettingsNavItem[]
  activeTab: SettingsSurfaceTab
  onSelect: (tab: SettingsSurfaceTab) => void
  /**
   * Name the page above the strip. Form-style pages have no heading of their
   * own; the directory pages (Agents, Connectors, ...) get theirs from the
   * Settings layout and leave this off.
   */
  showTitle?: boolean
}) {
  const t = useT()
  const page = createMemo(() =>
    props.items.find(
      (item) =>
        item.tabs?.includes(props.activeTab) ||
        item.quietTabs?.includes(props.activeTab)
    )
  )
  const tabs = () => page()?.tabs ?? []
  // The tab the strip marks current. A quiet tab marks the strip tab it opens
  // from, and otherwise the first, so the strip always has one focusable tab.
  const parent = () => page()?.quietUnder?.[props.activeTab]
  const currentTab = () => {
    const ids = tabs()
    if (ids.includes(props.activeTab)) return props.activeTab
    const under = parent()
    return under && ids.includes(under) ? under : ids[0]
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const ids = tabs()
    const current = ids.indexOf(currentTab())
    if (current < 0) return
    const next =
      event.key === "ArrowRight"
        ? (current + 1) % ids.length
        : event.key === "ArrowLeft"
          ? (current - 1 + ids.length) % ids.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? ids.length - 1
              : null
    if (next === null) return
    event.preventDefault()
    props.onSelect(ids[next])
    queueMicrotask(() =>
      document.getElementById(`settings-page-tab-${ids[next]}`)?.focus()
    )
  }
  return (
    <Show when={page() && (props.showTitle || tabs().length > 1)}>
      <div class="settings-page-head">
        <Show when={props.showTitle}>
          <h1 class="settings-page-title">
            {/* A quiet tab with no strip tab of its own is a destination
                inside the page (Delete account), so it is titled by name. */}
            {t(
              page()?.quietTabs?.includes(props.activeTab) && !parent()
                ? settingsTabLabel(props.activeTab)
                : (page()?.label ?? "")
            )}
          </h1>
        </Show>
        <Show when={tabs().length > 1}>
          <div
            class="settings-page-tabs"
            role="tablist"
            aria-label={t(page()?.label ?? "")}
            onKeyDown={onKeyDown}
          >
            <For each={tabs()}>
              {(tab) => (
                <button
                  id={`settings-page-tab-${tab}`}
                  type="button"
                  role="tab"
                  class="settings-page-tab"
                  aria-selected={currentTab() === tab ? "true" : "false"}
                  tabindex={currentTab() === tab ? 0 : -1}
                  onClick={() => props.onSelect(tab)}
                >
                  {t(settingsTabLabel(tab))}
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  )
}
