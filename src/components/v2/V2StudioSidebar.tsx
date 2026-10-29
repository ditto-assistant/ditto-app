import { LogOut, Moon, Sun, UserRound } from "lucide-solid"
import { useAppearance } from "@/components/appearance-provider"
import { brandPaletteFor, type Theme } from "@/lib/appearance"
import { keyboardShortcut, shortcutDisplayParts } from "@/lib/keyboardShortcuts"
import {
  type Accessor,
  createMemo,
  createSignal,
  flush,
  For,
  Loading,
  Show,
} from "solid-js"
import { Portal } from "@solidjs/web"
import type { Session } from "@/api/sessions"
import type { V2ChatContact } from "./v2ChatContacts"
import type { ChatSection } from "@/api/chatSections"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { V2GroupMeAvatar } from "./V2GroupMeAvatar"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { V2AppMark, V2Icon, V2Wordmark } from "./V2Brand"
import { isDittoCodeSession } from "./dittoCodeFilter"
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
import { useThreads } from "@/hooks/useThreads"
import { useThreadStreaming } from "@/hooks/useThreadStreaming"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  loadStudioRailPrefs,
  persistStudioRailPrefs,
  type StudioRailSort,
  type StudioRailView,
} from "./v2StudioRailPrefs"
import { disambiguateConnectorTitles } from "@/lib/connectorThreadTitles"
import { normalizeChatSidebarProvider } from "@/lib/chatSidebarProviders"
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
import V2BotSidebar from "./V2BotSidebar"
import { getSettingsTabSpace } from "@/lib/navigationSpaces"
import { sessionConnectionLabel } from "@/lib/remoteSessions"
import { V2FilesSidebarDirectory } from "./V2FilesSurface"
import "./V2StudioSidebar.css"
import type { JSX } from "@solidjs/web"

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
      class={[
        "v2-studio-sidebar",
        {
          "is-collapsed": !!props.collapsed,
          "is-mobile": !!props.mobile,
          "is-settings": desktopSettingsActive(),
        },
      ]}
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
          aria-expanded={
            (props.mobile ? undefined : !props.collapsed) ? "true" : "false"
          }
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
          <Loading
            fallback={
              <p class="v2-studio-sidebar-status" role="status">
                <T>Loading folders…</T>
              </p>
            }
          >
            <V2FilesSidebarDirectory />
          </Loading>
        </Show>
        <Show when={mainSurface() === "studio"}>
          <p class="v2-studio-sidebar-status">
            Documents created in Studio open in the Library editor.
          </p>
        </Show>
        <div hidden={!showChatHistory()}>
          <Loading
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
          </Loading>
        </div>
      </div>
      <Show when={desktopSettingsActive()}>
        <V2StudioSidebarSettings
          collapsed={props.collapsed}
          onNavigate={props.onNavigate}
        />
      </Show>
      <footer class="v2-studio-sidebar-footer">
        <Loading
          fallback={
            <div class="v2-studio-account-placeholder" aria-hidden="true" />
          }
        >
          <V2StudioAccount
            collapsed={props.collapsed}
            onNavigate={props.onNavigate}
          />
        </Loading>
        <button
          type="button"
          class={[
            "v2-studio-icon-button v2-studio-footer-settings-icon",
            { "is-selected": settingsActive() },
          ]}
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
      class={[
        "v2-studio-sidebar is-railed",
        {
          "is-collapsed": !!props.collapsed,
          "is-settings": settingsActive(),
        },
      ]}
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
          class={["v2-studio-rail-button", { "is-selected": settingsActive() }]}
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
        <Loading
          fallback={
            <div class="v2-studio-account-placeholder" aria-hidden="true" />
          }
        >
          <V2StudioAccount collapsed onNavigate={props.onNavigate} />
        </Loading>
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
              <Loading
                fallback={
                  <p class="v2-studio-sidebar-status" role="status">
                    <T>Loading folders…</T>
                  </p>
                }
              >
                <V2FilesSidebarDirectory />
              </Loading>
            </Show>
            {/* Home's panel is the chat list on every surface except the
                  Library, which shows its folders instead. */}
            <div hidden={filesActive()}>
              <Loading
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
              </Loading>
            </div>
          </div>
          {/* The Grok Bot footer: one obvious way to give Ditto more reach. */}
          <footer class="v2-studio-panel-foot" hidden={filesActive()}>
            <button
              type="button"
              class="v2-connect-apps"
              onClick={() => navigate(() => surfaces.openSettings("apps"))}
            >
              <span>
                <T>Connect apps</T>
              </span>
              <span class="v2-connect-apps__logos" aria-hidden="true">
                <For each={["slack", "telegram", "discord"]}>
                  {(provider) => (
                    <span class="v2-connect-apps__logo">
                      <ConnectorLogo provider={provider} size={12} decorative />
                    </span>
                  )}
                </For>
              </span>
            </button>
          </footer>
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
        class={[
          "v2-sidebar-nav-button v2-studio-more",
          { "is-selected": selected() },
        ]}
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
  const threads = useThreads()
  const { isThreadStreaming } = useThreadStreaming()
  const surfaces = useSurfaceCoordinator()
  const initialPrefs = loadStudioRailPrefs()
  const [sort, setSortSignal] = createSignal<StudioRailSort>(initialPrefs.sort)
  const [collapsedSections, setCollapsedSections] = createSignal<
    ReadonlySet<string>
  >(new Set(initialPrefs.collapsedSections))
  const persistPrefs = () => {
    flush()
    persistStudioRailPrefs({
      view: "apps",
      sort: sort(),
      collapsedSections: [...collapsedSections()],
    })
  }
  const setSort = (next: StudioRailSort) => {
    setSortSignal(next)
    persistPrefs()
  }
  const chatSections = useChatSections()
  const [renamingSection, setRenamingSection] = createSignal<string | null>(
    null
  )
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
                    aria-expanded={!collapsed() ? "true" : "false"}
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
              aria-expanded={!collapsed() ? "true" : "false"}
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
        maxlength={60}
        aria-label={t(msg("Section name"))}
        ref={(element) => {
          // After the menu that asked for the rename has closed and handed
          // focus back, not before.
          requestAnimationFrame(() => {
            element.focus()
            element.select()
          })
        }}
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
    const displayTitle = () => row.displayTitle || title(row.session())
    return (
      <div
        class={[
          "v2-studio-recent-row",
          {
            "is-selected":
              mainSurface() === "chat" &&
              (threads.activeThreadId() ?? "main") === row.session().id,
            "is-agent-thread": !!row.nested,
          },
        ]}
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
  return (
    <>
      <Show when={pinned().length > 0}>
        <Section
          id="pinned"
          label="Pinned"
          icon={<V2Icon name="pin" size={16} />}
        >
          <For each={sortRows(pinned())} keyed={(item) => item.id}>
            {(session) => <ThreadRow session={session} />}
          </For>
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
              <For each={sectionRows()} keyed={(item) => item.id}>
                {(session) => <ThreadRow session={session} avatarEnabled />}
              </For>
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
        label="Bots"
        actions={props.optionsMount ? undefined : <ChatOptions />}
      >
        <V2BotSidebar onNavigate={props.onNavigate} />
      </Section>
    </>
  )
}
