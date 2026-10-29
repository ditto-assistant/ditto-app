import { LogOut, Moon, Sun, UserRound } from "lucide-solid"
import { useAppearance } from "@/components/appearance-provider"
import { brandPaletteFor, type Theme } from "@/lib/appearance"
import { keyboardShortcut, shortcutDisplayParts } from "@/lib/keyboardShortcuts"
import { createMemo, For, Loading, Show } from "solid-js"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { V2AppMark, V2Icon, V2Wordmark } from "./V2Brand"
import V2TemporaryChatsSidebar from "./V2TemporaryChatsSidebar"
import { useV2ProfileIdentity } from "./V2ProfileMenu"
import { useV2ShellNavigation } from "./V2ShellNavigationContext"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { mainSurface, settingsSurfaceTab } from "@/hooks/useHomeScreen"
import { shouldShowV2ChatHistory, v2DestinationForSurface } from "@/lib/v2Shell"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useAuth } from "@/hooks/useAuth"
import { V2CodeSidebarPanel } from "@/components/code/V2CodeSidebarPanel"
import { msg, T, useT } from "@/i18n"
import { useStudioSettingsItems } from "./V2StudioSettingsLayout"
import V2StudioSettingsNav from "./V2StudioSettingsNav"
import V2BotSidebar from "./V2BotSidebar"
import V2Launcher from "./V2Launcher"
import { useV2AgentPaneDirectory } from "./v2AgentPane"
import { getSettingsTabSpace } from "@/lib/navigationSpaces"
import { V2FilesSidebarDirectory } from "./V2FilesSurface"
import "./V2StudioSidebar.css"

/**
 * The left pane (DITTO-1753): Ditto agents and nothing else. Library, Code,
 * Customize and the other tools are in the launcher beside Search; apps and
 * coding clients too, so they are never mistaken for agents. Connect apps
 * and the account own the bottom of the pane.
 */
export default function V2StudioSidebar(props: {
  collapsed?: boolean
  mobile?: boolean
  onToggle?: () => void
  onNavigate?: () => void
}) {
  if (!props.mobile)
    return (
      <V2StudioDesktopSidebar
        collapsed={props.collapsed}
        onNavigate={props.onNavigate}
      />
    )
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const navigation = useV2ShellNavigation()
  const settingsActive = () => mainSurface() === "settings"
  const showChatHistory = () => shouldShowV2ChatHistory(mainSurface())
  const navigate = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  return (
    <div class="v2-studio-sidebar is-mobile">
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
          class="v2-studio-icon-button"
          aria-label={t(msg("Search"))}
          title={t(msg("Search Ditto"))}
          onClick={navigation.openQuickSearch}
        >
          <V2Icon name="search" />
        </button>
        <V2Launcher onNavigate={props.onNavigate} placement="bottom-end" />
        <button
          type="button"
          class="v2-studio-icon-button v2-studio-sidebar-toggle"
          aria-label={t(msg("Close app menu"))}
          aria-expanded="false"
          onClick={props.onToggle}
        >
          {/* The same glyph as the header button that opened the drawer, in
              the same spot: it is one toggle, not an open and a close. */}
          <V2Icon name="sidebar" />
        </button>
      </header>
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
      <div class="v2-studio-sidebar-scroll">
        <Show when={!showChatHistory()}>
          <V2BackToAgents onNavigate={props.onNavigate} />
        </Show>
        <Loading
          fallback={
            <p class="v2-studio-sidebar-status" role="status">
              <T>Loading agents…</T>
            </p>
          }
        >
          <Show
            when={mainSurface() === "temporary"}
            fallback={<V2BotSidebar onNavigate={props.onNavigate} />}
          >
            <V2BackToAgents onNavigate={props.onNavigate} />
            <V2TemporaryChatsSidebar onNavigate={props.onNavigate} />
          </Show>
        </Loading>
      </div>
      <footer class="v2-studio-sidebar-footer v2-studio-pane-foot">
        <V2ConnectAppsCard onNavigate={props.onNavigate} />
        <div class="v2-studio-pane-account">
          <Loading
            fallback={
              <div class="v2-studio-account-placeholder" aria-hidden="true" />
            }
          >
            <V2StudioAccount onNavigate={props.onNavigate} />
          </Loading>
          <V2SettingsButton
            active={settingsActive()}
            onNavigate={props.onNavigate}
          />
        </div>
      </footer>
    </div>
  )
}

/**
 * Desktop: one panel. Its header holds Search and the launcher; Library,
 * Code, Customize and Settings take over the panel when open, with a way
 * back to the agents. The shell's top-bar toggle folds the panel away.
 */
