import { For, Suspense } from "solid-js"
import { V2AppMark, V2Icon } from "@/components/v2/V2Brand"
import V2CreateControl from "@/components/v2/V2CreateSheet"
import V2ChatContactsSidebar from "@/components/v2/V2ChatContactsSidebar"
import V2MobileNavigation from "@/components/v2/V2MobileNavigation"
import { useV2ProfileIdentity } from "@/components/v2/V2ProfileMenu"
import { useV2ShellNavigation } from "@/components/v2/V2ShellNavigationContext"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import {
  keyboardShortcut,
  shortcutAriaKeyShortcuts,
} from "@/lib/keyboardShortcuts"
import { getPlatformInfo } from "@/lib/platform"
import type { MobileChatNavigationRequest } from "./v2MobileChatNavigation"

/** One mobile navigation hierarchy; each data region owns its loading state. */
export default function V2MobileAppMenu(props: {
  onClose: () => void
  chatNavigationRequest?: MobileChatNavigationRequest
}) {
  const t = useT()
  const navigation = useV2ShellNavigation()
  const { isMac } = getPlatformInfo()

  return (
    <div class="v2-mobile-app-menu">
      <header class="v2-mobile-app-menu__header">
        <span class="v2-mobile-app-menu__title">
          <V2AppMark class="v2-mobile-sidebar-app-mark" label="Ditto" />
          <h2>
            <T>App menu</T>
          </h2>
        </span>
        <button
          type="button"
          class="v2-mobile-app-menu__icon"
          aria-label={t(msg("Search everything"))}
          aria-keyshortcuts={shortcutAriaKeyShortcuts(
            keyboardShortcut("quick-search"),
            isMac
          )}
          onClick={() => {
            props.onClose()
            navigation.openQuickSearch()
          }}
        >
          <V2Icon name="search" />
        </button>
        <button
          type="button"
          class="v2-mobile-app-menu__icon"
          aria-label={t(msg("Close app menu"))}
          onClick={props.onClose}
        >
          <V2Icon name="close" />
        </button>
      </header>

      <div class="v2-mobile-app-menu__body">
        {/* Navigation hooks also read the active Space. Keep them under a
            boundary, not just the obviously data-driven directory below. */}
        <Suspense
          fallback={
            <div
              class="v2-mobile-primary-navigation"
              role="status"
              aria-label={t(msg("Loading navigation…"))}
            >
              <For each={[0, 1, 2]}>
                {() => (
                  <span class="v2-tab-button animate-pulse" aria-hidden="true">
                    <span class="h-5 w-5 rounded bg-current opacity-10" />
                    <span class="h-2 w-10 rounded bg-current opacity-10" />
                  </span>
                )}
              </For>
            </div>
          }
        >
          <V2MobileNavigation onNavigate={props.onClose} />
        </Suspense>
        <section
          aria-label={t(msg("Spaces"))}
          class="v2-mobile-app-menu__spaces"
        >
          <h3 class="sr-only">
            <T>Spaces</T>
          </h3>
          {/* Each data reader is locally contained. Loading account/Space data
              must never replace the close control or the mounted main stage. */}
          <Suspense
            fallback={
              <div class="v2-workspace-skeleton" role="status">
                <T>Loading Spaces…</T>
              </div>
            }
          >
            <V2WorkspaceStrip />
          </Suspense>
        </section>
        <section aria-label={t(msg("Chats"))} class="v2-mobile-app-menu__chats">
          <Suspense
            fallback={
              <div class="v2-sidebar-state" role="status">
                <T>Loading chats…</T>
              </div>
            }
          >
            <V2ChatContactsSidebar
              onNavigate={props.onClose}
              navigationRequest={props.chatNavigationRequest}
            />
          </Suspense>
        </section>
      </div>
      <div class="v2-mobile-app-menu__footer">
        <Suspense
          fallback={
            <div class="v2-mobile-app-menu__account-skeleton" role="status">
              <T>Loading account…</T>
            </div>
          }
        >
          <MobileAccountButton onClose={props.onClose} />
        </Suspense>
        <div class="v2-mobile-app-menu__actions">
          <Suspense
            fallback={
              <div class="v2-mobile-app-menu__row" role="status">
                <T>Loading settings…</T>
              </div>
            }
          >
            <MobileSettingsButton onClose={props.onClose} />
          </Suspense>
          <Suspense
            fallback={
              <div class="v2-sidebar-state" role="status">
                <T>Loading actions…</T>
              </div>
            }
          >
            <V2CreateControl variant="sidebar" onNavigate={props.onClose} />
          </Suspense>
        </div>
      </div>
    </div>
  )
}

function MobileSettingsButton(props: { onClose: () => void }) {
  const surfaces = useSurfaceCoordinator()
  return (
    <button
      type="button"
      class="v2-mobile-app-menu__row"
      onClick={() => {
        props.onClose()
        surfaces.openSettings()
      }}
    >
      <V2Icon name="sliders" />
      <span>
        <T>Settings</T>
      </span>
    </button>
  )
}

function MobileAccountButton(props: { onClose: () => void }) {
  const t = useT()
  const identity = useV2ProfileIdentity()
  const surfaces = useSurfaceCoordinator()
  return (
    <button
      type="button"
      class="v2-mobile-app-menu__row is-account"
      aria-label={t(msg("Account settings"))}
      onClick={() => {
        props.onClose()
        surfaces.openSettings("general")
      }}
    >
      <span class="v2-mobile-app-menu__avatar" aria-hidden="true">
        {identity.initials()}
      </span>
      <span class="v2-mobile-app-menu__identity">
        <strong>{identity.name()}</strong>
        <small>{identity.detail() || t(msg("Account settings"))}</small>
      </span>
      <V2Icon name="forward" />
    </button>
  )
}
