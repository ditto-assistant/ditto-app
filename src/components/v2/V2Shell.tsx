import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  on,
  onCleanup,
  onMount,
  Show,
  Suspense,
} from "solid-js"
import { Portal } from "solid-js/web"
import V2ActivityIsland from "@/components/v2/V2ActivityIsland"
import { V2Icon } from "@/components/v2/V2Brand"
import V2CreateControl from "@/components/v2/V2CreateSheet"
import V2ProfileMenu, {
  useV2ProfileIdentity,
} from "@/components/v2/V2ProfileMenu"
import V2SettingsButton from "@/components/v2/V2SettingsButton"
import V2SidebarContext from "@/components/v2/V2SidebarContext"
import { V2ShellNavigationContext } from "@/components/v2/V2ShellNavigationContext"
import V2ThreadList from "@/components/v2/V2ThreadList"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import { V2KitchenNavigationIcon } from "@/components/v2/V2KitchenIcons"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { formatDollarBalance } from "@/lib/billingFormat"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import {
  shouldShowV2Dock,
  V2_DOCK_DESTINATIONS,
  V2_PRIMARY_DESTINATIONS,
  V2_SEARCH_DESTINATION,
  v2DestinationForSurface,
  type V2PrimaryDestination,
} from "@/lib/v2Shell"
import "./v2.css"

interface V2ShellProps {
  chatFeed: JSX.Element
}

export default function V2Shell(props: V2ShellProps) {
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const [sidebarOpen, setSidebarOpen] = createSignal(isDesktop())

  onMount(() => {
    const modalRoot = document.getElementById("modal-root")
    const alreadyScoped = modalRoot?.classList.contains("v2-portal-scope")
    modalRoot?.classList.add("v2-portal-scope")
    onCleanup(() => {
      if (!alreadyScoped) modalRoot?.classList.remove("v2-portal-scope")
    })
  })

  createEffect(
    on(
      isDesktop,
      (desktop) => {
        setSidebarOpen(desktop)
      },
      { defer: true }
    )
  )

  return (
    <V2ShellNavigationContext.Provider
      value={{ openSidebar: () => setSidebarOpen(true) }}
    >
      <div
        class="v2-product-shell"
        classList={{
          "is-desktop-sidebar-collapsed": isDesktop() && !sidebarOpen(),
        }}
        data-app-shell="v2"
      >
        <a href="#main-content" class="v2-skip-link">
          Skip to main content
        </a>

        <Show when={isDesktop() && sidebarOpen()}>
          <aside class="v2-desktop-sidebar" aria-label="Ditto navigation">
            <V2Sidebar
              persistent
              onCollapse={() => setSidebarOpen(false)}
              onNavigate={() => undefined}
            />
          </aside>
        </Show>

        <div class="v2-shell-stage">
          <Show when={isDesktop() && !sidebarOpen()}>
            <div class="v2-collapsed-sidebar-trigger">
              <ProfileButton
                onClick={() => setSidebarOpen(true)}
                label="Expand sidebar"
              />
            </div>
          </Show>
          <Show
            when={
              !isDesktop() &&
              mainSurface() !== "new-chat" &&
              mainSurface() !== "chat"
            }
          >
            <div class="v2-persistent-island">
              <V2ActivityIsland />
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
          <V2MobileNavigation />
        </div>

        <Show when={!isDesktop() && sidebarOpen()}>
          <V2MobileSidebar onClose={() => setSidebarOpen(false)} />
        </Show>
      </div>
    </V2ShellNavigationContext.Provider>
  )
}