function V2StudioDesktopSidebar(props: {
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
  const agentsActive = () =>
    !settingsActive() &&
    !customizeActive() &&
    !codeActive() &&
    !studioActive() &&
    !filesActive()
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
                : t(msg("Agents"))
  const navigate = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  return (
    <div
      class={[
        "v2-studio-sidebar is-paned",
        {
          "is-collapsed": !!props.collapsed,
          "is-settings": settingsActive(),
        },
      ]}
    >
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
          <V2Launcher onNavigate={props.onNavigate} />
        </header>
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
        <Show when={!agentsActive() && !settingsActive()}>
          <V2BackToAgents onNavigate={props.onNavigate} />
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
        <Show when={filesActive()}>
          <div class="v2-studio-sidebar-scroll">
            <Loading
              fallback={
                <p class="v2-studio-sidebar-status" role="status">
                  <T>Loading folders…</T>
                </p>
              }
            >
              <V2FilesSidebarDirectory />
            </Loading>
          </div>
        </Show>
        {/* The agents stay mounted (hidden) while another panel is open, so
            an open history and its scroll position are there on the way
            back. */}
        <div class="v2-studio-panel-home" hidden={!agentsActive()}>
          <div class="v2-studio-panel-toolbar">
            <button
              type="button"
              class="v2-studio-create"
              title={t(msg("New chat with Ditto"))}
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
            <Loading
              fallback={
                <p class="v2-studio-sidebar-status" role="status">
                  <T>Loading agents…</T>
                </p>
              }
            >
              <Show
                when={mainSurface() === "temporary"}
                fallback={<V2BotSidebar onNavigate={props.onNavigate} />}
              >
                <V2BackToAgents onNavigate={props.onNavigate} />
                <V2TemporaryChatsSidebar onNavigate={props.onNavigate} />
              </Show>
            </Loading>
          </div>
        </div>
        <footer class="v2-studio-panel-foot v2-studio-pane-foot">
          <V2ConnectAppsCard onNavigate={props.onNavigate} />
          <div class="v2-studio-pane-account">
            <Loading
              fallback={
                <div class="v2-studio-account-placeholder" aria-hidden="true" />
              }
            >
              <V2StudioAccount onNavigate={props.onNavigate} />
            </Loading>
            <V2SettingsButton
              active={settingsActive()}
              onNavigate={props.onNavigate}
            />
          </div>
        </footer>
      </section>
    </div>
  )
}

function V2BackToAgents(props: { onNavigate?: () => void }) {
  const surfaces = useSurfaceCoordinator()
  return (
    <button
      type="button"
      class="v2-studio-return-chats"
      onClick={() => {
        // Like the old Chats destination: back to the chat that was open,
        // or the chat home when none was.
        surfaces.openPrimary("chats")
        props.onNavigate?.()
      }}
    >
      <V2Icon name="back" size={16} />
      <T>Back to agents</T>
    </button>
  )
}

function V2SettingsButton(props: { active: boolean; onNavigate?: () => void }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const label = () =>
    props.active ? t(msg("Exit settings")) : t(msg("Settings"))
  return (
    <button
      type="button"
      class={[
        "v2-studio-icon-button v2-studio-footer-settings-icon",
        { "is-selected": props.active },
      ]}
      aria-label={label()}
      title={label()}
      onClick={() => {
        if (props.active) surfaces.returnFromSettings()
        else surfaces.openSettings()
        props.onNavigate?.()
      }}
    >
      <V2Icon name={props.active ? "back" : "sliders"} />
    </button>
  )
}

/** Logos shown when nothing is connected yet: what Connect apps offers. */
const SUGGESTED_APPS = ["slack", "telegram", "googlemessages"]

/**
 * Bottom-left: the one obvious way to give Ditto more reach. It opens
 * Settings › Apps, where connecting happens, and shows what is connected.
 */
function V2ConnectAppsCard(props: { onNavigate?: () => void }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const pane = useV2AgentPaneDirectory()
  const connected = createMemo(() => pane.apps().map((app) => app.provider))
  const logos = () =>
    (connected().length ? connected() : SUGGESTED_APPS).slice(0, 3)
  const active = () =>
    mainSurface() === "settings" && settingsSurfaceTab() === "apps"
  return (
    <button
      type="button"
      class="v2-connect-apps"
      aria-current={active() ? "page" : undefined}
      onClick={() => {
        surfaces.openSettings("apps")
        props.onNavigate?.()
      }}
    >
      <span class="v2-connect-apps__logos" aria-hidden="true">
        <For each={logos()}>
          {(provider) => (
            <span class="v2-connect-apps__logo">
              <ConnectorLogo provider={provider} size={14} decorative />
            </span>
          )}
        </For>
      </span>
      <span class="v2-connect-apps__copy">
        <strong>
          <T>Connect apps</T>
        </strong>{" "}
        <small>
          {connected().length
            ? t(msg("{{count}} connected"), { count: connected().length })
            : t(msg("Slack, Messages, Telegram…"))}
        </small>
      </span>
      <V2Icon name="forward" size={16} />
    </button>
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
