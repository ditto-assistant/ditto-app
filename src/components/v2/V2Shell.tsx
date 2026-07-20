import {
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  onCleanup,
  onMount,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import { Portal } from "solid-js/web"
import V2ActivityIsland from "@/components/v2/V2ActivityIsland"
import { V2Glyph, V2Icon } from "@/components/v2/V2Brand"
import V2ThreadList from "@/components/v2/V2ThreadList"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import { useAuth } from "@/hooks/useAuth"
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
  V2_PRIMARY_DESTINATIONS,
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
  const [mobileSidebarOpen, setMobileSidebarOpen] = createSignal(false)

  return (
    <div class="v2-product-shell" data-app-shell="v2">
      <a href="#main-content" class="v2-skip-link">
        Skip to main content
      </a>

      <aside class="v2-desktop-sidebar" aria-label="Ditto navigation">
        <V2Sidebar persistent onNavigate={() => undefined} />
      </aside>

      <div class="v2-shell-stage">
        <Show when={mainSurface() === "new-chat" || mainSurface() === "chat"}>
          <V2ShellHeader onOpenSidebar={() => setMobileSidebarOpen(true)} />
        </Show>
        <main id="main-content" class="v2-main-content">
          {props.chatFeed}
        </main>
        <V2MobileNavigation />
      </div>

      <Show when={mobileSidebarOpen()}>
        <V2MobileSidebar onClose={() => setMobileSidebarOpen(false)} />
      </Show>
    </div>
  )
}

function V2ShellHeader(props: { onOpenSidebar: () => void }) {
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

  const startNewChat = (): void => {
    setActiveThreadId(null)
    requestNewChat()
  }

  return (
    <header class="v2-shell-header">
      <Show
        when={isThread()}
        fallback={
          <ProfileButton onClick={props.onOpenSidebar} label="Open sidebar" />
        }
      >
        <button type="button" class="v2-header-back" onClick={backToChats}>
          <V2Icon name="back" />
          <span>Chats</span>
        </button>
      </Show>

      <Show when={!isThread()}>
        <V2ActivityIsland />
      </Show>

      <Show when={!isThread()}>
        <button
          type="button"
          class="v2-header-action"
          onClick={startNewChat}
          aria-label="New chat"
        >
          <V2Icon name="plus" />
        </button>
      </Show>

      <h1 class="v2-header-title">{threadTitle()}</h1>
    </header>
  )
}

function V2MobileNavigation() {
  return (
    <Show
      when={
        mainSurface() !== "search" &&
        mainSurface() !== "settings" &&
        mainSurface() !== "chat"
      }
    >
      <nav class="v2-tab-bar" aria-label="Primary">
        <For each={V2_PRIMARY_DESTINATIONS}>
          {(destination) => (
            <DestinationButton destination={destination.id} compact />
          )}
        </For>
      </nav>
    </Show>
  )
}

function DestinationButton(props: {
  destination: V2PrimaryDestination
  compact?: boolean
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
      classList={{ "is-selected": selected() }}
      aria-current={selected() ? "page" : undefined}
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

function V2Sidebar(props: { persistent?: boolean; onNavigate: () => void }) {
  const activeDestination = createMemo(() =>
    v2DestinationForSurface(mainSurface())
  )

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
        <Show when={!props.persistent}>
          <button
            type="button"
            class="v2-sidebar-close"
            onClick={props.onNavigate}
            aria-label="Close sidebar"
          >
            <V2Icon name="back" />
          </button>
        </Show>
      </header>

      <Suspense
        fallback={<div class="v2-workspace-skeleton" aria-hidden="true" />}
      >
        <V2WorkspaceStrip />
      </Suspense>

      <nav class="v2-sidebar-navigation" aria-label="Primary navigation">
        <For each={V2_PRIMARY_DESTINATIONS}>
          {(destination) => (
            <DestinationButton
              destination={destination.id}
              onNavigate={props.onNavigate}
            />
          )}
        </For>
      </nav>

      <div class="v2-sidebar-context">
        <Switch>
          <Match when={activeDestination() === "chats"}>
            <V2ThreadList onNavigate={props.onNavigate} />
          </Match>
          <Match when={activeDestination() === "friends"}>
            <ContextLine
              icon="people"
              title="Friends"
              body="Contacts, invitations, and public Ditto profiles."
            />
          </Match>
          <Match when={activeDestination() === "files"}>
            <ContextLine
              icon="folder"
              title="Files"
              body="Files stay scoped to the selected real workspace."
            />
          </Match>
          <Match when={activeDestination() === "search"}>
            <ContextLine
              icon="search"
              title="Search"
              body="Results respect the current workspace and permissions."
            />
          </Match>
        </Switch>
      </div>

      <button type="button" class="v2-sidebar-account" onClick={openAccount}>
        <V2Icon name="user" />
        <span>
          <strong>Account and privacy</strong>
          <small>Profile, permissions, and access</small>
        </span>
        <V2Icon name="forward" />
      </button>
    </div>
  )
}

function ContextLine(props: {
  icon: "people" | "folder" | "search"
  title: string
  body: string
}) {
  return (
    <section class="v2-context-line">
      <V2Icon name={props.icon} />
      <span>
        <strong>{props.title}</strong>
        <small>{props.body}</small>
      </span>
    </section>
  )
}

function ProfileButton(props: {
  onClick: () => void
  label: string
  expanded?: boolean
}) {
  const { user } = useAuth()
  const initials = () =>
    (user()?.displayName || user()?.email || "D")
      .split(/\s+|@/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("")

  return (
    <button
      type="button"
      class={props.expanded ? "v2-profile-expanded" : "v2-avatar-button"}
      onClick={props.onClick}
      aria-label={props.label}
    >
      <span class="v2-avatar-initials">{initials() || <V2Glyph />}</span>
      <Show when={props.expanded}>
        <span class="v2-profile-identity">
          <strong>{user()?.displayName || "You"}</strong>
          <small>{user()?.email || "Account and workspace"}</small>
        </span>
      </Show>
      <Show when={!props.expanded}>
        <V2Icon name="forward" class="v2-avatar-chevron" />
      </Show>
    </button>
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
        class="v2-sidebar-overlay"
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
