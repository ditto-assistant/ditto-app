import { useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createMemo,
  For,
  type JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { useFeatures } from "@/hooks/useFeatures"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"
import {
  type NavigationSpace,
  navigationSpaceTitle,
} from "@/lib/navigationSpaces"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import {
  focusSettingsNavigationItem,
  SettingsSectionSelector,
} from "@/components/modals/Settings/MobileSettingsSections"
import {
  SETTINGS_SECTION_ORDER,
  type SettingsNavItem,
  settingsNavTitleForTab,
  visibleNavigationSpaceItems,
} from "@/components/modals/Settings/settingsNav"
import { createV2ListMotion } from "./v2ListMotion"
import "./V2StudioSettings.css"

/** Project flags from the cache, so a navigation refresh cannot suspend the shell. */
export function useStudioSettingsItems(space: Accessor<NavigationSpace>) {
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
    return visibleNavigationSpaceItems(
      space(),
      (flag) => flags?.[flag] === true
    )
  })
}

interface StudioSettingsLayoutProps {
  enabled: boolean
  space: NavigationSpace
  activeTab: SettingsSurfaceTab
  items: SettingsNavItem[]
  onSelect: (tab: SettingsSurfaceTab) => void
  children: JSX.Element
}

/** Local section navigation stays outside the content Suspense boundary. */
export default function V2StudioSettingsLayout(
  props: StudioSettingsLayoutProps
) {
  let body: HTMLDivElement | undefined
  onMount(() =>
    onCleanup(createV2ListMotion(() => body, ":scope > [data-layout-key]"))
  )
  const t = useT()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const usesDesktopNavigation = () => isDesktop()
  const title = () => t(navigationSpaceTitle(props.space))
  const groups = createMemo(() =>
    SETTINGS_SECTION_ORDER.filter((section) =>
      props.items.some((item) => item.section === section)
    )
  )
  const orderedItems = createMemo(() =>
    props.space === "settings"
      ? groups().flatMap((section) =>
          props.items.filter((item) => item.section === section)
        )
      : props.items
  )
  const activeId = () => `studio-settings-tab-${props.activeTab}`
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
        navigation,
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
        role="tab"
        aria-selected={props.activeTab === linkProps.id}
        aria-controls="studio-settings-content"
        tabIndex={props.activeTab === linkProps.id ? 0 : -1}
        class="v2-studio-settings-link"
        classList={{ "is-danger": item()?.customClass === "danger" }}
        onClick={() => props.onSelect(linkProps.id)}
      >
        <span class="v2-studio-settings-link-icon" aria-hidden="true">
          {item()?.icon}
        </span>
        <span>{t(item()?.label ?? "")}</span>
      </button>
    )
  }
  return (
    <div
      class={
        props.enabled
          ? "v2-studio-settings-layout"
          : "v2-studio-settings-pass-through"
      }
      data-space={props.space}
    >
      <Show when={props.enabled && props.space === "settings"}>
        <header class="v2-studio-settings-heading">
          <h1>{title()}</h1>
        </header>
      </Show>
      <div
        ref={(element) => {
          body = element
        }}
        class={
          props.enabled
            ? "v2-studio-settings-body"
            : "v2-studio-settings-pass-through"
        }
      >
        <Show when={props.enabled}>
          <Show
            when={usesDesktopNavigation()}
            fallback={
              <div class="v2-studio-settings-picker">
                <SettingsSectionSelector
                  items={props.items}
                  activeTab={props.activeTab}
                  onSelect={props.onSelect}
                  label={t(msg("{{space}} section"), { space: title() })}
                  asPageTitle
                />
              </div>
            }
          >
            <nav
              class="v2-studio-settings-nav"
              role="tablist"
              aria-orientation={
                props.space === "settings" ? "vertical" : "horizontal"
              }
              aria-label={t(msg("{{space}} sections"), { space: title() })}
              onKeyDown={selectWithKeyboard}
            >
              <Show
                when={props.space === "settings"}
                fallback={
                  <For each={props.items.map((item) => item.id)}>
                    {(id) => <SectionLink id={id} />}
                  </For>
                }
              >
                <For each={groups()}>
                  {(section) => (
                    <div
                      class="v2-studio-settings-nav-group"
                      role="presentation"
                    >
                      <span class="v2-studio-settings-nav-label">
                        {t(section)}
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
          </Show>
        </Show>
        <div
          data-layout-key="settings-content"
          id={props.enabled ? "studio-settings-content" : undefined}
          class={
            props.enabled
              ? "v2-studio-settings-content"
              : "v2-studio-settings-pass-through"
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
              props.space !== "settings" &&
              props.activeTab !== "agents" &&
              props.activeTab !== "apps"
            }
          >
            <header
              class={
                props.activeTab === "models"
                  ? "sr-only"
                  : "v2-studio-configuration-heading"
              }
            >
              <h1>{t(settingsNavTitleForTab(props.activeTab))}</h1>
            </header>
          </Show>
          {props.children}
        </div>
      </div>
    </div>
  )
}
