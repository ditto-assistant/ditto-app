import {
  createMemo,
  createSignal,
  For,
  type JSX,
  lazy,
  Match,
  onCleanup,
  onMount,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import { Portal } from "solid-js/web"
import { settingsNavTitleForTab } from "@/components/modals/Settings/settingsNav"
import V2ActivityIsland from "@/components/v2/V2ActivityIsland"
import {
  toggleV2CardSurface,
  v2CardAttentionCount,
  v2CardSurfaceView,
} from "@/components/v2/v2CardSurfaceState"
import { V2Icon } from "@/components/v2/V2Brand"
import V2CreateControl from "@/components/v2/V2CreateSheet"
import V2ProfileMenu from "@/components/v2/V2ProfileMenu"
import V2SidebarContext, {
  V2SettingsSidebarContext,
} from "@/components/v2/V2SidebarContext"
import { V2ShellNavigationContext } from "@/components/v2/V2ShellNavigationContext"
import { V2DestinationButton } from "@/components/v2/V2MobileNavigation"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { FLAG_GEN_UI } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { mainSurface, type SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { ModalId, useModal } from "@/hooks/useModal"
import { registerableKeyboardShortcut } from "@/lib/keyboardShortcuts"
import { track } from "@/lib/analytics"
import {
  activityIslandNotifications,
  liquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
import { activityIslandPresentationMode } from "@/lib/activityIslandDevice"
import { useThreads } from "@/hooks/useThreads"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { V2_PRIMARY_DESTINATIONS } from "@/lib/v2Shell"
import "./v2.css"

const V2MobileSettingsSurface = lazy(async () => {
  const settings = await import("@/components/modals/Settings/Settings")
  return { default: settings.SettingsSurfaceContent }
})

interface V2ShellProps {
  chatFeed: JSX.Element
}

export default function V2Shell(props: V2ShellProps) {
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const [sidebarOpen, setSidebarOpen] = createSignal(false)
  const shellSurfaces = useSurfaceCoordinator()
  const shellModal = useModal()

  // The four global shortcuts that used to live in TopBar, which V2 deleted
  // when it retired the legacy shell (#2178). #2210 made every shortcut
  // user-editable from Settings, and it enumerates all seven ids there — so
  // without these the Keyboard Shortcuts tab would list Quick search, Show
  // shortcuts, Open settings, and New chat as rebindable while nothing on V2
  // listened for them. The other three (switch-model, focus-chat-input,
  // switch-workspace) live on in SendMessage and GraphSwitcher.
  //
  // Registered here because V2Shell is what replaced TopBar: it is mounted for
  // the whole authenticated session, so these stay live on every surface.
  createHotkey(
    () => registerableKeyboardShortcut("quick-search"),
    () => {
      track("search", { action: "view", entry: "keyboard_shortcut" })
      shellSurfaces.openSearch({ focus: true })
    },
    { ignoreInputs: false }
  )
  createHotkey(
    () => registerableKeyboardShortcut("show-shortcuts"),
    () => shellModal.createOpenHandler(ModalId.keyboardShortcuts)(),
    { ignoreInputs: true }
  )
  createHotkey(
    () => registerableKeyboardShortcut("open-settings"),
    () => {
      track("settings", { action: "view", entry: "keyboard_shortcut" })
      shellSurfaces.openSettings()
    },
    { ignoreInputs: false }
  )
  createHotkey(
    () => registerableKeyboardShortcut("new-chat"),
    () => {
      track("threads", { action: "new_chat", entry: "keyboard_shortcut" })
      shellSurfaces.openNewChat()
    },
    { ignoreInputs: false }
  )
  onMount(() => {
    const modalRoot = document.getElementById("modal-root")
    const alreadyScoped = modalRoot?.classList.contains("v2-portal-scope")
    modalRoot?.classList.add("v2-portal-scope")
    onCleanup(() => {
      if (!alreadyScoped) modalRoot?.classList.remove("v2-portal-scope")
    })
  })

  return (
    <V2ShellNavigationContext.Provider
      value={{ openSidebar: () => setSidebarOpen(true) }}
    >
      <div class="v2-product-shell" data-app-shell="v2">
        <a href="#main-content" class="v2-skip-link">
          Skip to main content
        </a>

        <Show when={isDesktop()}>
          <aside
            class="v2-desktop-sidebar"
            aria-label="Ditto navigation"
            data-sidebar-state="unified"
          >
            <V2UnifiedSidebarBoundary />
          </aside>
        </Show>

        <div class="v2-shell-stage">
          <Show
            when={
              isDesktop() &&
              v2CardAttentionCount() > 0 &&
              (mainSurface() === "new-chat" || mainSurface() === "chat")
            }
          >
            <div class="v2-desktop-attention-toggle">
              <V2ActivityIslandBoundary />
            </div>
          </Show>
          <Show when={!isDesktop()}>
            <div class="v2-persistent-island">
              <V2ActivityIslandBoundary />
            </div>
          </Show>
          <Show
            when={
              !isDesktop() &&
              (mainSurface() === "new-chat" || mainSurface() === "chat")
            }
          >
            <V2ShellHeader showSidebarTrigger={!isDesktop()} />
          </Show>
          <main id="main-content" class="v2-main-content">
            {props.chatFeed}
          </main>
        </div>

        <Show when={!isDesktop() && sidebarOpen()}>
          <V2MobileSidebar onClose={() => setSidebarOpen(false)} />
        </Show>
      </div>
    </V2ShellNavigationContext.Provider>
  )
}

function V2ActivityIslandBoundary() {
  return (
    <Suspense
      fallback={
        <div
          class="v2-island-anchor is-resolving"
          data-island-presentation="resolving"
          aria-hidden="true"
        />
      }
    >
      <V2ActivityIsland />
    </Suspense>
  )
}

function V2ShellHeader(props: { showSidebarTrigger: boolean }) {
  const { activeThreadId, sessions } = useThreads()
  const liveMode = useLiveMode()
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  const surfaces = useSurfaceCoordinator()
  const threadTitle = createMemo(() => {
    const id = activeThreadId()
    if (!id) return "Chats"
    return sessions().find((session) => session.id === id)?.title || "Chat"
  })
  const isThread = () => mainSurface() === "chat"
  const showPhysicalCardAttention = () =>
    activityIslandPresentationMode() === "physical" &&
    genUIEnabled() &&
    v2CardAttentionCount() > 0 &&
    !(
      liquidActivityIslandAlertsEnabled() &&
      activityIslandNotifications().length > 0
    )

  const backToChats = (): void => {
    surfaces.openNewChat()
  }

  const toggleLiveMode = (): void => {
    if (liveMode.isActive()) {
      liveMode.stopLiveMode()
      return
    }
    void liveMode.startLiveMode()
  }

  return (
    <header class="v2-shell-header">
      <Show
        when={isThread()}
        fallback={
          <Show when={props.showSidebarTrigger}>
            <V2ProfileMenu label="Open profile menu" />
          </Show>
        }
      >
        <button
          type="button"
          class="v2-header-back"
          aria-label="Back to chats"
          onClick={backToChats}
        >
          <V2Icon name="back" />
          <span class="v2-header-back-label">Chats</span>
        </button>
      </Show>
      <h1 class="v2-header-title">{threadTitle()}</h1>
      <Show when={showPhysicalCardAttention()}>
        <button
          type="button"
          class="v2-header-card-attention"
          aria-label={
            v2CardSurfaceView() === "cards"
              ? "Show chat"
              : `Show ${v2CardAttentionCount()} ${v2CardAttentionCount() === 1 ? "card" : "cards"} needing attention`
          }
          aria-controls="v2-attention-card-surface"
          aria-expanded={v2CardSurfaceView() === "cards"}
          onClick={toggleV2CardSurface}
        >
          <V2Icon name="bolt" />
          <span aria-hidden="true">{v2CardAttentionCount()}</span>
        </button>
      </Show>
      <button
        type="button"
        class="v2-live-header-action"
        classList={{ "is-active": liveMode.isActive() }}
        aria-label={liveMode.isActive() ? "End live mode" : "Start live mode"}
        aria-pressed={liveMode.isActive()}
        onClick={toggleLiveMode}
      >
        <V2Icon name="video" />
      </button>
    </header>
  )
}
function V2UnifiedSidebar(props: { onClose?: () => void }) {
  const isSettingsDirectory = () => mainSurface() === "settings"

  return (
    <div class="v2-unified-sidebar" data-sidebar-state="unified">
      <Show
        when={isSettingsDirectory()}
        fallback={<V2MobileUtilitySidebar onClose={props.onClose} />}
      >
        <V2MobileSettingsDirectory onClose={props.onClose} />
      </Show>
    </div>
  )
}

function V2UnifiedSidebarBoundary(props: { onClose?: () => void }) {
  return (
    <Suspense
      fallback={
        <div
          class="v2-unified-sidebar"
          data-sidebar-state="unified"
          aria-busy="true"
        >
          <div class="v2-mobile-utility-sidebar">
            <header class="v2-mobile-utility-header is-root">
              <span>Menu</span>
            </header>
            <div class="v2-workspace-skeleton" aria-hidden="true" />
          </div>
        </div>
      }
    >
      <V2UnifiedSidebar onClose={props.onClose} />
    </Suspense>
  )
}

function V2MobileSidebar(props: { onClose: () => void }) {
  let panelRef: HTMLDivElement | undefined
  const isSettingsDirectory = () => mainSurface() === "settings"
  const setPanelRef = (element: HTMLDivElement): void => {
    panelRef = element
  }

  onMount(() => {
    if (!panelRef) return
    const release = activateModalFocusTrap({
      modalElement: panelRef,
      onClose: props.onClose,
    })
    onCleanup(release)
  })

  return (
    <Portal mount={getInteractiveOverlayRoot()}>
      <div
        class="v2-sidebar-overlay v2-portal-scope"
        classList={{ "is-global-sidebar": !isSettingsDirectory() }}
        data-modal-root="true"
        data-modal-z-index="120"
      >
        <button
          type="button"
          class="v2-sidebar-scrim"
          onClick={props.onClose}
          aria-label={
            isSettingsDirectory()
              ? "Close settings navigation"
              : "Close sidebar"
          }
        />
        <div
          ref={setPanelRef}
          class="v2-mobile-sidebar"
          classList={{
            "is-settings-directory": isSettingsDirectory(),
            "is-utility-sidebar": !isSettingsDirectory(),
          }}
          role="dialog"
          aria-modal="true"
          data-sidebar-state="unified"
          aria-label={
            isSettingsDirectory()
              ? "Settings navigation"
              : "Account and workspace sidebar"
          }
          tabindex="-1"
        >
          <V2UnifiedSidebarBoundary onClose={props.onClose} />
        </div>
      </div>
    </Portal>
  )
}

type V2MobileUtilitySection = "menu" | "settings"

function V2MobileUtilitySidebar(props: { onClose?: () => void }) {
  // #2226 promoted this drawer to be the desktop sidebar too, which dragged the
  // mobile-only "settings directory in the menu" behavior onto wide screens:
  // the left pane listed Account/Billing/Connections while the active
  // destination was Chats. On desktop the pane belongs to the destination —
  // V2SidebarContext resolves that (chats -> thread list, friends -> directory,
  // settings surface -> settings nav). The inline settings directory stays
  // narrow-only, where the drawer is the sole route into settings.
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const [section, setSection] = createSignal<V2MobileUtilitySection>("menu")
  const [selectedSettingsTab, setSelectedSettingsTab] =
    createSignal<SettingsSurfaceTab>("general")
  const title = (): string =>
    section() === "menu"
      ? "Menu"
      : settingsNavTitleForTab(selectedSettingsTab())
  const openSettingsTab = (tab: SettingsSurfaceTab): void => {
    setSelectedSettingsTab(tab)
    setSection("settings")
  }

  return (
    <div
      class="v2-mobile-utility-sidebar"
      classList={{ "is-detail": section() === "settings" }}
    >
      <header
        class="v2-mobile-utility-header"
        classList={{
          "is-root": section() === "menu",
          "is-persistent": !props.onClose,
        }}
      >
        <Show when={section() !== "menu"}>
          <button
            type="button"
            class="v2-mobile-utility-back"
            onClick={() => setSection("menu")}
            aria-label="Back to menu"
          >
            <V2Icon name="back" />
          </button>
        </Show>
        <span>{title()}</span>
        <Show when={props.onClose}>
          {(onClose) => (
            <button
              type="button"
              class="v2-sidebar-close"
              onClick={onClose()}
              aria-label="Close sidebar"
            >
              <V2Icon name="close" />
            </button>
          )}
        </Show>
      </header>

      <Switch>
        <Match when={section() === "menu"}>
          <Suspense
            fallback={<div class="v2-workspace-skeleton" aria-hidden="true" />}
          >
            <V2WorkspaceStrip />
          </Suspense>

          {/* This drawer replaced the one #2208 fixed, so Create needs its
              entry point here too — otherwise New agent is unreachable on a
              phone again, which is the exact regression #2208 closed. */}
          <V2CreateControl />

          <div class="v2-mobile-utility-directory">
            <Show
              when={isDesktop()}
              fallback={
                <V2SettingsSidebarContext
                  onSelectTab={openSettingsTab}
                  showActiveState={false}
                />
              }
            >
              <V2SidebarContext desktop onNavigate={props.onClose} />
            </Show>
          </div>
          <V2UnifiedSidebarNavigation onNavigate={props.onClose} />
        </Match>

        <Match when={section() === "settings"}>
          <section
            class="v2-mobile-utility-detail is-settings"
            aria-label={`${title()} settings`}
          >
            <Suspense
              fallback={
                <div class="v2-sidebar-state" role="status">
                  Loading settings…
                </div>
              }
            >
              <div class="v2-mobile-settings-inline">
                <V2MobileSettingsSurface
                  activeTab={selectedSettingsTab}
                  onTabChange={setSelectedSettingsTab}
                  showDesktopSidebar={false}
                />
              </div>
            </Suspense>
          </section>
        </Match>
      </Switch>
    </div>
  )
}

function V2UnifiedSidebarNavigation(props: { onNavigate?: () => void }) {
  return (
    <nav class="v2-sidebar-navigation" aria-label="Primary navigation">
      <For each={V2_PRIMARY_DESTINATIONS}>
        {(destination) => (
          <V2DestinationButton
            destination={destination.id}
            compact
            onNavigate={props.onNavigate}
          />
        )}
      </For>
    </nav>
  )
}

function V2MobileSettingsDirectory(props: { onClose?: () => void }) {
  return (
    <div class="v2-mobile-settings-directory">
      <header class="v2-mobile-settings-header">
        <span>Settings</span>
        <Show when={props.onClose}>
          {(onClose) => (
            <button
              type="button"
              class="v2-sidebar-close"
              onClick={onClose()}
              aria-label="Close settings navigation"
            >
              <V2Icon name="close" />
            </button>
          )}
        </Show>
      </header>
      <div class="v2-mobile-settings-body">
        <Suspense
          fallback={
            <div class="v2-sidebar-state" role="status">
              Loading settings…
            </div>
          }
        >
          <V2SidebarContext onNavigate={props.onClose} />
        </Suspense>
      </div>
      <V2UnifiedSidebarNavigation onNavigate={props.onClose} />
    </div>
  )
}
