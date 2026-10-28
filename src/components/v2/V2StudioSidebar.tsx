import { FLAG_MCP_AUTO_ROUTING } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { LogOut, Moon, Sun, UserRound } from "lucide-solid"
import { useAppearance } from "@/components/appearance-provider"
import { brandPaletteFor, type Theme } from "@/lib/appearance"
import { keyboardShortcut, shortcutDisplayParts } from "@/lib/keyboardShortcuts"
import { Key } from "@solid-primitives/keyed"
import {
  type Accessor,
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  on,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import { Portal } from "solid-js/web"
import { dedupeAgents, dedupeSessions } from "@/api/chatSidebar"
import type { Session } from "@/api/sessions"
import type { V2ChatContact } from "./v2ChatContacts"
import type { ChatSection } from "@/api/chatSections"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { V2GroupMeAvatar } from "./V2GroupMeAvatar"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { V2AppMark, V2Icon } from "./V2Brand"
import V2MobileDestinationMenu from "./V2MobileDestinationMenu"
import V2AgentThreadsPanel from "./V2AgentThreadsPanel"
import V2AgentLocationDialog, {
  V2AgentSpaceContext,
} from "./V2AgentLocationDialog"
import V2ChatSectionOrganizer, {
  type ChatSectionOrganizerTarget,
} from "./V2ChatSectionOrganizer"
import { isDittoCodeSession } from "./dittoCodeFilter"
import V2AgentRowMenu from "./V2AgentRowMenu"
import V2AgentThreadCreateMenu from "./V2AgentThreadCreateMenu"
import V2ExternalSaveDestinationsDialog from "./V2ExternalSaveDestinationsDialog"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { buildV2ChatContacts } from "./v2ChatContacts"
import { V2DestinationButton } from "./V2MobileNavigation"
import { V2ThreadTitle } from "./V2ThreadTitle"
import V2ThreadRowMenu from "./V2ThreadRowMenu"
import V2TemporaryChatsSidebar from "./V2TemporaryChatsSidebar"
import { V2WhatsAppConversationAvatar } from "./V2WhatsAppConversationAvatar"
import { useV2ProfileIdentity } from "./V2ProfileMenu"
import { V2TelegramAvatar } from "./V2TelegramAvatar"
import { useV2ShellNavigation } from "./V2ShellNavigationContext"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { mainSurface, settingsSurfaceTab } from "@/hooks/useHomeScreen"
import { v2DestinationForSurface } from "@/lib/v2Shell"
import { useAppScopedThreads } from "@/hooks/useAppScopedThreads"
import { useChatAgentDirectory } from "@/hooks/useChatAgentDirectory"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useThreads } from "@/hooks/useThreads"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  loadStudioRailPrefs,
  persistStudioRailPrefs,
  type StudioRailSort,
  type StudioRailView,
} from "./v2StudioRailPrefs"
import { disambiguateConnectorTitles } from "@/lib/connectorThreadTitles"
import {
  isChatSidebarConnectorProvider,
  normalizeChatSidebarProvider,
} from "@/lib/chatSidebarProviders"
import {
  shouldShowV2ChatHistory,
  V2_MORE_DESTINATIONS,
  V2_PRIMARY_DESTINATIONS,
  type V2PrimaryDestination,
} from "@/lib/v2Shell"
import { useAuth } from "@/hooks/useAuth"
import { V2CodeSidebarPanel } from "@/components/code/V2CodeSidebarPanel"
import { useChatSections } from "@/hooks/useChatSections"
import { useChatSectionThreads } from "@/hooks/useChatSectionThreads"
import { msg, T, useT } from "@/i18n"
import { useStudioSettingsItems } from "./V2StudioSettingsLayout"
import V2StudioSettingsNav from "./V2StudioSettingsNav"
import { getSettingsTabSpace } from "@/lib/navigationSpaces"
import { V2FilesSidebarDirectory } from "./V2FilesSurface"
import "./V2StudioSidebar.css"

/** One persistent hierarchy, backed by the same paginated sessions as chat. */
export default function V2StudioSidebar(props: {
  collapsed?: boolean
  mobile?: boolean
  onToggle?: () => void
  onNavigate?: () => void
}) {
  // Desktop keeps its permanent rail. The phone drawer puts destinations in
  // a compact switcher so the conversation list gets most of the screen.
  if (!props.mobile)
    return (
      <V2StudioRailedSidebar
        collapsed={props.collapsed}
        onNavigate={props.onNavigate}
      />
    )
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const navigation = useV2ShellNavigation()
  const [chatOptionsSlot, setChatOptionsSlot] = createSignal<HTMLElement>()
  const settingsActive = () => mainSurface() === "settings"
  const desktopSettingsActive = () => settingsActive() && !props.mobile
  const desktopFilesActive = () =>
    !props.mobile && v2DestinationForSurface(mainSurface()) === "files"
  const showChatHistory = () => shouldShowV2ChatHistory(mainSurface())
  const navigate = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  return (
    <div
      class="v2-studio-sidebar"
      classList={{
        "is-collapsed": !!props.collapsed,
        "is-mobile": !!props.mobile,
        "is-settings": desktopSettingsActive(),
      }}
    >
      <header class="v2-studio-mobile-header">
        <button
          type="button"
          class="v2-studio-icon-button v2-studio-sidebar-toggle"
          aria-label={
            props.mobile
              ? t(msg("Close app menu"))
              : props.collapsed
                ? t(msg("Expand sidebar"))
                : t(msg("Collapse sidebar"))
          }
          aria-expanded={props.mobile ? undefined : !props.collapsed}
          onClick={props.onToggle}
        >
          {/* The same glyph as the header button that opened the drawer, in
              the same spot: it is one toggle, not an open and a close. */}
          <V2Icon name="sidebar" />
        </button>
        <nav
          class="v2-studio-mobile-destinations"
          aria-label={t(msg("Primary navigation"))}
        >
          <V2MobileDestinationMenu onNavigate={props.onNavigate} />
        </nav>
        <button
          type="button"
          class="v2-studio-icon-button"
          aria-label={t(msg("Search"))}
          title={t(msg("Search Ditto"))}
          onClick={navigation.openQuickSearch}
        >
          <V2Icon name="search" />
        </button>
      </header>
      <Show when={desktopSettingsActive()}>
        <button
          type="button"
          class="v2-studio-nav-search v2-studio-settings-back"
          onClick={() => navigate(surfaces.returnFromSettings)}
        >
          <V2Icon name="back" />
          <span>
            <T>Back to app</T>
          </span>
        </button>
      </Show>
      <div
        class="v2-studio-mobile-toolbar"
        hidden={desktopSettingsActive()}
        ref={(element) => setChatOptionsSlot(element)}
      >
        <button
          type="button"
          class="v2-studio-create"
          title={t(msg("New chat"))}
          onClick={() => navigate(() => surfaces.openNewChat())}
        >
          <V2Icon name="chat-plus" />
          <span>
            <T>New chat</T>
          </span>
        </button>
      </div>
      <div
        id={props.mobile ? undefined : "v2-desktop-context-pane"}
        class="v2-studio-sidebar-scroll"
        hidden={desktopSettingsActive()}
        inert={props.collapsed || desktopSettingsActive()}
        aria-hidden={
          props.collapsed || desktopSettingsActive() ? "true" : undefined
        }
      >
        <Show when={desktopFilesActive()}>
          <Suspense
            fallback={
              <p class="v2-studio-sidebar-status" role="status">
                <T>Loading folders…</T>
              </p>
            }
          >
            <V2FilesSidebarDirectory />
          </Suspense>
        </Show>
        <Show when={mainSurface() === "studio"}>
          <p class="v2-studio-sidebar-status">
            Documents created in Studio open in the Library editor.
          </p>
        </Show>
        <div hidden={!showChatHistory()}>
          <Suspense
            fallback={
              <p class="v2-studio-sidebar-status" role="status">
                <T>Loading chats…</T>
              </p>
            }
          >
            <Show
              when={mainSurface() === "temporary"}
              fallback={
                <V2StudioRecentChats
                  onNavigate={props.onNavigate}
                  optionsMount={chatOptionsSlot}
                />
              }
            >
              <button
                type="button"
                class="v2-studio-return-chats"
                onClick={() => navigate(surfaces.openChatDirectory)}
              >
                <V2Icon name="back" size={16} />
                <T>Back to chats</T>
              </button>
              <V2TemporaryChatsSidebar onNavigate={props.onNavigate} />
            </Show>
          </Suspense>
        </div>
      </div>
      <Show when={desktopSettingsActive()}>
        <V2StudioSidebarSettings
          collapsed={props.collapsed}
          onNavigate={props.onNavigate}
        />
      </Show>
      <footer class="v2-studio-sidebar-footer">
        <Suspense
          fallback={
            <div class="v2-studio-account-placeholder" aria-hidden="true" />
          }
        >
          <V2StudioAccount
            collapsed={props.collapsed}
            onNavigate={props.onNavigate}
          />
        </Suspense>
        <button
          type="button"
          class="v2-studio-icon-button v2-studio-footer-settings-icon"
          classList={{ "is-selected": settingsActive() }}
          aria-label={
            settingsActive() ? t(msg("Exit settings")) : t(msg("Settings"))
          }
          title={
            settingsActive() ? t(msg("Exit settings")) : t(msg("Settings"))
          }
          onClick={() =>
            navigate(() =>
              settingsActive()
                ? surfaces.returnFromSettings()
                : surfaces.openSettings()
            )
          }
        >
          <V2Icon name={settingsActive() ? "back" : "sliders"} />
        </button>
      </footer>
    </div>
  )
}

