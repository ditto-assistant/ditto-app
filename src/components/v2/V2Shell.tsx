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
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import V2CreateControl from "@/components/v2/V2CreateSheet"
import V2SidebarContext from "@/components/v2/V2SidebarContext"
import { V2SidebarWorkspaceSummary } from "@/components/v2/V2WorkspaceStrip"
import {
  activateV2OnboardingDevMode,
  deactivateV2OnboardingDevMode,
  v2OnboardingDevEnabled,
} from "@/components/v2/v2OnboardingDevState"
import { useAuth } from "@/hooks/useAuth"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import {
  mainSurface,
  requestFiles,
  requestFriends,
  requestNewChat,
  requestSearch,
  requestSettings,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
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

const destinationIcons: Record<
  V2PrimaryDestination,
  "chat" | "people" | "folder" | "search"
> = {
  chats: "chat",
  files: "folder",
  friends: "people",
  search: "search",
}

export default function V2Shell(props: V2ShellProps) {
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const [sidebarOpen, setSidebarOpen] = createSignal(isDesktop())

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
    <div
      class="v2-product-shell"
      classList={{
        "is-desktop-sidebar-collapsed": isDesktop() && !sidebarOpen(),
        "is-onboarding-preview": v2OnboardingDevEnabled(),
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
            <V2OnboardingDevButton />
          </div>
        </Show>
        <Show when={!isDesktop()}>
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
          <V2ShellHeader
            showSidebarTrigger={!isDesktop()}
            onOpenSidebar={() => setSidebarOpen(true)}
          />
        </Show>
        <main id="main-content" class="v2-main-content">
          {props.chatFeed}
        </main>
        <Show
          when={
            !isDesktop() &&
            mainSurface() !== "chat" &&
            mainSurface() !== "settings" &&
            mainSurface() !== "search"
          }
        >
          <div class="v2-mobile-create-slot">
            <V2CreateControl placement="mobile" />
          </div>
        </Show>
        <V2MobileNavigation />
      </div>

      <Show when={!isDesktop() && sidebarOpen()}>
        <V2MobileSidebar onClose={() => setSidebarOpen(false)} />
      </Show>
    </div>
  )
}

function V2ShellHeader(props: {
  showSidebarTrigger: boolean
  onOpenSidebar: () => void
}) {
  const { activeThreadId, sessions, setActiveThreadId } = useThreads()
  const threadTitle = createMemo(() => {
    const id = activeThreadId()
    if (!id) return "Chats"
    return sessions().find((session) => session.id === id)?.title || "Chat"
  })
  const isThread = () => mainSurface() === "chat"

  const backToChats = (): void => {
    setActiveThreadId(null)
    requestNewChat()
  }

  return (
    <header class="v2-shell-header">
      <Show
        when={isThread()}
        fallback={
          <Show when={props.showSidebarTrigger}>
            <ProfileButton onClick={props.onOpenSidebar} label="Open sidebar" />
          </Show>
        }
      >
        <button type="button" class="v2-header-back" onClick={backToChats}>
          <V2Icon name="back" />
          <span>Chats</span>
        </button>
      </Show>

      <h1 class="v2-header-title">{threadTitle()}</h1>
      <V2OnboardingDevButton />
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
  const { setActiveThreadId } = useThreads()
  const selected = () =>
    v2DestinationForSurface(mainSurface()) === props.destination
  const definition = () =>
    V2_PRIMARY_DESTINATIONS.find((item) => item.id === props.destination)!

  const navigate = (): void => {
    switch (props.destination) {
      case "chats":
        setActiveThreadId(null)
        requestNewChat()
        break
      case "friends":
        requestFriends()
        break
      case "files":
        requestFiles({ workspaceId: null })
        break
      case "search":
        requestSearch()
        break
    }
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
      <V2Icon name={destinationIcons[props.destination]} />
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
      return "Documents and media"
    case "search":
      return "Find anything in this workspace"
  }
}

function V2Sidebar(props: {
  persistent?: boolean
  onCollapse?: () => void
  onNavigate: () => void
}) {
  const openAccount = (): void => {
    setSettingsSurfaceTab("general")
    requestSettings()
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
        <V2OnboardingDevButton />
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
        <Show
          when={v2OnboardingDevEnabled()}
          fallback={
            <>
              <Suspense
                fallback={
                  <div class="v2-sidebar-workspace-card" aria-hidden="true" />
                }
              >
                <V2SidebarWorkspaceSummary />
              </Suspense>
              <Suspense
                fallback={
                  <div class="v2-sidebar-state" role="status">
                    Loading sidebar…
                  </div>
                }
              >
                <V2SidebarContext
                  desktop={!!props.persistent}
                  onNavigate={props.onNavigate}
                />
              </Suspense>
            </>
          }
        >
          <V2NewUserSidebarPreview />
        </Show>
      </div>

      <div class="v2-sidebar-command-area">
        <Show when={props.persistent && !v2OnboardingDevEnabled()}>
          <V2CreateControl placement="desktop" />
        </Show>
        <Show when={props.persistent && v2OnboardingDevEnabled()}>
          <button
            type="button"
            class="v2-onboarding-sidebar-create"
            disabled
            aria-describedby="v2-onboarding-create-note"
          >
            <V2Icon name="plus" />
            <span>Create</span>
          </button>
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

function V2OnboardingDevButton() {
  const { setActiveThreadId } = useThreads()

  const togglePreview = (): void => {
    if (v2OnboardingDevEnabled()) {
      deactivateV2OnboardingDevMode()
      return
    }
    setActiveThreadId(null)
    requestNewChat()
    activateV2OnboardingDevMode()
  }

  return (
    <Show when={import.meta.env.DEV}>
      <button
        type="button"
        class="v2-onboarding-dev-trigger"
        classList={{ "is-active": v2OnboardingDevEnabled() }}
        aria-label={
          v2OnboardingDevEnabled()
            ? "Exit new user onboarding preview"
            : "Preview new user onboarding"
        }
        aria-pressed={v2OnboardingDevEnabled()}
        onClick={togglePreview}
      >
        <V2Icon name="sliders" />
        <span>New user</span>
      </button>
    </Show>
  )
}

function V2NewUserSidebarPreview() {
  return (
    <div class="v2-onboarding-sidebar-preview">
      <section class="v2-sidebar-workspace-card">
        <span>Life workspace</span>
        <strong>Personal</strong>
        <small>Your private workspace</small>
      </section>
      <section aria-labelledby="v2-onboarding-sidebar-chats">
        <span
          class="v2-onboarding-sidebar-kicker"
          id="v2-onboarding-sidebar-chats"
        >
          Chats
        </span>
        <div class="v2-onboarding-sidebar-main">
          <V2Glyph />
          <span>
            <strong>Main Ditto</strong>
            <small>Setup happens in this conversation</small>
          </span>
        </div>
      </section>
      <p id="v2-onboarding-create-note">
        This local preview hides existing chats, files, people, and connected
        sources without changing them.
      </p>
    </div>
  )
}

function ProfileButton(props: {
  onClick: () => void
  label: string
  expanded?: boolean
}) {
  const { user } = useAuth()
  const initials = () =>
    (v2OnboardingDevEnabled()
      ? "D"
      : user()?.displayName || user()?.email || "D"
    )
      .split(/\s+|@/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("")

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
          <span class="v2-avatar-initials">{initials() || <V2Glyph />}</span>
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
        <span class="v2-avatar-initials">{initials() || <V2Glyph />}</span>
        <span class="v2-profile-identity">
          <strong>
            {v2OnboardingDevEnabled()
              ? "New user"
              : user()?.displayName || "You"}
          </strong>
          <small>
            {v2OnboardingDevEnabled()
              ? "Local onboarding preview"
              : user()?.email || "Account and workspace"}
          </small>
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
