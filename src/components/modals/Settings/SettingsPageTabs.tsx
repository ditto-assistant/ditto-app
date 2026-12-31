import { hasShortcutModifier } from "./settingsKeyboard"
import { PageHeading } from "@/components/shell/PageHeading"
import { createMemo, For, Show } from "solid-js"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useT } from "@/i18n"
import { type SettingsNavItem, settingsTabLabel } from "./settingsNav"
import "./SettingsPageTabs.css"

/**
 * The strip tab that represents `activeTab`, or undefined when its page shows
 * no strip (a single visible tab). A quiet tab is represented by the strip tab
 * it opens from, and otherwise by the first.
 */
export function settingsStripTab(
  items: readonly SettingsNavItem[],
  activeTab: SettingsSurfaceTab
): SettingsSurfaceTab | undefined {
  const page = items.find(
    (item) =>
      item.tabs?.includes(activeTab) || item.quietTabs?.includes(activeTab)
  )
  const ids = page?.tabs ?? []
  if (ids.length < 2) return undefined
  if (ids.includes(activeTab)) return activeTab
  const under = page?.quietUnder?.[activeTab]
  return under && ids.includes(under) ? under : ids[0]
}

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
  /** The element every strip tab controls (the Settings content panel). */
  panelId?: string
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
    if (hasShortcutModifier(event)) return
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
          <PageHeading class="settings-page-title">
            {/* A quiet tab with no strip tab of its own is a destination
                inside the page (Delete account), so it is titled by name. */}
            {t(
              page()?.quietTabs?.includes(props.activeTab) && !parent()
                ? settingsTabLabel(props.activeTab)
                : (page()?.label ?? "")
            )}
          </PageHeading>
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
                  aria-controls={props.panelId}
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