/**
 * Desktop sidebar: a permanent icon rail and, beside it, the panel for the
 * destination that is open. The shell's sidebar toggle (in the top bar, see
 * V2Shell) only folds the panel; the rail never moves, so neither do its
 * icons.
 */
function V2StudioRailedSidebar(props: {
  collapsed?: boolean
  onNavigate?: () => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const navigation = useV2ShellNavigation()
  const settingsActive = () => mainSurface() === "settings"
  const destination = () => v2DestinationForSurface(mainSurface())
  const customizeActive = () =>
    destination() === "ai" || destination() === "connections"
  const filesActive = () => destination() === "files"
  const studioActive = () => destination() === "studio"
  const codeActive = () => destination() === "code"
  const [chatOptionsSlot, setChatOptionsSlot] = createSignal<HTMLElement>()
  const panelTitle = () =>
    settingsActive()
      ? t(msg("Settings"))
      : customizeActive()
        ? t(msg("Customize"))
        : codeActive()
          ? t(msg("Code"))
          : filesActive()
            ? t(msg("Library"))
            : studioActive()
              ? t(msg("Studio"))
              : destination() === "friends"
                ? t(msg("Friends"))
                : t(msg("Chats"))
  const navigate = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  return (
    <div
      class="v2-studio-sidebar is-railed"
      classList={{
        "is-collapsed": !!props.collapsed,
        "is-settings": settingsActive(),
      }}
    >
      <nav class="v2-studio-rail" aria-label={t(msg("Primary navigation"))}>
        <For each={V2_PRIMARY_DESTINATIONS}>
          {(item) => (
            <V2DestinationButton
              destination={item.id}
              suppressSelection={settingsActive()}
              onNavigate={props.onNavigate}
              tooltip
            />
          )}
        </For>
        <V2StudioMoreMenu
          collapsed
          suppressSelection={settingsActive()}
          onNavigate={props.onNavigate}
        />
        <div class="v2-studio-rail-spacer" aria-hidden="true" />
        <button
          type="button"
          class="v2-studio-rail-button"
          classList={{ "is-selected": settingsActive() }}
          aria-label={
            settingsActive() ? t(msg("Exit settings")) : t(msg("Settings"))
          }
          title={
            settingsActive() ? t(msg("Exit settings")) : t(msg("Settings"))
          }
          onClick={() =>
            navigate(() =>
              settingsActive()
                ? surfaces.returnFromSettings()
                : surfaces.openSettings()
            )
          }
        >
          <V2Icon name="sliders" />
        </button>
        <Suspense
          fallback={
            <div class="v2-studio-account-placeholder" aria-hidden="true" />
          }
        >
          <V2StudioAccount collapsed onNavigate={props.onNavigate} />
        </Suspense>
      </nav>
      <section
        id="v2-desktop-context-pane"
        class="v2-studio-panel"
        aria-label={panelTitle()}
        hidden={props.collapsed}
        inert={props.collapsed}
      >
        <header class="v2-studio-panel-head">
          <h2>{panelTitle()}</h2>
          <button
            type="button"
            class="v2-studio-icon-button v2-studio-panel-search"
            aria-label={t(msg("Search"))}
            title={`${t(msg("Search Ditto"))} ${shortcutDisplayParts(keyboardShortcut("quick-search")).join("")}`}
            onClick={navigation.openQuickSearch}
          >
            <V2Icon name="search" />
          </button>
        </header>
        {/* Settings and Customize have their own panels. The chat list below
            stays mounted (hidden) while they are open, so its expanded groups
            and scroll position are still there on the way back. */}
        <Show when={settingsActive()}>
          <button
            type="button"
            class="v2-studio-nav-search v2-studio-settings-back"
            onClick={() => navigate(surfaces.returnFromSettings)}
          >
            <V2Icon name="back" />
            <span>
              <T>Back to app</T>
            </span>
          </button>
          <V2StudioSidebarSettings onNavigate={props.onNavigate} />
        </Show>
        <Show when={customizeActive()}>
          <V2StudioSidebarCustomize onNavigate={props.onNavigate} />
        </Show>
        <Show when={codeActive()}>
          <div class="v2-studio-sidebar-scroll">
            <V2CodeSidebarPanel onNavigate={props.onNavigate} hideHeading />
          </div>
        </Show>
        <Show when={studioActive()}>
          <p class="v2-studio-sidebar-status">
            Documents created here open in the Library editor.
          </p>
        </Show>
        <div
          class="v2-studio-panel-home"
          hidden={
            settingsActive() ||
            customizeActive() ||
            codeActive() ||
            studioActive()
          }
        >
          {/* Like Code's "New task": the list's organize menu sits beside
              New chat, always visible, rather than on a hover-only header. */}
          <div
            class="v2-studio-panel-toolbar"
            ref={(element) => setChatOptionsSlot(element)}
          >
            <button
              type="button"
              class="v2-studio-create"
              title={t(msg("New chat"))}
              onClick={() => navigate(() => surfaces.openNewChat())}
            >
              <V2Icon name="chat-plus" />
              <span>
                <T>New chat</T>
              </span>
              <kbd class="v2-studio-shortcut" aria-hidden="true">
                {shortcutDisplayParts(keyboardShortcut("new-chat")).join("")}
              </kbd>
            </button>
          </div>
          <div class="v2-studio-sidebar-scroll">
            <Show when={filesActive()}>
              <Suspense
                fallback={
                  <p class="v2-studio-sidebar-status" role="status">
                    <T>Loading folders…</T>
                  </p>
                }
              >
                <V2FilesSidebarDirectory />
              </Suspense>
            </Show>
            {/* Home's panel is the chat list on every surface except the
                  Library, which shows its folders instead. */}
            <div hidden={filesActive()}>
              <Suspense
                fallback={
                  <p class="v2-studio-sidebar-status" role="status">
                    <T>Loading chats…</T>
                  </p>
                }
              >
                <Show
                  when={mainSurface() === "temporary"}
                  fallback={
                    <V2StudioRecentChats
                      onNavigate={props.onNavigate}
                      optionsMount={() =>
                        filesActive() ? undefined : chatOptionsSlot()
                      }
                    />
                  }
                >
                  <button
                    type="button"
                    class="v2-studio-return-chats"
                    onClick={() => navigate(surfaces.openChatDirectory)}
                  >
                    <V2Icon name="back" size={16} />
                    <T>Back to chats</T>
                  </button>
                  <V2TemporaryChatsSidebar onNavigate={props.onNavigate} />
                </Show>
              </Suspense>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}

/** Customize's panel lists both halves (Agents & AI, Connections) as one menu. */
function V2StudioSidebarCustomize(props: { onNavigate?: () => void }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const ai = useStudioSettingsItems(() => "ai")
  const connections = useStudioSettingsItems(() => "connections")
  const items = createMemo(() => [...ai(), ...connections()])
  return (
    <V2StudioSettingsNav
      class="v2-studio-sidebar-settings-nav v2-studio-customize-nav"
      space={
        getSettingsTabSpace(settingsSurfaceTab()) === "connections"
          ? "connections"
          : "ai"
      }
      grouped
      label={t(msg("Customize sections"))}
      activeTab={settingsSurfaceTab()}
      items={items()}
      onSelect={(tab) => {
        if (getSettingsTabSpace(tab) === "connections")
          surfaces.openConnections(tab)
        else surfaces.openAI(tab)
        props.onNavigate?.()
      }}
    />
  )
}

/** Mount the Settings query projection only while its desktop navigation is used. */
function V2StudioSidebarSettings(props: {
  collapsed?: boolean
  onNavigate?: () => void
}) {
  const items = useStudioSettingsItems(() => "settings")
  const surfaces = useSurfaceCoordinator()
  return (
    <V2StudioSettingsNav
      class="v2-studio-sidebar-settings-nav"
      space="settings"
      activeTab={settingsSurfaceTab()}
      items={items()}
      collapsed={props.collapsed}
      onSelect={(tab) => {
        surfaces.openSettings(tab)
        props.onNavigate?.()
      }}
    />
  )
}

/**
 * The footer is the account, and only the account (Claude/ChatGPT pattern):
 * Settings, appearance and sign-out live in its menu instead of competing
 * with navigation for the bottom of the rail.
 */
function V2StudioAccount(props: {
  collapsed?: boolean
  onNavigate?: () => void
}) {
  const t = useT()
  const identity = useV2ProfileIdentity()
  const surfaces = useSurfaceCoordinator()
  const appearance = useAppearance()
  const { signOut } = useAuth()
  const dark = () => appearance.effectiveTheme() === "dark"
  const go = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  return (
    <DropdownMenu
      modal={false}
      placement={props.collapsed ? "right-end" : "top-start"}
      gutter={6}
    >
      <DropdownMenuTrigger
        class="v2-studio-account"
        aria-label={t(msg("Account menu for {{name}}"), {
          name: identity.name(),
        })}
        title={identity.name()}
      >
        <span class="v2-studio-avatar" aria-hidden="true">
          {identity.initials()}
        </span>
        <span class="v2-studio-account-copy">
          <strong>{identity.name()}</strong>
          <small>{identity.detail()}</small>
        </span>
        <V2Icon name="down" />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="v2-floating-menu v2-portal-scope v2-studio-account-menu">
        <div class="v2-studio-account-menu-identity">
          <strong>{identity.name()}</strong>
          <small>{identity.detail()}</small>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => go(() => surfaces.openSettings("general"))}
        >
          <UserRound size={16} aria-hidden="true" />
          <T>Account</T>
        </DropdownMenuItem>
        <DropdownMenuItem
          closeOnSelect={false}
          aria-label={dark() ? "Switch to light theme" : "Switch to dark theme"}
          onSelect={() =>
            appearance.setAppearance({
              theme:
                `${brandPaletteFor(appearance.appearance().theme)}-${dark() ? "light" : "dark"}` as Theme,
            })
          }
        >
          <Show when={dark()} fallback={<Moon size={16} aria-hidden="true" />}>
            <Sun size={16} aria-hidden="true" />
          </Show>
          <Show when={dark()} fallback={<T>Dark mode</T>}>
            <T>Light mode</T>
          </Show>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut()}>
          <LogOut size={16} aria-hidden="true" />
          <T>Log out</T>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Low-frequency destinations. Rendered as a row like the others so the nav
 * column keeps one rhythm; it lights up when one of its destinations is open.
 */
function V2StudioMoreMenu(props: {
  collapsed?: boolean
  suppressSelection?: boolean
  onNavigate?: () => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const current = () => v2DestinationForSurface(mainSurface())
  const selected = () =>
    !props.suppressSelection &&
    (V2_MORE_DESTINATIONS.includes(current() as V2PrimaryDestination) ||
      mainSurface() === "archived")
  const go = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  return (
    <DropdownMenu
      modal={false}
      placement={props.collapsed ? "right-start" : "bottom-start"}
      gutter={4}
    >
      <DropdownMenuTrigger
        class="v2-sidebar-nav-button v2-studio-more"
        classList={{ "is-selected": selected() }}
        aria-label={t(msg("More"))}
        title={props.collapsed ? t(msg("More")) : undefined}
      >
        <V2Icon name="more" class="v2-navigation-icon" aria-hidden="true" />
        <span>
          <strong>
            <T>More</T>
          </strong>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent class="v2-floating-menu v2-portal-scope v2-studio-more-menu">
        <DropdownMenuItem
          onSelect={() => go(() => surfaces.openPrimary("friends"))}
        >
          <V2Icon name="people" size={16} />
          <T>Friends</T>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => go(() => surfaces.openTemporaryChats())}
        >
          <V2Icon name="temporary-chat" size={16} />
          <T>Temporary chat</T>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => go(surfaces.openArchive)}>
          <V2Icon name="folder" size={16} />
          <T>Archive</T>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function TelegramConversationAvatar(props: {
  threadId: string | undefined
  title: string
  enabled: boolean
}) {
  return (
    <V2TelegramAvatar
      threadId={props.threadId}
      title={props.title}
      size={20}
      enabled={props.enabled}
    />
  )
}

function V2StudioRecentChats(props: {
  onNavigate?: () => void
  /** Desktop panel: render the organize menu here instead of the header. */
  optionsMount?: () => HTMLElement | undefined
}) {
  const t = useT()
  const onNavigate = props.onNavigate
  const threads = useThreads()
  const { isThreadStreaming } = useThreadStreaming()
  const surfaces = useSurfaceCoordinator()
  const initialPrefs = loadStudioRailPrefs()
  const [view, setViewSignal] = createSignal<StudioRailView>(initialPrefs.view)
  const [sort, setSortSignal] = createSignal<StudioRailSort>(initialPrefs.sort)
  const [collapsedSections, setCollapsedSections] = createSignal<
    ReadonlySet<string>
  >(new Set(initialPrefs.collapsedSections))
  const persistPrefs = () => {
    const current = view()
    persistStudioRailPrefs({
      view: current,
      sort: sort(),
      collapsedSections: [...collapsedSections()],
    })
  }
  const setView = (next: StudioRailView) => {
    setViewSignal(next)
    persistPrefs()
  }
  const setSort = (next: StudioRailSort) => {
    setSortSignal(next)
    persistPrefs()
  }
  const chatSections = useChatSections()
  const [finderOpen, setFinderOpen] = createSignal(false)
  const [destinationsOpen, setDestinationsOpen] = createSignal(false)
  const openConnectionSetup = () => {
    if (!destinationsOpen() || deferSurfaceLeave(openConnectionSetup)) return
    setDestinationsOpen(false)
    surfaces.openSettings("mcp")
    props.onNavigate?.()
  }
  const [organizer, setOrganizer] =
    createSignal<ChatSectionOrganizerTarget | null>(null)
  const [sectionLimits, setSectionLimits] = createSignal<
    Record<string, number>
  >({})
  let organizerTrigger: HTMLElement | undefined
  const openOrganizer = (target: ChatSectionOrganizerTarget) => {
    organizerTrigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : undefined
    setOrganizer(target)
  }
  const closeOrganizer = () => {
    setOrganizer(null)
    requestAnimationFrame(() => {
      if (!overview?.isConnected) return
      const fallback = overview.hidden
        ? overview.parentElement?.querySelector<HTMLButtonElement>(
            ".v2-agent-threads-back"
          )
        : overview.querySelector<HTMLButtonElement>(
            ".v2-studio-chat-views button"
          )
      const target =
        organizerTrigger?.isConnected &&
        organizerTrigger.getClientRects().length
          ? organizerTrigger
          : fallback
      target?.focus({ preventScroll: true })
    })
  }
  const [renamingSection, setRenamingSection] = createSignal<string | null>(
    null
  )
  const inCustomSection = (session: Session) =>
    !!chatSections.sectionOf(session.id)
  const newSection = async () => {
    const created = await chatSections.create(t(msg("New section")))
    if (!created) return
    setCollapsedSections((current) => {
      const next = new Set(current)
      next.delete(`custom:${created.id}`)
      return next
    })
    setRenamingSection(created.id)
  }
  const toggleSection = (id: string) => {
    setCollapsedSections((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    persistPrefs()
  }
  const activityAt = (session: Session) =>
    Date.parse(session.lastActivityAt || session.updatedAt) || 0
  // "Priority" floats unread conversations above read ones; both modes then
  // fall back to message activity, never to a shell refresh timestamp.
  const sortRows = (sessions: readonly Session[]): Session[] =>
    [...sessions].sort(
      (left, right) =>
        (sort() === "priority"
          ? Number(threads.isThreadUnread(right)) -
            Number(threads.isThreadUnread(left))
          : 0) ||
        activityAt(right) - activityAt(left) ||
        left.id.localeCompare(right.id)
    )
  const [expandedApps, setExpandedApps] = createSignal<ReadonlySet<string>>(
    new Set()
  )
  const [expandedAgents, setExpandedAgents] = createSignal<ReadonlySet<string>>(
    new Set(["ditto:main"])
  )
  const mcpBrandingEnabled = useFeature(FLAG_MCP_AUTO_ROUTING)
  const kgID = useActiveGraphKgID()
  // All agents are peers. Discovery keeps its account and Space isolation.
  const directory = useChatAgentDirectory(
    () => view() === "apps",
    () => ""
  )
  const agents = createMemo(() =>
    dedupeAgents([...directory.agents(), ...(threads.sidebarAgents?.() ?? [])])
  )
  const pendingThread = () =>
    mainSurface() === "new-chat" ? pendingAgentThread() : null
  const rows = createMemo(() =>
    threads
      .sessions()
      .filter(
        (session) =>
          session.status !== "archived" &&
          session.status !== "deleted" &&
          !isDittoCodeSession(session)
      )
  )
  const pinned = createMemo(() =>
    rows().filter((session) => session.pinned && !inCustomSection(session))
  )
  const filed = useChatSectionThreads(
    () =>
      chatSections
        .sections()
        .filter((section) => !collapsedSections().has(`custom:${section.id}`))
        .flatMap((section) =>
          section.threadIds.slice(0, sectionLimits()[section.id] ?? 20)
        ),
    rows,
    (sessions) =>
      batch(() =>
        sessions.forEach((session) => threads.registerThreadMetadata(session))
      )
  )
  const contactsForDitto = (sessions: readonly Session[]) =>
    buildV2ChatContacts(
      sessions,
      [],
      undefined,
      agents(),
      kgID(),
      mcpBrandingEnabled()
    ).filter((contact) => contact.kind === "ditto" || contact.kind === "agent")
  const [detailContactId, setDetailContactId] = createSignal<string | null>(
    null
  )
  let overview: HTMLDivElement | undefined
  let savedScrollTop = 0
  let detailTrigger: HTMLButtonElement | undefined
  const showAgentThreads = (
    contact: V2ChatContact,
    trigger: HTMLButtonElement
  ) => {
    const scroller = overview?.closest<HTMLElement>(".v2-studio-sidebar-scroll")
    savedScrollTop = scroller?.scrollTop ?? 0
    detailTrigger = trigger
    setDetailContactId(contact.id)
    requestAnimationFrame(() =>
      scroller?.scrollTo({ top: 0, behavior: "instant" })
    )
  }
  const closeAgentThreads = () => {
    setDetailContactId(null)
    requestAnimationFrame(() => {
      overview
        ?.closest<HTMLElement>(".v2-studio-sidebar-scroll")
        ?.scrollTo({ top: savedScrollTop, behavior: "instant" })
      detailTrigger?.focus({ preventScroll: true })
    })
  }
  createEffect(
    on(
      kgID,
      () => {
        setDetailContactId(null)
        setOrganizer(null)
        setSectionLimits({})
      },
      { defer: true }
    )
  )
  const newAgentThread = (contact: V2ChatContact) => {
    surfaces.openNewChat({
      agentId: contact.agentId ?? "main",
      agentName: contact.name,
    })
    props.onNavigate?.()
  }
  // One list means ONE list: Ditto chats and connected conversations share a
  // single order, the way Codex and Claude present Recents.
  const recent = createMemo(() =>
    sortRows(
      rows().filter((session) => !session.pinned && !inCustomSection(session))
    )
  )
  const appGroups = createMemo(() => {
    const groups = new Map<
      string,
      {
        id: string
        label: string
        provider?: string
        rows: Session[]
        total: number
      }
    >()
    for (const session of rows().filter(
      (row) => !row.pinned && !inCustomSection(row)
    )) {
      const provider = normalizeChatSidebarProvider(session.metadata?.provider)
      const id = provider || "ditto"
      const group = groups.get(id) ?? {
        id,
        label: provider ? appLabel(provider) : "Ditto",
        provider: provider || undefined,
        rows: [],
        total: 0,
      }
      group.rows.push(session)
      group.total = group.rows.length
      groups.set(id, group)
    }
    // The recent lane stops at one page, while provider totals cover the whole
    // selected Space. Keep an app visible even when none of its conversations
    // have reached the client yet and no connection row is available.
    const providerCounts =
      typeof threads.sidebarCounts === "function"
        ? (threads.sidebarCounts()?.providers ?? [])
        : []
    for (const count of providerCounts) {
      const provider = normalizeChatSidebarProvider(count.provider)
      const id = provider === "ditto" ? "ditto" : provider
      if (
        count.total <= 0 ||
        (id !== "ditto" && !isChatSidebarConnectorProvider(provider))
      )
        continue
      const group = groups.get(id) ?? {
        id,
        label: id === "ditto" ? "Ditto" : appLabel(provider),
        provider: id === "ditto" ? undefined : provider,
        rows: [],
        total: 0,
      }
      group.total = Math.max(group.total, count.total)
      groups.set(id, group)
    }
    return [...groups.values()]
      .filter((group) => group.id !== "ditto")
      .sort((left, right) => left.label.localeCompare(right.label))
  })
  const contactForApp = (
    group: ReturnType<typeof appGroups>[number]
  ): V2ChatContact => ({
    id: `app:${group.id}`,
    kind: "app",
    name: group.label,
    provider: group.provider,
    subtitle: "",
    status: "active",
    updatedAt: "",
    threadCount: group.total,
    conversations: group.rows.map((session) => ({
      id: session.id,
      title: session.title || t(msg("Untitled chat")),
      status: session.status,
      updatedAt: session.lastActivityAt || session.updatedAt,
      session,
    })),
  })
  const detailContact = createMemo(() => {
    const id = detailContactId()
    if (!id) return undefined
    const app = appGroups().find((group) => `app:${group.id}` === id)
    return app
      ? contactForApp(app)
      : contactsForDitto(rows()).find((contact) => contact.id === id)
  })
  const connectorLabels = createMemo(() =>
    disambiguateConnectorTitles(
      rows().filter((session) => session.type === "external")
    )
  )
  const title = (session: Session) =>
    connectorLabels().get(session.id) ||
    session.title?.trim() ||
    "Untitled chat"
  const open = (session: Session) => {
    threads.registerThreadMetadata(session)
    surfaces.openThread(session.id)
    props.onNavigate?.()
  }
  const toggleAppGroup = (id: string) => {
    setExpandedApps((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const toggleAgent = (id: string) => {
    setExpandedAgents((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  /**
   * The rail's organize menu. It belongs to the chats SECTION, not to
   * whichever group happens to render first, so it never jumps between the
   * Pinned header and an app row as chats are pinned and unpinned.
   */
  const ChatOptions = () => {
    const [open, setOpen] = createSignal(false)
    return (
      <DropdownMenu
        modal={false}
        placement="bottom-end"
        open={open()}
        onOpenChange={setOpen}
      >
        <DropdownMenuTrigger
          class="v2-studio-icon-button v2-studio-section-action"
          aria-label="Chat navigation options"
          title={t(msg("Organize chats"))}
        >
          <V2Icon name="more" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          class="v2-floating-menu v2-portal-scope v2-studio-organize-menu"
          onCloseAutoFocus={(event: Event) => {
            // "New section" hands focus to the inline name field instead.
            if (renamingSection()) event.preventDefault()
          }}
        >
          <DropdownMenuSub>
            <DropdownMenuSubTrigger class="v2-composer-context-menu-item">
              <span>
                <T>Organize sidebar</T>
              </span>
              <span class="v2-composer-menu-value">
                {view() === "recent"
                  ? t(msg("Recent chats"))
                  : t(msg("Organized"))}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent class="v2-floating-menu v2-portal-scope">
              <DropdownMenuRadioGroup
                value={view()}
                onChange={(value) => setView(value as StudioRailView)}
              >
                <DropdownMenuRadioItem value="apps" closeOnSelect>
                  <T>Organized</T>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="recent" closeOnSelect>
                  <T>Recent chats</T>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger class="v2-composer-context-menu-item">
              <span>
                <T>Sort chats by</T>
              </span>
              <span class="v2-composer-menu-value">
                {sort() === "priority"
                  ? t(msg("Unread first"))
                  : t(msg("Last updated"))}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent class="v2-floating-menu v2-portal-scope">
              <DropdownMenuRadioGroup
                value={sort()}
                onChange={(value) => setSort(value as StudioRailSort)}
              >
                <DropdownMenuRadioItem value="updated" closeOnSelect>
                  <T>Last updated</T>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="priority" closeOnSelect>
                  <T>Unread first</T>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <Show when={chatSections.available()}>
            <DropdownMenuItem onSelect={() => void newSection()}>
              <V2Icon name="plus" size={16} />
              <T>New section</T>
            </DropdownMenuItem>
          </Show>
          <DropdownMenuItem onSelect={() => setDestinationsOpen(true)}>
            <V2Icon name="link" size={16} />
            <T>Save destinations…</T>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  /**
   * A Codex-style section: a quiet label that folds its body, with actions
   * that fade in on hover. The actions keep their width while hidden so
   * revealing them never shifts the label.
   */
  const Section = (section: {
    id: string
    label: string
    /** Renders the head as a rail row (icon, label, chevron at the right
     * edge) matching the app groups below it, instead of a quiet heading. */
    icon?: JSX.Element
    actions?: JSX.Element
    children: JSX.Element
    renaming?: boolean
    onRename?: (name: string | null) => void
  }) => {
    const collapsed = () => collapsedSections().has(section.id)
    const bodyId = `v2-studio-section-${section.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`
    return (
      <section
        class="v2-studio-section"
        aria-label={section.label}
        data-section-id={section.id}
      >
        <Show
          when={section.icon}
          fallback={
            <div class="v2-studio-section-head">
              <Show
                when={section.renaming}
                fallback={
                  <button
                    type="button"
                    class="v2-studio-section-toggle"
                    aria-label={`${collapsed() ? "Expand" : "Collapse"} ${section.label}`}
                    aria-expanded={!collapsed()}
                    aria-controls={bodyId}
                    onClick={() => toggleSection(section.id)}
                  >
                    <span>{section.label}</span>
                    <V2Icon name="down" size={12} />
                  </button>
                }
              >
                <SectionNameInput
                  value={section.label}
                  onDone={(name) => section.onRename?.(name)}
                />
              </Show>
              <Show when={section.actions}>
                <span class="v2-studio-section-actions">{section.actions}</span>
              </Show>
            </div>
          }
        >
          <div class="v2-studio-group-label">
            <button
              type="button"
              class="v2-studio-group-name v2-studio-app-group-toggle"
              aria-label={`${collapsed() ? "Expand" : "Collapse"} ${section.label}`}
              aria-expanded={!collapsed()}
              aria-controls={bodyId}
              onClick={() => toggleSection(section.id)}
            >
              {section.icon}
              <span class="v2-studio-group-title">{section.label}</span>
              <V2Icon name="down" size={14} />
            </button>
          </div>
        </Show>
        <div id={bodyId} class="v2-studio-section-body" hidden={collapsed()}>
          {section.children}
        </div>
      </section>
    )
  }
  /** Inline rename, committed on Enter or blur and abandoned on Escape. */
  const SectionNameInput = (input: {
    value: string
    onDone: (name: string | null) => void
  }) => {
    let done = false
    const finish = (name: string | null) => {
      if (done) return
      done = true
      input.onDone(name)
    }
    return (
      <input
        class="v2-studio-section-rename"
        value={input.value}
        maxLength={60}
        aria-label={t(msg("Section name"))}
        ref={(element) =>
          // After the menu that asked for the rename has closed and handed
          // focus back, not before.
          requestAnimationFrame(() => {
            element.focus()
            element.select()
          })
        }
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            finish(event.currentTarget.value)
          } else if (event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            finish(null)
          }
        }}
        onBlur={(event) => {
          // The menu that asked for the rename is still animating out under
          // the pointer, and hovering one of its items steals focus. That is
          // not the user leaving the field: take focus back.
          const next = event.relatedTarget as HTMLElement | null
          if (next?.closest('[role="menu"]')) {
            const field = event.currentTarget
            requestAnimationFrame(() => field.isConnected && field.focus())
            return
          }
          finish(event.currentTarget.value)
        }}
      />
    )
  }
  const SectionOptions = (options: { section: ChatSection }) => (
    <DropdownMenu modal={false} placement="bottom-end">
      <DropdownMenuTrigger
        class="v2-studio-icon-button v2-studio-section-action"
        aria-label={t(msg("Section options for {{name}}"), {
          name: options.section.name,
        })}
      >
        <V2Icon name="more" />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="v2-floating-menu v2-portal-scope">
        <DropdownMenuItem
          onSelect={() =>
            openOrganizer({ kind: "add", sectionId: options.section.id })
          }
        >
          <T>Add chats</T>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => setRenamingSection(options.section.id)}
        >
          <T>Rename section</T>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => void chatSections.remove(options.section.id)}
        >
          <T>Delete section</T>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  /** The same filing picker is available from every chat row. */
  const MoveToSection = (move: { session: Session }) => {
    return (
      <Show when={chatSections.available()}>
        <DropdownMenuItem
          onSelect={() =>
            openOrganizer({ kind: "move", session: move.session })
          }
        >
          <V2Icon name="folder" size={16} />
          <T>Move to section…</T>
        </DropdownMenuItem>
      </Show>
    )
  }
  const ThreadRow = (row: {
    session: Accessor<Session>
    displayTitle?: string
    nested?: boolean
    avatarEnabled?: boolean
  }) => {
    const displayTitle = () => row.displayTitle || title(row.session())
    return (
      <div
        class="v2-studio-recent-row"
        classList={{
          "is-selected":
            mainSurface() === "chat" &&
            (threads.activeThreadId() ?? "main") === row.session().id,
          "is-agent-thread": !!row.nested,
        }}
      >
        <button
          type="button"
          class="v2-studio-recent"
          data-chat-thread-id={row.session().id}
          title={displayTitle()}
          aria-label={`${displayTitle()}${row.session().metadata?.provider ? ` on ${row.session().metadata?.provider}` : ""}${threads.isThreadUnread(row.session()) ? ", unread" : ""}`}
          aria-current={
            mainSurface() === "chat" &&
            (threads.activeThreadId() ?? "main") === row.session().id
              ? "page"
              : undefined
          }
          onClick={() => open(row.session())}
        >
          <Show
            when={row.session().metadata?.provider}
            fallback={<V2Icon name="chat" size={15} />}
          >
            <Show
              when={
                normalizeChatSidebarProvider(
                  row.session().metadata?.provider
                ) === "telegram"
              }
              fallback={
                <Show
                  when={
                    normalizeChatSidebarProvider(
                      row.session().metadata?.provider
                    ) === "whatsapp"
                  }
                  fallback={
                    <Show
                      when={
                        row.session().metadata?.provider?.toLowerCase() ===
                        "groupme"
                      }
                      fallback={
                        <ConnectorLogo
                          provider={row.session().metadata?.provider}
                          logoKey={row.session().metadata?.logoKey}
                          size={17}
                        />
                      }
                    >
                      <V2GroupMeAvatar
                        source={row.session().metadata?.avatarUrl}
                        title={displayTitle()}
                        enabled={!!row.avatarEnabled}
                      />
                    </Show>
                  }
                >
                  <V2WhatsAppConversationAvatar
                    threadId={row.session().metadata?.threadId}
                    threadKind={row.session().metadata?.threadKind}
                    enabled={!!row.avatarEnabled}
                  />
                </Show>
              }
            >
              <TelegramConversationAvatar
                threadId={row.session().metadata?.threadId}
                title={displayTitle()}
                enabled={!!row.avatarEnabled}
              />
            </Show>
          </Show>
          <span>
            <V2ThreadTitle
              threadId={row.session().id}
              title={displayTitle()}
              streaming={isThreadStreaming(row.session().id)}
            />
          </span>
          <Show when={threads.isThreadUnread(row.session())}>
            <i class="v2-studio-unread">
              <span class="sr-only">Unread</span>
            </i>
          </Show>
        </button>
        <Show when={chatSections.available()}>
          <button
            type="button"
            class="v2-chat-section-move"
            title={t(msg("Move to section"))}
            aria-label={t(msg("Move {{title}} to section"), {
              title: displayTitle(),
            })}
            onClick={() =>
              openOrganizer({ kind: "move", session: row.session() })
            }
          >
            <V2Icon name="folder" size={16} />
          </button>
        </Show>
        <V2ThreadRowMenu
          session={row.session()}
          onNavigate={props.onNavigate}
          extraItems={<MoveToSection session={row.session()} />}
          keepFocusOnClose={() => renamingSection() !== null}
        />
      </div>
    )
  }
  const DittoAgent = (agentProps: { contact: Accessor<V2ChatContact> }) => {
    const contact = agentProps.contact
    const expanded = () => expandedAgents().has(contact().id)
    const ownsPendingThread = () =>
      !!pendingThread() && pendingThread()?.agentId === contact().agentId
    const draftIsMain = () =>
      ownsPendingThread() && surfaces.mainDraftWritesMain()
    const mainThreadId = () =>
      contact().mainThreadId ?? contact().agentId ?? "main"
    const isMainSelected = () =>
      draftIsMain() ||
      (mainSurface() === "chat" &&
        ((threads.activeThreadId() ?? "main") === mainThreadId() ||
          (contact().kind === "ditto" && !threads.activeThreadId())))
    const lane = useAppScopedThreads({
      provider: () => "",
      agentId: () => contact().agentId ?? "",
      search: () => "",
      enabled: () => view() === "apps" && expanded(),
    })
    const subthreads = createMemo(() =>
      sortRows(
        dedupeSessions([
          ...contact()
            .conversations.map((conversation) => conversation.session)
            .filter((session): session is Session => !!session),
          ...lane.sessions(),
        ]).filter(
          (session) =>
            session.id !== mainThreadId() &&
            session.status !== "archived" &&
            session.status !== "deleted" &&
            !session.pinned &&
            !inCustomSection(session) &&
            !isDittoCodeSession(session)
        )
      )
    )
    const pendingChild = () => ownsPendingThread() && !draftIsMain()
    const visibleThreads = () => subthreads().slice(0, pendingChild() ? 4 : 5)
    const totalThreads = () =>
      Math.max(contact().threadCount ?? 0, subthreads().length + 1)
    const hasChildren = () =>
      pendingChild() || subthreads().length > 0 || totalThreads() > 1
    const hasMore = () =>
      totalThreads() > 6 ||
      subthreads().length > visibleThreads().length ||
      lane.hasNextPage()
    const listId = () =>
      `v2-studio-agent-${contact().id.replace(/[^a-zA-Z0-9_-]/g, "-")}`
    // Track the active identity and its directory arrival, but not expansion:
    // a manual collapse must remain respected until navigation changes.
    const activeChild = createMemo(() => {
      const activeId = threads.activeThreadId()
      return activeId &&
        activeId !== mainThreadId() &&
        subthreads().some((thread) => thread.id === activeId)
        ? activeId
        : null
    })
    createEffect(
      on([pendingThread, activeChild], () => {
        if (pendingChild() || activeChild())
          setExpandedAgents((current) =>
            current.has(contact().id)
              ? current
              : new Set([...current, contact().id])
          )
      })
    )
    const openMain = () => {
      if (contact().kind === "ditto") surfaces.openMainAgent()
      else surfaces.openThread(mainThreadId())
      onNavigate?.()
    }
    return (
      <section
        class="v2-studio-agent-group"
        aria-label={`${contact().name} threads`}
        data-chat-agent-id={contact().agentId}
      >
        <div
          class="v2-studio-agent-head v2-studio-agent-row"
          classList={{ "is-selected": isMainSelected() }}
        >
          <button
            type="button"
            class="v2-studio-agent-open"
            title={contact().name}
            aria-label={contact().name}
            aria-current={isMainSelected() ? "page" : undefined}
            onClick={openMain}
          >
            <Show when={contact().logoKey} fallback={<V2AppMark size={18} />}>
              {(logoKey) => (
                <ConnectorLogo
                  logoKey={logoKey()}
                  size={18}
                  decorative
                  mcpClient
                />
              )}
            </Show>
            <span class="v2-studio-agent-name">{contact().name}</span>
          </button>
          <Show when={contact().agentId}>
            {(agentId) => (
              <V2AgentRowMenu
                agentId={agentId()}
                agentName={contact().name}
                mainThreadId={contact().mainThreadId}
                showNewAgent={contact().kind === "ditto"}
                onNavigate={onNavigate}
              />
            )}
          </Show>
          <Show when={hasChildren()}>
            <button
              type="button"
              class="v2-studio-agent-expand"
              aria-label={`${expanded() ? "Collapse" : "Expand"} ${contact().name} threads`}
              aria-expanded={expanded()}
              aria-controls={listId()}
              onClick={() => toggleAgent(contact().id)}
            >
              <V2Icon
                name="down"
                size={14}
                class={expanded() ? "" : "is-collapsed"}
              />
            </button>
          </Show>
        </div>
        <div id={listId()} hidden={!expanded()} class="v2-studio-agent-threads">
          <Show when={pendingChild()}>
            <PendingThreadRow />
          </Show>
          <Key each={visibleThreads()} by="id">
            {(session) => <ThreadRow session={session} nested />}
          </Key>
          <Show when={lane.isPending() && !subthreads().length}>
            <p class="v2-studio-sidebar-status" role="status">
              <T>Loading threads…</T>
            </p>
          </Show>
          <Show when={lane.isError() && !subthreads().length}>
            <button
              type="button"
              class="v2-studio-sidebar-retry"
              onClick={() => void lane.refetch()}
            >
              <T>Retry loading threads</T>
            </button>
          </Show>
          <Show when={hasMore()}>
            <button
              type="button"
              class="v2-studio-agent-show-all"
              onClick={(event) =>
                showAgentThreads(contact(), event.currentTarget)
              }
            >
              <span>
                <T>Show all</T> · {totalThreads()}
              </span>
              <V2Icon name="forward" size={14} />
            </button>
          </Show>
        </div>
      </section>
    )
  }
  const DittoAgents = (props: { sessions: Accessor<Session[]> }) => {
    const contacts = createMemo(() => contactsForDitto(props.sessions()))
    return (
      <div class="v2-studio-agents" aria-label="Ditto agents and threads">
        <Show when={directory.isPending() && !directory.agents().length}>
          <p class="v2-studio-sidebar-status" role="status">
            Loading Ditto agents…
          </p>
        </Show>
        <Show when={!directory.isPending() || directory.agents().length}>
          <Key each={contacts()} by="id">
            {(contact) => <DittoAgent contact={contact} />}
          </Key>
        </Show>
        <Show when={directory.isError()}>
          <p class="v2-studio-sidebar-status" role="status">
            Couldn’t load all agents.
          </p>
          <button
            type="button"
            class="v2-studio-sidebar-retry"
            onClick={() => void directory.refetch()}
          >
            Try again
          </button>
        </Show>
        <InfiniteListSentinel
          hasMore={directory.hasNextPage}
          isFetching={directory.isFetching}
          isError={directory.isError}
          fetchNext={() => void directory.fetchNextPage()}
          label="Ditto agents"
          quiet
        />
      </div>
    )
  }
  const PendingThreadRow = (rowProps: { title?: string }) => (
    <div
      class="v2-studio-recent-row is-selected is-agent-thread"
      data-pending-agent-thread={pendingThread()?.agentId}
    >
      <button
        type="button"
        class="v2-studio-recent"
        aria-current="page"
        onClick={() => onNavigate?.()}
      >
        <V2Icon name="chat" size={15} />
        <Show
          when={rowProps.title}
          fallback={
            <em class="v2-studio-pending-thread-title">
              <T>New thread</T>
            </em>
          }
        >
          {(title) => <span>{title()}</span>}
        </Show>
      </button>
    </div>
  )
  const Group = (group: {
    label: string
    rows: Session[]
    provider?: string
    id?: string
    collapsible?: boolean
    total?: number
    scoped?: boolean
  }) => {
    const isCollapsed = () =>
      !!group.collapsible && !!group.id && !expandedApps().has(group.id)
    const lane = useAppScopedThreads({
      provider: () =>
        group.scoped
          ? (group.provider ?? (group.id === "ditto" ? "ditto" : ""))
          : "",
      search: () => "",
      enabled: () => !!group.scoped && !isCollapsed(),
    })
    const visibleRows = createMemo(() => {
      if (!group.scoped) return group.rows
      const rows = dedupeSessions([...group.rows, ...lane.sessions()]).filter(
        (session) =>
          !session.pinned &&
          !inCustomSection(session) &&
          !isDittoCodeSession(session)
      )
      if (!group.provider) return rows
      // Connector thread shells can refresh independently of messages. Keep
      // the expanded app list in message-activity order when a selected row
      // re-enters the recent lane with a newer shell timestamp.
      return sortRows(rows)
    })
    // A connector's full history lives in its own searchable list. Preserve
    // the selected conversation in this small preview even when it is older.
    const previewRows = createMemo(() => {
      const all = visibleRows()
      if (!group.provider || all.length <= 5) return all
      const first = all.slice(0, 5)
      const selected = all.find((row) => row.id === threads.activeThreadId())
      return selected && !first.some((row) => row.id === selected.id)
        ? sortRows([...first.slice(0, 4), selected])
        : first
    })
    const hasMore = () =>
      visibleRows().length > previewRows().length ||
      lane.hasNextPage() ||
      (group.total ?? 0) > previewRows().length
    const contentId = () =>
      group.id ? `v2-studio-app-group-${group.id}` : undefined
    const GroupName = () => (
      <>
        <Show
          when={group.provider}
          fallback={
            <Show when={group.id === "ditto"}>
              <V2AppMark size={18} />
            </Show>
          }
        >
          {(provider) => <ConnectorLogo provider={provider()} size={18} />}
        </Show>
        <span class="v2-studio-group-title">{group.label}</span>
        <Show when={group.collapsible}>
          <V2Icon name="down" size={14} />
        </Show>
      </>
    )
    return (
      <Show when={group.rows.length > 0 || (group.total ?? 0) > 0}>
        <section class="v2-studio-chat-group" aria-label={group.label}>
          <div class="v2-studio-group-label">
            <Show
              when={group.collapsible && group.id}
              fallback={
                <span class="v2-studio-group-name">
                  <GroupName />
                </span>
              }
            >
              <button
                type="button"
                class="v2-studio-group-name v2-studio-app-group-toggle"
                aria-label={`${isCollapsed() ? "Expand" : "Collapse"} ${group.label} chats`}
                aria-expanded={!isCollapsed()}
                aria-controls={contentId()}
                onClick={() => toggleAppGroup(group.id!)}
              >
                <GroupName />
              </button>
            </Show>
          </div>
          <div id={contentId()} hidden={isCollapsed()}>
            <Show
              when={group.scoped && lane.isPending() && !visibleRows().length}
            >
              <p class="v2-studio-sidebar-status" role="status">
                Loading {group.label} chats…
              </p>
            </Show>
            <Show
              when={group.scoped && lane.isError() && !visibleRows().length}
            >
              <p class="v2-studio-sidebar-status" role="status">
                Couldn’t load {group.label} chats.
              </p>
              <button
                type="button"
                class="v2-studio-sidebar-retry"
                onClick={() => void lane.refetch()}
              >
                Try again
              </button>
            </Show>
            <Show
              when={group.id === "ditto" && group.scoped}
              fallback={
                <Key each={previewRows()} by="id">
                  {(session) => (
                    <ThreadRow
                      session={session}
                      avatarEnabled={!isCollapsed()}
                    />
                  )}
                </Key>
              }
            >
              <DittoAgents sessions={visibleRows} />
            </Show>
            <Show when={group.scoped && group.provider && hasMore()}>
              <button
                type="button"
                class="v2-studio-agent-show-all"
                aria-label={t(msg("Show all {{name}} chats"), {
                  name: group.label,
                })}
                onClick={(event) =>
                  showAgentThreads(
                    contactForApp({
                      id: group.id!,
                      label: group.label,
                      provider: group.provider,
                      rows: visibleRows(),
                      total: group.total ?? visibleRows().length,
                    }),
                    event.currentTarget
                  )
                }
              >
                <T>Show all</T>
                <V2Icon name="forward" size={14} />
              </button>
            </Show>
          </div>
        </section>
      </Show>
    )
  }
  const chatsLabel = () => (view() === "recent" ? "Recent chats" : "Agents")
  return (
    <>
      <div
        class="v2-studio-chat-overview"
        ref={(element) => {
          overview = element
        }}
        hidden={!!detailContact()}
      >
        <div
          class="v2-studio-chat-views"
          role="group"
          aria-label={t(msg("Chat view"))}
        >
          <button
            type="button"
            aria-pressed={view() === "apps"}
            onClick={() => setView("apps")}
          >
            <T>Organized</T>
          </button>
          <button
            type="button"
            aria-label={t(msg("Recent chats"))}
            aria-pressed={view() === "recent"}
            onClick={() => setView("recent")}
          >
            <T>Recent</T>
          </button>
        </div>

        <Show when={pinned().length > 0}>
          <Section
            id="pinned"
            label="Pinned"
            icon={<V2Icon name="pin" size={16} />}
          >
            <Key each={sortRows(pinned())} by="id">
              {(session) => <ThreadRow session={session} />}
            </Key>
            <Show when={threads.hasPinnedNextPage()}>
              <InfiniteListSentinel
                hasMore={threads.hasPinnedNextPage}
                isFetching={threads.isFetchingPinnedNextPage}
                fetchNext={() => void threads.fetchNextPinnedPage()}
                label="pinned chats"
                quiet
              />
            </Show>
          </Section>
        </Show>
        <Key each={chatSections.sections()} by="id">
          {(readSection) => {
            const sectionRows = createMemo(() => {
              const loaded = new Map(rows().map((row) => [row.id, row]))
              return readSection()
                .threadIds.slice(0, sectionLimits()[readSection().id] ?? 20)
                .map((id) => loaded.get(id) ?? filed.records()[id])
                .filter(
                  (row): row is Session =>
                    !!row && row.status === "active" && !isDittoCodeSession(row)
                )
            })
            return (
              <Section
                id={`custom:${readSection().id}`}
                label={readSection().name}
                actions={
                  <>
                    <button
                      type="button"
                      class="v2-section-add-chats"
                      aria-label={t(msg("Add chats to {{name}}"), {
                        name: readSection().name,
                      })}
                      onClick={() =>
                        openOrganizer({
                          kind: "add",
                          sectionId: readSection().id,
                        })
                      }
                    >
                      <T>Add chats</T>
                    </button>
                    <SectionOptions section={readSection()} />
                  </>
                }
                renaming={renamingSection() === readSection().id}
                onRename={(name) => {
                  setRenamingSection(null)
                  if (
                    name !== null &&
                    name.trim() &&
                    name.trim() !== readSection().name
                  )
                    void chatSections.rename(readSection().id, name)
                }}
              >
                <Key each={sectionRows()} by="id">
                  {(session) => <ThreadRow session={session} avatarEnabled />}
                </Key>
                <Show when={!readSection().threadIds.length}>
                  <button
                    type="button"
                    class="v2-section-empty-action"
                    onClick={() =>
                      openOrganizer({
                        kind: "add",
                        sectionId: readSection().id,
                      })
                    }
                  >
                    <V2Icon name="plus" size={16} />
                    <T>Add chats to this section</T>
                  </button>
                </Show>
                <Show
                  when={
                    filed.loading() &&
                    readSection().threadIds.some(
                      (id) =>
                        !rows().some((row) => row.id === id) &&
                        !filed.records()[id]
                    )
                  }
                >
                  <p class="v2-studio-sidebar-status" role="status">
                    <T>Loading saved chats…</T>
                  </p>
                </Show>
                <Show
                  when={readSection().threadIds.some((id) =>
                    filed.failed().has(id)
                  )}
                >
                  <p class="v2-studio-sidebar-status">
                    <T>
                      Some chats are unavailable. Your section still keeps their
                      place.
                    </T>
                  </p>
                  <button
                    type="button"
                    class="v2-studio-sidebar-retry"
                    onClick={filed.retry}
                  >
                    <T>Try loading again</T>
                  </button>
                </Show>
                <Show
                  when={
                    readSection().threadIds.length > 0 &&
                    !sectionRows().length &&
                    !filed.loading() &&
                    !readSection().threadIds.some((id) =>
                      filed.failed().has(id)
                    )
                  }
                >
                  <p class="v2-studio-sidebar-status">
                    <T>Saved chats are archived or unavailable.</T>
                  </p>
                </Show>
                <Show
                  when={
                    readSection().threadIds.length >
                    (sectionLimits()[readSection().id] ?? 20)
                  }
                >
                  <button
                    type="button"
                    class="v2-studio-agent-show-all"
                    onClick={() =>
                      setSectionLimits((limits) => ({
                        ...limits,
                        [readSection().id]:
                          (limits[readSection().id] ?? 20) + 20,
                      }))
                    }
                  >
                    <T>Load more saved chats</T>
                  </button>
                </Show>
              </Section>
            )
          }}
        </Key>
        <Show when={props.optionsMount?.()}>
          {(mount) => (
            <Portal mount={mount()}>
              <ChatOptions />
            </Portal>
          )}
        </Show>
        <Section
          id="chats"
          label={chatsLabel()}
          actions={
            <>
              <V2AgentThreadCreateMenu onNavigate={onNavigate} />
              <V2AgentSpaceContext onFind={() => setFinderOpen(true)} />
              <Show when={!props.optionsMount}>
                <ChatOptions />
              </Show>
            </>
          }
        >
          <Show
            when={
              !rows().length &&
              // The agent view always has Main Ditto. Only Recent can be empty.
              (view() === "recent" || threads.isPending() || threads.isError())
            }
          >
            <p class="v2-studio-sidebar-status" role="status">
              {threads.isPending()
                ? "Loading chats…"
                : threads.isError()
                  ? "Couldn’t load chats."
                  : "Your conversations will appear here."}
            </p>
            <Show when={threads.isError()}>
              <button
                type="button"
                class="v2-studio-sidebar-retry"
                onClick={() => void threads.refetchThreads()}
              >
                Try again
              </button>
            </Show>
          </Show>
          <Switch>
            <Match when={view() === "apps"}>
              <DittoAgents sessions={rows} />
            </Match>
            <Match when={view() === "recent"}>
              <Show when={pendingThread()}>
                <PendingThreadRow />
              </Show>
              <Key each={recent()} by="id">
                {(session) => <ThreadRow session={session} avatarEnabled />}
              </Key>
            </Match>
          </Switch>
          <Show when={view() === "recent"}>
            <InfiniteListSentinel
              hasMore={threads.hasNextPage}
              isFetching={threads.isFetchingNextPage}
              isError={threads.isError}
              fetchNext={() => void threads.fetchNextPage()}
              label="chats"
              quiet
            />
          </Show>
        </Section>
        <Show when={view() === "apps" && appGroups().length > 0}>
          <Section id="connected-apps" label="Connected apps">
            <Key each={appGroups()} by="id">
              {(group) => (
                <Group
                  label={group().label}
                  rows={group().rows}
                  provider={group().provider}
                  id={group().id}
                  collapsible
                  scoped
                  total={group().total}
                />
              )}
            </Key>
          </Section>
        </Show>
        <Show when={chatSections.available()}>
          <button
            type="button"
            class="v2-studio-new-section"
            onClick={() => void newSection()}
          >
            <V2Icon name="plus" size={16} />
            <T>New section</T>
          </button>
        </Show>
      </div>
      <Show when={detailContact()}>
        {(contact) => (
          <V2AgentThreadsPanel
            contact={contact}
            sortSessions={sortRows}
            onBack={closeAgentThreads}
            onNavigate={onNavigate}
            onNewThread={newAgentThread}
            onMoveToSection={
              chatSections.available()
                ? (session) => openOrganizer({ kind: "move", session })
                : undefined
            }
          />
        )}
      </Show>
      <Show when={organizer()} keyed>
        {(target) => (
          <V2ChatSectionOrganizer target={target} onClose={closeOrganizer} />
        )}
      </Show>
      <Show when={finderOpen()}>
        <V2AgentLocationDialog
          onClose={() => setFinderOpen(false)}
          onNavigate={props.onNavigate}
        />
      </Show>
      <Show when={destinationsOpen()}>
        <V2ExternalSaveDestinationsDialog
          onClose={() => setDestinationsOpen(false)}
          onOpenSetup={openConnectionSetup}
        />
      </Show>
    </>
  )
}

function appLabel(provider: string): string {
  const known: Record<string, string> = {
    discord: "Discord",
    googlemessages: "Google Messages",
    messenger: "Messenger",
    signal: "Signal",
    slack: "Slack",
    telegram: "Telegram",
    whatsapp: "WhatsApp",
    groupme: "GroupMe",
  }
  return (
    known[provider.replace(/[^a-z0-9]/g, "")] ||
    provider.replace(
      /(^|[-_\s]+)(\w)/g,
      (_, gap: string, letter: string) =>
        `${gap ? " " : ""}${letter.toUpperCase()}`
    )
  )
}
