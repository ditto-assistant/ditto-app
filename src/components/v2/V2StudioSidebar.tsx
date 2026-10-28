import {
  initializeLocalChannels,
  localSessions,
  localServices,
  localServiceName,
  isLocalSessionID,
} from "@/desktop/local-chat-state"
import { LocalChatRows, LocalChatRow } from "@/desktop/lazy-local-chats"
import { FLAG_MCP_AUTO_ROUTING } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { LogOut, Moon, Sun, UserRound } from "lucide-solid"
import { useAppearance } from "@/components/appearance-provider"
import { brandPaletteFor, type Theme } from "@/lib/appearance"
import { keyboardShortcut, shortcutDisplayParts } from "@/lib/keyboardShortcuts"
import { Key } from "@solid-primitives/keyed"
import {
  type Accessor,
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
import { V2AppMark, V2Icon, V2Wordmark } from "./V2Brand"
import V2ChatContactsSidebar from "./V2ChatContactsSidebar"
import { isDittoCodeSession } from "./dittoCodeFilter"
import V2AgentRowMenu from "./V2AgentRowMenu"
import V2DittoGroupMenu from "./V2DittoGroupMenu"
import { buildV2ChatContacts } from "./v2ChatContacts"
import { V2DestinationButton } from "./V2MobileNavigation"
import { V2ThreadTitle } from "./V2ThreadTitle"
import V2ThreadRowMenu from "./V2ThreadRowMenu"
import V2TemporaryChatsSidebar from "./V2TemporaryChatsSidebar"
import V2RemoteSessions from "./V2RemoteSessions"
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
import { showAllV2Chats } from "@/hooks/useV2ChatsSidebarPrefs"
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
import { msg, T, useT } from "@/i18n"
import { useStudioSettingsItems } from "./V2StudioSettingsLayout"
import V2StudioSettingsNav from "./V2StudioSettingsNav"
import { getSettingsTabSpace } from "@/lib/navigationSpaces"
import { remoteSessionId, sessionConnectionLabel } from "@/lib/remoteSessions"
import { mcpHarnessIdentity } from "@/lib/mcpHarness"
import { V2FilesSidebarDirectory } from "./V2FilesSurface"
import "./V2StudioSidebar.css"

/** One persistent hierarchy, backed by the same paginated sessions as chat. */
export default function V2StudioSidebar(props: {
  collapsed?: boolean
  mobile?: boolean
  onToggle?: () => void
  onNavigate?: () => void
}) {
  // Desktop is a permanent icon rail plus a context panel (Codex/ChatGPT
  // desktop). The phone drawer keeps the single-column layout below.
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
      <header class="v2-studio-brand-row">
        <button
          class="v2-studio-brand"
          type="button"
          aria-label={t(msg("Ditto home"))}
          onClick={() => navigate(surfaces.openChatDirectory)}
        >
          <V2Wordmark label="Ditto" />
          <V2AppMark size={28} />
        </button>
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
      <button
        type="button"
        class="v2-studio-create"
        hidden={desktopSettingsActive()}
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
      <nav
        class="v2-studio-primary-nav"
        hidden={desktopSettingsActive()}
        aria-label={t(msg("Primary navigation"))}
      >
        <button
          type="button"
          class="v2-studio-nav-search"
          title={t(msg("Search Ditto"))}
          onClick={navigation.openQuickSearch}
        >
          <V2Icon name="search" />
          <span>
            <T>Search</T>
          </span>
          <kbd class="v2-studio-shortcut" aria-hidden="true">
            {shortcutDisplayParts(keyboardShortcut("quick-search")).join("")}
          </kbd>
        </button>
        <For each={V2_PRIMARY_DESTINATIONS}>
          {(destination) => (
            <V2DestinationButton
              destination={destination.id}
              suppressSelection={settingsActive()}
              onNavigate={props.onNavigate}
              tooltip={props.collapsed}
            />
          )}
        </For>
        <V2StudioMoreMenu
          collapsed={props.collapsed}
          suppressSelection={settingsActive()}
          onNavigate={props.onNavigate}
        />
      </nav>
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
              fallback={<V2StudioRecentChats onNavigate={props.onNavigate} />}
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
  // "all" is a navigation, not a layout: it is never persisted, so a reload
  // returns to the organization the user actually chose.
  const [view, setViewSignal] = createSignal<StudioRailView | "all">(
    initialPrefs.view
  )
  const [sort, setSortSignal] = createSignal<StudioRailSort>(initialPrefs.sort)
  const [collapsedSections, setCollapsedSections] = createSignal<
    ReadonlySet<string>
  >(new Set(initialPrefs.collapsedSections))
  const persistPrefs = () => {
    const current = view()
    persistStudioRailPrefs({
      view: current === "all" ? "apps" : current,
      sort: sort(),
      collapsedSections: [...collapsedSections()],
    })
  }
  const setView = (next: StudioRailView | "all") => {
    setViewSignal(next)
    if (next !== "all") persistPrefs()
  }
  const setSort = (next: StudioRailSort) => {
    setSortSignal(next)
    persistPrefs()
  }
  const chatSections = useChatSections()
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
  // Branded clients are peers of Ditto, so discover them even while Ditto is
  // collapsed. The directory retains its existing account/Space isolation.
  const directory = useChatAgentDirectory(
    () =>
      view() === "apps" &&
      (mcpBrandingEnabled() || expandedApps().has("ditto")),
    () => ""
  )
  const agents = createMemo(() =>
    dedupeAgents([...directory.agents(), ...(threads.sidebarAgents?.() ?? [])])
  )
  const pendingThread = () =>
    mainSurface() === "new-chat" ? pendingAgentThread() : null
  // Run once for each new draft (also when the mobile drawer remounts).
  // A user's subsequent manual collapse must remain respected.
  createEffect(
    on(pendingThread, (pending) => {
      if (!pending) return
      setExpandedApps((current) => new Set([...current, "ditto"]))
    })
  )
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
  const pinned = createMemo(() => rows().filter((session) => session.pinned))
  const contactsForDitto = (sessions: readonly Session[]) =>
    buildV2ChatContacts(
      sessions,
      [],
      undefined,
      agents(),
      kgID(),
      mcpBrandingEnabled()
    ).filter((contact) => contact.kind === "ditto" || contact.kind === "agent")
  const clientContacts = createMemo(() =>
    contactsForDitto(rows()).filter((contact) => !!contact.logoKey)
  )
  const clientHarness = (contact: V2ChatContact) => {
    const metadata = agents().find(
      (agent) => agent.id === contact.agentId
    )?.metadata
    if (!mcpHarnessIdentity(metadata)) return undefined
    return (metadata?.mcpHarness as { id: string } | undefined)?.id
  }
  const remoteHarnessForContact = (contact: V2ChatContact) => {
    const harness = clientHarness(contact)
    return harness &&
      clientContacts().find((candidate) => clientHarness(candidate) === harness)
        ?.id === contact.id
      ? harness
      : undefined
  }
  // One list means ONE list: Ditto chats and connected conversations share a
  // single order, the way Codex and Claude present Recents.
  const recent = createMemo(() =>
    sortRows(
      [...rows(), ...localSessions()].filter(
        (session) => !session.pinned && !inCustomSection(session)
      )
    )
  )
  initializeLocalChannels()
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
    // Main Ditto and creation stay reachable before the first saved chat,
    // including when every existing chat is pinned or filed in a section.
    groups.set("ditto", { id: "ditto", label: "Ditto", rows: [], total: 1 })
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
    for (const provider of localServices) {
      if (!groups.has(provider))
        groups.set(provider, {
          id: provider,
          label: localServiceName(provider),
          provider,
          rows: [],
          total: 1,
        })
    }
    return [...groups.values()].sort(
      (left, right) =>
        Number(right.id === "ditto") - Number(left.id === "ditto") ||
        left.label.localeCompare(right.label)
    )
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
                {view() === "recent" ? t(msg("One list")) : t(msg("By app"))}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent class="v2-floating-menu v2-portal-scope">
              <DropdownMenuRadioGroup
                value={view() === "all" ? "apps" : view()}
                onChange={(value) => setView(value as StudioRailView)}
              >
                <DropdownMenuRadioItem value="apps" closeOnSelect>
                  <T>By app</T>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="recent" closeOnSelect>
                  <T>One list</T>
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
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              // "All chats" must undo an app-only directory view; otherwise
              // Main Ditto and the user's agents disappear from the directory.
              showAllV2Chats()
              setView("all")
              surfaces.openChatDirectory()
              props.onNavigate?.()
            }}
          >
            <T>All chats</T>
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
  /** "Move to section" entries for a chat's own menu. */
  const MoveToSection = (move: { session: Session }) => {
    const current = () => chatSections.sectionOf(move.session.id)
    return (
      <Show when={chatSections.available()}>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger class="v2-composer-context-menu-item">
            <span>
              <T>Move to section</T>
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent class="v2-floating-menu v2-portal-scope">
            <For each={chatSections.sections()}>
              {(section) => (
                <DropdownMenuItem
                  disabled={current()?.id === section.id}
                  onSelect={() =>
                    void chatSections.file(section.id, move.session.id)
                  }
                >
                  {section.name}
                </DropdownMenuItem>
              )}
            </For>
            <Show when={chatSections.sections().length > 0}>
              <DropdownMenuSeparator />
            </Show>
            <DropdownMenuItem
              onSelect={async () => {
                const created = await chatSections.create(t(msg("New section")))
                if (!created) return
                await chatSections.file(created.id, move.session.id)
                setRenamingSection(created.id)
              }}
            >
              <V2Icon name="plus" size={16} />
              <T>New section</T>
            </DropdownMenuItem>
            <Show when={current()}>
              <DropdownMenuItem
                onSelect={() => void chatSections.unfile(move.session.id)}
              >
                <T>Remove from section</T>
              </DropdownMenuItem>
            </Show>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </Show>
    )
  }
  const ThreadRow = (row: {
    session: Accessor<Session>
    displayTitle?: string
    nested?: boolean
    avatarEnabled?: boolean
  }) => {
    if (isLocalSessionID(row.session().id))
      return (
        <LocalChatRow session={row.session()} onNavigate={props.onNavigate} />
      )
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
          <Show when={sessionConnectionLabel(row.session())}>
            {(label) => (
              <small class="shrink-0 text-xs text-muted-foreground">
                {label()}
              </small>
            )}
          </Show>
          <Show when={threads.isThreadUnread(row.session())}>
            <i class="v2-studio-unread">
              <span class="sr-only">Unread</span>
            </i>
          </Show>
        </button>
        <V2ThreadRowMenu
          session={row.session()}
          onNavigate={props.onNavigate}
          extraItems={<MoveToSection session={row.session()} />}
          keepFocusOnClose={() => renamingSection() !== null}
        />
      </div>
    )
  }
  const DittoAgent = (props: {
    contact: Accessor<V2ChatContact>
    topLevel?: boolean
  }) => {
    const expanded = () => expandedAgents().has(props.contact().id)
    const [liveRemoteThreadIds, setLiveRemoteThreadIds] = createSignal<
      string[]
    >([])
    const selectedRemoteContact = createMemo(() => {
      const active = threads
        .sessions()
        .find((session) => session.id === threads.activeThreadId())
      const harness = remoteHarnessForContact(props.contact())
      if (!active || !props.topLevel || !harness || !remoteSessionId(active))
        return ""
      return (active.metadata?.remoteControl?.harness ??
        active.metadata?.inference?.harness) === harness
        ? `${props.contact().id}:${active.id}`
        : ""
    })
    createEffect(
      on(selectedRemoteContact, (selected) => {
        if (selected)
          setExpandedAgents(
            (current) => new Set([...current, props.contact().id])
          )
      })
    )
    const ownsPendingThread = () =>
      !!pendingThread() && pendingThread()?.agentId === props.contact().agentId
    const hasMainChatRow = () =>
      props.contact().kind === "ditto" &&
      props.contact().threads?.[0]?.id === null
    // A draft that will write this Ditto's unused Main IS its Main chat, so
    // it selects that row instead of adding a "New thread" beside it.
    const draftIsMainChat = () =>
      ownsPendingThread() && surfaces.mainDraftWritesMain()
    createEffect(
      on(pendingThread, (pending) => {
        if (pending && pending.agentId === props.contact().agentId)
          setExpandedAgents(
            (current) => new Set([...current, props.contact().id])
          )
      })
    )
    const agentLane = useAppScopedThreads({
      provider: () => "",
      agentId: () => props.contact().agentId ?? "",
      search: () => "",
      enabled: () =>
        view() === "apps" &&
        (props.topLevel || expandedApps().has("ditto")) &&
        expanded(),
    })
    const threadsForAgent = createMemo(() => {
      const contact = props.contact()
      // The contact's native-chat rail omits MCP data sessions. The studio
      // tree must include all saved conversations under their owning agent.
      const loaded = contact.conversations
        .map((conversation) => conversation.session)
        .filter((session): session is Session => !!session)
      const mainThreadId = contact.threads?.[0]?.id
      const sessions = dedupeSessions([
        ...loaded,
        ...agentLane.sessions(),
      ]).filter(
        (session) =>
          session.status !== "archived" &&
          session.status !== "deleted" &&
          !isDittoCodeSession(session) &&
          !liveRemoteThreadIds().includes(session.id) &&
          !(
            contact.kind === "ditto" &&
            mainThreadId === null &&
            session.id === "main"
          )
      )
      return sessions.sort(
        (left, right) =>
          Number(right.id === mainThreadId) -
            Number(left.id === mainThreadId) ||
          activityAt(right) - activityAt(left) ||
          left.id.localeCompare(right.id)
      )
    })
    const listId = () =>
      `v2-studio-agent-${props.contact().id.replace(/[^a-zA-Z0-9_-]/g, "-")}`
    return (
      <section
        class="v2-studio-agent-group"
        classList={{ "is-client-root": !!props.topLevel }}
        aria-label={`${props.contact().name} threads`}
        data-chat-agent-id={props.contact().agentId}
      >
        <div class="v2-studio-agent-head">
          <button
            type="button"
            class="v2-studio-agent-toggle"
            aria-label={`${expanded() ? "Collapse" : "Expand"} ${props.contact().name} threads`}
            aria-expanded={expanded()}
            aria-controls={listId()}
            onClick={() => toggleAgent(props.contact().id)}
          >
            <V2Icon
              name="down"
              size={13}
              class={expanded() ? "" : "is-collapsed"}
            />
            <Show when={props.contact().logoKey}>
              {(logoKey) => (
                <ConnectorLogo
                  logoKey={logoKey()}
                  size={props.topLevel ? 16 : 18}
                  decorative
                  mcpClient
                />
              )}
            </Show>
            <span class="v2-studio-agent-name">{props.contact().name}</span>
          </button>
          <Show when={props.contact().agentId}>
            {(agentId) => (
              <V2AgentRowMenu
                agentId={agentId()}
                agentName={props.contact().name}
                mainThreadId={props.contact().mainThreadId}
                onNavigate={onNavigate}
              />
            )}
          </Show>
        </div>
        <div id={listId()} hidden={!expanded()} class="v2-studio-agent-threads">
          <Show
            when={props.topLevel && remoteHarnessForContact(props.contact())}
          >
            {(harness) => (
              <V2RemoteSessions
                harness={harness()}
                compact
                onThreadIds={setLiveRemoteThreadIds}
                onNavigate={onNavigate}
              />
            )}
          </Show>
          <Show when={ownsPendingThread() && !draftIsMainChat()}>
            <PendingThreadRow />
          </Show>
          <Show when={draftIsMainChat() && !hasMainChatRow()}>
            <PendingThreadRow title="Main chat" />
          </Show>
          <Show when={hasMainChatRow()}>
            <div
              class="v2-studio-recent-row is-agent-thread"
              classList={{ "is-selected": draftIsMainChat() }}
            >
              <button
                type="button"
                class="v2-studio-recent v2-studio-agent-main-chat"
                aria-current={draftIsMainChat() ? "page" : undefined}
                onClick={() => {
                  surfaces.openMainAgent()
                  onNavigate?.()
                }}
              >
                <V2Icon name="chat" size={15} />
                <span>Main chat</span>
              </button>
            </div>
          </Show>
          <Key each={threadsForAgent()} by="id">
            {(session) => (
              <ThreadRow
                session={session}
                displayTitle={
                  props.contact().kind === "agent" &&
                  session().id === props.contact().threads?.[0]?.id
                    ? "Main chat"
                    : undefined
                }
                nested
              />
            )}
          </Key>
          <Show when={agentLane.isPending() && !threadsForAgent().length}>
            <p class="v2-studio-sidebar-status" role="status">
              Loading chats…
            </p>
          </Show>
          <Show when={agentLane.isError() && !threadsForAgent().length}>
            <p class="v2-studio-sidebar-status" role="status">
              Couldn’t load chats.
            </p>
            <button
              type="button"
              class="v2-studio-sidebar-retry"
              onClick={() => void agentLane.refetch()}
            >
              Try again
            </button>
          </Show>
          <InfiniteListSentinel
            hasMore={agentLane.hasNextPage}
            isFetching={agentLane.isFetching}
            isError={agentLane.isError}
            fetchNext={() => void agentLane.fetchNextPage()}
            label={`${props.contact().name} chats`}
            quiet
          />
        </div>
      </section>
    )
  }
  const DittoAgents = (props: { sessions: Accessor<Session[]> }) => {
    const contacts = createMemo(() =>
      contactsForDitto(props.sessions()).filter((contact) => !contact.logoKey)
    )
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
          label="more Ditto agents"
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
    const [groupSearch, setGroupSearch] = createSignal("")
    const hasCloudLane = () => !!group.scoped && group.provider !== "imessage"
    const lane = useAppScopedThreads({
      provider: () =>
        group.scoped
          ? (group.provider ?? (group.id === "ditto" ? "ditto" : ""))
          : "",
      search: groupSearch,
      enabled: () => hasCloudLane() && !isCollapsed(),
    })
    const [localLimit, setLocalLimit] = createSignal(30)
    const matchesSearch = (row: Session) =>
      row.title.toLowerCase().includes(groupSearch().trim().toLowerCase())
    const nativeRows = createMemo(() =>
      localSessions().filter(
        (row) => row.metadata?.provider === group.provider && matchesSearch(row)
      )
    )
    const visibleRows = createMemo(() => {
      if (!group.scoped) return group.rows
      const rows = dedupeSessions([
        ...group.rows,
        ...lane.sessions(),
        ...nativeRows().slice(0, localLimit()),
      ]).filter(
        (session) =>
          !session.pinned &&
          !inCustomSection(session) &&
          !isDittoCodeSession(session)
      )
      if (!group.provider) return rows
      // Connector thread shells can refresh independently of messages. Keep
      // the expanded app list in message-activity order when a selected row
      // re-enters the recent lane with a newer shell timestamp.
      return sortRows(rows.filter(matchesSearch))
    })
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
            <Show when={group.id === "ditto"}>
              <div class="v2-studio-group-actions">
                <V2DittoGroupMenu onNavigate={onNavigate} />
              </div>
            </Show>
          </div>
          <div id={contentId()} hidden={isCollapsed()}>
            <Show when={window.dittoDesktop?.channels && group.provider}>
              <input
                class="ditto-chat-search"
                type="search"
                placeholder={`Search ${group.label} chats`}
                aria-label={`Search ${group.label} chats`}
                value={groupSearch()}
                onInput={(event) => {
                  setGroupSearch(event.currentTarget.value)
                  setLocalLimit(30)
                }}
              />
            </Show>
            <LocalChatRows
              provider={group.provider}
              showConversations={false}
              onNavigate={props.onNavigate}
            />
            <Show
              when={hasCloudLane() && lane.isPending() && !visibleRows().length}
            >
              <p class="v2-studio-sidebar-status" role="status">
                Loading {group.label} chats…
              </p>
            </Show>
            <Show
              when={hasCloudLane() && lane.isError() && !visibleRows().length}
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
                <Key each={visibleRows()} by="id">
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
            <Show when={nativeRows().length > localLimit()}>
              <button
                type="button"
                class="v2-studio-sidebar-retry"
                onClick={() => setLocalLimit((value) => value + 30)}
              >
                Show more local chats
              </button>
            </Show>
            <Show when={hasCloudLane()}>
              <InfiniteListSentinel
                hasMore={lane.hasNextPage}
                isFetching={lane.isFetching}
                isError={lane.isError}
                fetchNext={() => void lane.fetchNextPage()}
                label={`${group.label} chats`}
                quiet
              />
            </Show>
          </div>
        </section>
      </Show>
    )
  }
  const chatsLabel = () => (view() === "recent" ? "Recents" : "Chats")
  return (
    <>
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
      <For each={chatSections.sections()}>
        {(section) => {
          const sectionRows = createMemo(() => {
            const order = new Map(
              section.threadIds.map((id, index) => [id, index] as const)
            )
            return rows()
              .filter((session) => !session.pinned && order.has(session.id))
              .sort(
                (left, right) =>
                  (order.get(left.id) ?? 0) - (order.get(right.id) ?? 0)
              )
          })
          return (
            <Section
              id={`custom:${section.id}`}
              label={section.name}
              actions={<SectionOptions section={section} />}
              renaming={renamingSection() === section.id}
              onRename={(name) => {
                setRenamingSection(null)
                if (
                  name !== null &&
                  name.trim() &&
                  name.trim() !== section.name
                )
                  void chatSections.rename(section.id, name)
              }}
            >
              <Key each={sectionRows()} by="id">
                {(session) => <ThreadRow session={session} avatarEnabled />}
              </Key>
              <Show when={!sectionRows().length}>
                <p class="v2-studio-section-empty">
                  <T>Move chats here from their ··· menu.</T>
                </p>
              </Show>
            </Section>
          )
        }}
      </For>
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
        actions={props.optionsMount ? undefined : <ChatOptions />}
      >
        <Show
          when={
            !rows().length &&
            // The "all" and "apps" views always list the Ditto directory
            // below (Ditto → Main Ditto → Main chat), so an empty-state line
            // there sat above a populated tree and read as a contradiction on
            // fresh accounts. Only the flat Recent list can be truly empty.
            // Loading and errors still show everywhere.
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
          <Match when={view() === "all"}>
            <V2ChatContactsSidebar onNavigate={props.onNavigate} />
          </Match>
          <Match when={view() === "apps"}>
            <V2RemoteSessions
              excludeHarnesses={clientContacts()
                .map(clientHarness)
                .filter((harness): harness is string => !!harness)}
              onNavigate={props.onNavigate}
            />
            <Key each={appGroups()} by="id">
              {(group) => (
                <>
                  <Group
                    label={group().label}
                    rows={group().rows}
                    provider={group().provider}
                    id={group().id}
                    collapsible
                    scoped
                    total={group().total}
                  />
                  <Show when={group().id === "ditto"}>
                    <Key each={clientContacts()} by="id">
                      {(contact) => <DittoAgent contact={contact} topLevel />}
                    </Key>
                  </Show>
                </>
              )}
            </Key>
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
        <Show when={view() !== "all"}>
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
