import { hasShortcutModifier } from "./settingsKeyboard"
import { useQueryClient } from "@tanstack/solid-query"
import { ChevronDown } from "lucide-solid"
import { SettingsNavCount } from "@/components/workflows/WorkflowsNavCount"
import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useFeatures } from "@/hooks/useFeatures"
import {
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import {
  SETTINGS_SECTION_ORDER,
  type SettingsNavItem,
  settingsPageIdForTab,
  type SettingsSection,
  settingsSectionLabel,
  visibleSettingsTabItems,
} from "./settingsNav"
import { interfaceSpatialMotionAllowed } from "@/lib/interfaceMotion"
import "./SettingsMobileCraft.css"

/** A surrounding Account surface keeps the picker mounted across section routes. */
export const MobileSettingsSectionOwnerContext = createContext(false)

/** Reveal keyboard focus inside navigation without scrolling the Settings page. */
export function focusSettingsNavigationItem(
  container: HTMLElement | undefined,
  item: HTMLElement | undefined
): void {
  if (!container || !item) return
  item.focus({ preventScroll: true })
  const viewport = container.getBoundingClientRect()
  const target = item.getBoundingClientRect()
  const inset = 3 // Keep the focus ring inside the clipped navigation viewport.
  if (container.clientHeight > 0) {
    const top = viewport.top + container.clientTop + inset
    const bottom =
      viewport.top + container.clientTop + container.clientHeight - inset
    if (target.top < top) container.scrollTop += target.top - top
    else if (target.bottom > bottom)
      container.scrollTop += target.bottom - bottom
  }
  if (container.clientWidth > 0) {
    const left = viewport.left + container.clientLeft + inset
    const right =
      viewport.left + container.clientLeft + container.clientWidth - inset
    if (target.left < left) container.scrollLeft += target.left - left
    else if (target.right > right) container.scrollLeft += target.right - right
  }
}

export function SettingsSectionSelector(props: {
  items: SettingsNavItem[]
  activeTab: SettingsSurfaceTab
  onSelect: (tab: SettingsSurfaceTab) => void
  label?: string
  contextLabel?: string
  asPageTitle?: boolean
}) {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const [present, setPresent] = createSignal(false)
  let motion: Animation | undefined
  const currentLabelId = createUniqueId()
  const menuId = createUniqueId()
  let root: HTMLDivElement | undefined
  let trigger: HTMLButtonElement | undefined
  let menu: HTMLDivElement | undefined
  let typeahead = ""
  let typeaheadTimer: ReturnType<typeof setTimeout> | undefined
  const sectionLabel = () => props.label ?? t(msg("Settings section"))
  // Items are pages; the active tab may be any tab on one of them.
  const activeId = () =>
    settingsPageIdForTab(props.activeTab, props.items) ?? props.activeTab
  const currentItem = () => props.items.find((item) => item.id === activeId())
  const groups = createMemo(() => [
    ...SETTINGS_SECTION_ORDER.filter((section) =>
      props.items.some((item) => item.section === section)
    ),
    ...(props.items.some((item) => !item.section) ? [""] : []),
  ])
  const options = () =>
    Array.from(
      menu?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []
    )
  const close = (restore = false) => {
    setOpen(false)
    motion?.cancel()
    if (restore) trigger?.focus({ preventScroll: true })
    if (menu?.animate && interfaceSpatialMotionAllowed()) {
      motion = menu.animate(
        [{ opacity: getComputedStyle(menu).opacity }, { opacity: 0 }],
        { duration: 110, easing: "ease-out" }
      )
      motion.onfinish = () => {
        if (!open()) setPresent(false)
      }
    } else setPresent(false)
  }
  const show = (last = false) => {
    motion?.cancel()
    setPresent(true)
    setOpen(true)
    flush()
    queueMicrotask(() => {
      if (!open()) return
      const rows = options()
      focusSettingsNavigationItem(menu, last ? rows.at(-1) : rows[0])
    })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && open()) {
      event.preventDefault()
      event.stopPropagation()
      close(true)
      return
    }
    if (hasShortcutModifier(event)) return
    if (!open() || event.target === trigger) return
    const rows = options()
    const current = rows.indexOf(document.activeElement as HTMLButtonElement)
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? rows.length - 1
          : ["ArrowDown", "ArrowRight"].includes(event.key)
            ? (current + 1) % rows.length
            : ["ArrowUp", "ArrowLeft"].includes(event.key)
              ? (current - 1 + rows.length) % rows.length
              : null
    if (next !== null) {
      event.preventDefault()
      focusSettingsNavigationItem(menu, rows[next])
    } else if (event.key.length === 1 && event.key !== " ") {
      event.preventDefault()
      typeahead += event.key.toLocaleLowerCase()
      clearTimeout(typeaheadTimer)
      typeaheadTimer = setTimeout(() => {
        typeahead = ""
      }, 700)
      const ordered = [
        ...rows.slice(current + 1),
        ...rows.slice(0, current + 1),
      ]
      focusSettingsNavigationItem(
        menu,
        ordered.find((row) =>
          row.textContent?.trim().toLocaleLowerCase().startsWith(typeahead)
        )
      )
    }
  }
  createEffect(
    () => open(),
    () => {
      if (!open()) return
      const outside = (event: Event) => {
        if (event.target instanceof Node && !root?.contains(event.target))
          close()
      }
      document.addEventListener("pointerdown", outside)
      document.addEventListener("focusin", outside)
      return () => {
        document.removeEventListener("pointerdown", outside)
        document.removeEventListener("focusin", outside)
      }
    }
  )
  onCleanup(() => {
    clearTimeout(typeaheadTimer)
    motion?.cancel()
  })
  return (
    <div
      ref={(element) => {
        root = element
      }}
      class={[
        "settings-mobile-section",
        { "is-page-title": props.asPageTitle },
      ]}
      onKeyDown={onKeyDown}
    >
      <button
        ref={(element) => {
          trigger = element
        }}
        type="button"
        id="settings-mobile-section"
        class="settings-section-trigger"
        aria-label={sectionLabel()}
        aria-describedby={currentLabelId}
        aria-expanded={open() ? "true" : "false"}
        aria-controls={menuId}
        aria-haspopup="menu"
        onClick={() => (open() ? close() : show())}
        onKeyDown={(event) => {
          if (
            !open() &&
            !hasShortcutModifier(event) &&
            ["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)
          ) {
            event.preventDefault()
            if (event.repeat && (event.key === "Enter" || event.key === " "))
              return
            show(event.key === "ArrowUp")
          }
        }}
      >
        <Show when={props.contextLabel && !props.asPageTitle}>
          <span>{props.contextLabel}</span>
        </Show>
        <span
          id={currentLabelId}
          class={{ "sr-only": !!props.contextLabel && !props.asPageTitle }}
        >
          {currentItem() ? t(currentItem()!.label) : sectionLabel()}
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      <div
        ref={(element) => {
          menu = element
        }}
        id={menuId}
        role="menu"
        aria-label={sectionLabel()}
        class="studio-settings-section-groups"
        hidden={!present()}
        inert={!open()}
        aria-hidden={open() ? undefined : "true"}
      >
        <For each={groups()}>
          {(section) => (
            <div
              class="studio-settings-section-group"
              role="group"
              aria-label={
                section
                  ? t(settingsSectionLabel(section as SettingsSection))
                  : undefined
              }
            >
              <Show when={section}>
                <p class="studio-settings-nav-label">
                  {t(settingsSectionLabel(section as SettingsSection))}
                </p>
              </Show>
              <For
                each={props.items
                  .filter((item) => (item.section ?? "") === section)
                  .map((item) => item.id)}
              >
                {(id) => {
                  const item = () => props.items.find((item) => item.id === id)
                  return (
                    <button
                      type="button"
                      role="menuitemradio"
                      class="studio-settings-section-option"
                      aria-checked={activeId() === id ? "true" : "false"}
                      tabindex={-1}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault()
                          if (!event.repeat) event.currentTarget.click()
                        }
                      }}
                      onClick={() => {
                        if (activeId() !== id) props.onSelect(id)
                        close(true)
                      }}
                    >
                      <span
                        class="studio-settings-link-icon"
                        aria-hidden="true"
                      >
                        {item()?.icon}
                      </span>
                      <span>{t(item()?.label ?? "")}</span>
                      <Show when={item()}>
                        {(found) => <SettingsNavCount tab={found().id} />}
                      </Show>
                    </button>
                  )
                }}
              </For>
            </div>
          )}
        </For>
      </div>
    </div>
  )
}

/** The Account landing bypasses Settings.tsx, but needs the same section access. */
export default function MobileSettingsSections() {
  const t = useT()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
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
    return visibleSettingsTabItems((flag) => flags?.[flag] === true)
  })
  return (
    <Show when={!isDesktop()}>
      <SettingsSectionSelector
        items={items()}
        activeTab={settingsSurfaceTab()}
        contextLabel={t(msg("Settings"))}
        onSelect={(tab) => surfaces.openSettings(tab)}
      />
    </Show>
  )
}