function V2ShellHeader(props: { showSidebarTrigger: boolean }) {
  const { activeThreadId, sessions } = useThreads()
  const liveMode = useLiveMode()
  const surfaces = useSurfaceCoordinator()
  const threadTitle = createMemo(() => {
    const id = activeThreadId()
    if (!id) return "Chats"
    return sessions().find((session) => session.id === id)?.title || "Chat"
  })
  const isThread = () => mainSurface() === "chat"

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

      <V2ActivityIsland />
      <h1 class="v2-header-title">{threadTitle()}</h1>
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

function V2MobileNavigation() {
  return (
    <Show when={shouldShowV2Dock(mainSurface())}>
      <nav class="v2-tab-bar" aria-label="Primary">
        <div class="v2-dock-cluster">
          <For each={V2_DOCK_DESTINATIONS}>
            {(destination) => (
              <DestinationButton destination={destination.id} compact />
            )}
          </For>
        </div>
        <DestinationButton
          destination={V2_SEARCH_DESTINATION.id}
          compact
          detached
        />
      </nav>
    </Show>
  )
}

function DestinationButton(props: {
  destination: V2PrimaryDestination
  compact?: boolean
  detached?: boolean
  onNavigate?: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  const selected = () =>
    v2DestinationForSurface(mainSurface()) === props.destination
  const definition = () =>
    V2_PRIMARY_DESTINATIONS.find((item) => item.id === props.destination)!

  const navigate = (): void => {
    surfaces.openPrimary(props.destination)
    props.onNavigate?.()
  }

  return (
    <button
      type="button"
      class={props.compact ? "v2-tab-button" : "v2-sidebar-nav-button"}
      classList={{
        "is-selected": selected(),
        "is-detached-search": !!props.detached,
      }}
      aria-current={selected() ? "page" : undefined}
      aria-label={props.detached ? definition().label : undefined}
      onClick={navigate}
    >
      <V2KitchenNavigationIcon
        name={props.destination}
        class="v2-navigation-icon"
        data-v2-navigation-icon={props.destination}
        aria-hidden="true"
      />
      <span>
        <strong>{definition().label}</strong>
        <Show when={!props.compact}>
          <small>{destinationDescription(props.destination)}</small>
        </Show>
      </span>
    </button>
  )
}

function destinationDescription(destination: V2PrimaryDestination): string {
  switch (destination) {
    case "chats":
      return "Conversations and decisions"
    case "friends":
      return "People and shared context"
    case "files":
      return "Storage, memories, and graphs"
    case "search":
      return "Find anything in this workspace"
  }
}

function V2Sidebar(props: {
  persistent?: boolean
  onCollapse?: () => void
  onNavigate: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  const openAccount = (): void => {
    surfaces.openSettings("general")
    props.onNavigate()
  }
  const openSearch = (): void => {
    surfaces.openPrimary("search")
    props.onNavigate()
  }

  return (
    <div class="v2-sidebar-content">
      <header class="v2-sidebar-header">
        <ProfileButton
          onClick={openAccount}
          label="Open Account settings"
          expanded
        />
        <V2SettingsButton onNavigate={props.onNavigate} />
        <button
          type="button"
          class="v2-sidebar-close"
          onClick={() =>
            props.persistent ? props.onCollapse?.() : props.onNavigate()
          }
          aria-label={props.persistent ? "Collapse sidebar" : "Close sidebar"}
        >
          <V2Icon name="back" />
        </button>
      </header>

      <div class="v2-sidebar-body">
        <Suspense
          fallback={<div class="v2-workspace-skeleton" aria-hidden="true" />}
        >
          <V2WorkspaceStrip />
        </Suspense>
        <Suspense
          fallback={
            <div class="v2-sidebar-state" role="status">
              Loading sidebar…
            </div>
          }
        >
          <Show
            when={props.persistent || mainSurface() === "settings"}
            fallback={
              <>
                <button
                  type="button"
                  class="v2-sidebar-search-entry"
                  aria-label="Search Ditto"
                  onClick={openSearch}
                >
                  <V2Icon name="search" />
                  <span>
                    <strong>Search</strong>
                    <small>Chats, friends, and storage</small>
                  </span>
                  <V2Icon name="forward" />
                </button>
                <V2ThreadList onNavigate={props.onNavigate} />
              </>
            }
          >
            <V2SidebarContext
              desktop={props.persistent}
              onNavigate={props.onNavigate}
            />
          </Show>
        </Suspense>
      </div>

      <div class="v2-sidebar-command-area">
        <V2SidebarBalance />
        <Show when={props.persistent}>
          <V2CreateControl />
        </Show>
        <nav class="v2-sidebar-navigation" aria-label="Primary navigation">
          <div class="v2-dock-cluster">
            <For each={V2_DOCK_DESTINATIONS}>
              {(destination) => (
                <DestinationButton
                  destination={destination.id}
                  compact
                  onNavigate={props.onNavigate}
                />
              )}
            </For>
          </div>
          <DestinationButton
            destination={V2_SEARCH_DESTINATION.id}
            compact
            detached
            onNavigate={props.onNavigate}
          />
        </nav>
      </div>
    </div>
  )
}

function V2SidebarBalance() {
  const profile = useUser()
  const surfaces = useSurfaceCoordinator()
  const balance = createMemo(() =>
    profile.isPending || profile.isLoading
      ? "—"
      : formatDollarBalance(profile.data?.balance)
  )

  return (
    <button
      type="button"
      class="v2-sidebar-balance"
      onClick={() => surfaces.openSettings("usage")}
      aria-label={`Open usage. Balance ${balance()}`}
    >
      <span>Balance</span>
      <strong>{balance()}</strong>
      <span class="v2-sidebar-balance-info" aria-hidden="true">
        i
      </span>
    </button>
  )
}

function ProfileButton(props: {
  onClick: () => void
  label: string
  expanded?: boolean
}) {
  const identity = useV2ProfileIdentity()

  return (
    <Show
      when={props.expanded}
      fallback={
        <button
          type="button"
          class="v2-avatar-button"
          onClick={props.onClick}
          aria-label={props.label}
        >
          <span class="v2-avatar-initials">{identity.initials()}</span>
          <V2Icon name="forward" class="v2-avatar-chevron" />
        </button>
      }
    >
      <button
        type="button"
        class="v2-profile-expanded"
        onClick={props.onClick}
        aria-label={props.label}
      >
        <span class="v2-avatar-initials">{identity.initials()}</span>
        <span class="v2-profile-identity">
          <strong>{identity.name()}</strong>
          <small>{identity.detail() || "Account and workspace"}</small>
        </span>
      </button>
    </Show>
  )
}

function V2MobileSidebar(props: { onClose: () => void }) {
  let panelRef: HTMLDivElement | undefined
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
        data-modal-root="true"
        data-modal-z-index="120"
      >
        <button
          type="button"
          class="v2-sidebar-scrim"
          onClick={props.onClose}
          aria-label="Close sidebar"
        />
        <div
          ref={setPanelRef}
          class="v2-mobile-sidebar"
          role="dialog"
          aria-modal="true"
          aria-label="Account and workspace sidebar"
          tabindex="-1"
        >
          <V2Sidebar onNavigate={props.onClose} />
        </div>
      </div>
    </Portal>
  )
}
