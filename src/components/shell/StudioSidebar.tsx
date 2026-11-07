import { FLAG_FOLD_THREADS } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { LogOut, Megaphone, Moon, Sun, UserRound } from "lucide-solid"
import { useAppearance } from "@/components/appearance-provider"
import { brandPaletteFor, type Theme } from "@/lib/appearance"
import { keyboardShortcut, shortcutDisplayParts } from "@/lib/keyboardShortcuts"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Loading,
  onCleanup,
  Show,
} from "solid-js"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { useHasConnectedApps } from "@/hooks/useHasConnectedApps"
import { AppMark, BrandIcon, Wordmark } from "./Brand"
import TemporaryChatsSidebar from "./TemporaryChatsSidebar"
import { useProfileIdentity } from "./ProfileMenu"
import {
  SidebarAccountSwitcher,
  useRecordActiveAccountProfile,
} from "./SidebarAccountSwitcher"
import { useShellNavigation } from "./ShellNavigationContext"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  mainSurface,
  settingsReturnSurface,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { settingsReturnLabel } from "@/lib/settingsReturnLabel"
import { destinationForSurface, shouldShowChatHistory } from "@/lib/shell"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useAuth } from "@/hooks/useAuth"
import { useStartFeedbackReport } from "@/hooks/useStartFeedbackReport"
import { CodeSidebarPanel } from "@/components/code/CodeSidebarPanel"
import { msg, T, useT } from "@/i18n"
import { useStudioSettingsItems } from "./StudioSettingsLayout"
import StudioSettingsNav from "./StudioSettingsNav"
import BotSidebar from "./BotSidebar"
import Launcher from "./Launcher"
import { getSettingsTabSpace } from "@/lib/navigationSpaces"
import { FilesSidebarDirectory } from "../files/FilesSurface"
import "./StudioSidebar.css"

/**
 * The left pane (DITTO-1753): Ditto agents and nothing else. Library, Code,
 * Customize and the other tools are in the launcher beside Search; apps and
 * coding clients too, so they are never mistaken for agents. The account
 * sits at the bottom of the pane.
 */
export default function StudioSidebar(props: {
  collapsed?: boolean
  mobile?: boolean
  onToggle?: () => void
  onNavigate?: () => void
}) {
  if (!props.mobile)
    return (
      <StudioDesktopSidebar
        collapsed={props.collapsed}
        onNavigate={props.onNavigate}
      />
    )
  const t = useT()
  const threadsFolded = useFeature(FLAG_FOLD_THREADS)
  const surfaces = useSurfaceCoordinator()
  const navigation = useShellNavigation()
  const [accountMenuOpen, setAccountMenuOpen] = createSignal(false)
  const settingsActive = () => mainSurface() === "settings"
  const showChatHistory = () => shouldShowChatHistory(mainSurface())
  const navigate = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  return (
    <div class="studio-sidebar is-mobile">
      <header class="studio-brand-row">
        <button
          class="studio-brand"
          type="button"
          aria-label={t(msg("Ditto home"))}
          onClick={() => navigate(surfaces.openChatDirectory)}
        >
          <Wordmark label="Ditto" />
          <AppMark size={28} />
        </button>
        <button
          type="button"
          class="studio-icon-button"
          aria-label={t(msg("Search"))}
          title={t(msg("Search Ditto"))}
          onClick={navigation.openQuickSearch}
        >
          <BrandIcon name="search" />
        </button>
        <Launcher onNavigate={props.onNavigate} placement="bottom-end" />
        <button
          type="button"
          class="studio-icon-button studio-sidebar-toggle"
          aria-label={t(msg("Close app menu"))}
          onClick={props.onToggle}
        >
          {/* The same glyph as the header button that opened the drawer, in
              the same spot: it is one toggle, not an open and a close. */}
          <BrandIcon name="sidebar" />
        </button>
      </header>
      {/* One chat per agent under fold_threads (DITTO-2110). */}
      <Show when={!threadsFolded()}>
        <button
          type="button"
          class="studio-create"
          title={t(msg("New chat"))}
          onClick={() => navigate(() => surfaces.openNewChat())}
        >
          <BrandIcon name="chat-plus" />
          <span>
            <T>New chat</T>
          </span>
        </button>
      </Show>
      <div class="studio-sidebar-scroll">
        <Show when={!showChatHistory()}>
          <BackToAgents onNavigate={props.onNavigate} />
        </Show>
        <Loading
          fallback={
            <p class="studio-sidebar-status" role="status">
              <T>Loading agents…</T>
            </p>
          }
        >
          <Show
            when={mainSurface() === "temporary"}
            fallback={
              <BotSidebar
                onNavigate={props.onNavigate}
                pauseRowLoading={accountMenuOpen()}
              />
            }
          >
            <BackToAgents onNavigate={props.onNavigate} />
            <TemporaryChatsSidebar onNavigate={props.onNavigate} />
          </Show>
        </Loading>
      </div>
      <footer class="studio-sidebar-footer studio-pane-foot">
        <ConnectAppsCard onNavigate={props.onNavigate} />
        <div class="studio-pane-account">
          <Loading
            fallback={
              <div class="studio-account-placeholder" aria-hidden="true" />
            }
          >
            <StudioAccount
              onNavigate={props.onNavigate}
              onMenuOpenChange={setAccountMenuOpen}
            />
          </Loading>
          <SettingsButton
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
function StudioDesktopSidebar(props: {
  collapsed?: boolean
  onNavigate?: () => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const navigation = useShellNavigation()
  const [accountMenuOpen, setAccountMenuOpen] = createSignal(false)
  const settingsActive = () => mainSurface() === "settings"
  const destination = () => destinationForSurface(mainSurface())
  const customizeActive = () => destination() === "ai"
  const filesActive = () => destination() === "files"
  const studioActive = () => destination() === "studio"
  const codeActive = () => destination() === "code"
  const agentsActive = () =>
    !settingsActive() &&
    !customizeActive() &&
    !codeActive() &&
    !studioActive() &&
    !filesActive()
  const configurationExitLabel = () =>
    t(msg("Back to {{surface}}"), {
      surface: t(settingsReturnLabel(settingsReturnSurface())),
    })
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
        "studio-sidebar is-paned",
        {
          "is-collapsed": !!props.collapsed,
          "is-settings": settingsActive(),
        },
      ]}
    >
      <section
        id="desktop-context-pane"
        class="studio-panel"
        aria-label={panelTitle()}
        hidden={props.collapsed}
        inert={props.collapsed}
      >
        <header class="studio-panel-head">
          <h2>{panelTitle()}</h2>
          <button
            type="button"
            class="studio-icon-button studio-panel-search"
            aria-label={t(msg("Search"))}
            title={`${t(msg("Search Ditto"))} ${shortcutDisplayParts(keyboardShortcut("quick-search")).join("")}`}
            onClick={navigation.openQuickSearch}
          >
            <BrandIcon name="search" />
          </button>
          <Launcher onNavigate={props.onNavigate} />
        </header>
        {/* Settings and Customize leave the same way, named for where they
          return: the chat (or page) they were opened from (ditto-app#2962). */}
        <Show when={settingsActive() || customizeActive()}>
          <button
            type="button"
            class="studio-nav-search"
            onClick={() => navigate(surfaces.returnFromSettings)}
          >
            <BrandIcon name="back" />
            <span>{configurationExitLabel()}</span>
          </button>
        </Show>
        <Show when={settingsActive()}>
          <StudioSidebarSettings onNavigate={props.onNavigate} />
        </Show>
        <Show when={!agentsActive() && !settingsActive() && !customizeActive()}>
          <BackToAgents onNavigate={props.onNavigate} />
        </Show>
        <Show when={customizeActive()}>
          <StudioSidebarCustomize onNavigate={props.onNavigate} />
        </Show>
        <Show when={codeActive()}>
          <div class="studio-sidebar-scroll">
            <CodeSidebarPanel onNavigate={props.onNavigate} hideHeading />
          </div>
        </Show>
        <Show when={studioActive()}>
          <p class="studio-sidebar-status">
            Documents created here open in the Library editor.
          </p>
        </Show>
        <Show when={filesActive()}>
          <div class="studio-sidebar-scroll">
            <Loading
              fallback={
                <p class="studio-sidebar-status" role="status">
                  <T>Loading folders…</T>
                </p>
              }
            >
              <FilesSidebarDirectory />
            </Loading>
          </div>
        </Show>
        {/* The agents stay mounted (hidden) while another panel is open, so
            an open history and its scroll position are there on the way
            back. */}
        <div class="studio-panel-home" hidden={!agentsActive()}>
          <div class="studio-sidebar-scroll">
            <Loading
              fallback={
                <p class="studio-sidebar-status" role="status">
                  <T>Loading agents…</T>
                </p>
              }
            >
              <Show
                when={mainSurface() === "temporary"}
                fallback={
                  <BotSidebar
                    onNavigate={props.onNavigate}
                    pauseRowLoading={accountMenuOpen()}
                  />
                }
              >
                <BackToAgents onNavigate={props.onNavigate} />
                <TemporaryChatsSidebar onNavigate={props.onNavigate} />
              </Show>
            </Loading>
          </div>
        </div>
        <footer class="studio-panel-foot studio-pane-foot">
          <ConnectAppsCard onNavigate={props.onNavigate} />
          <div class="studio-pane-account">
            <Loading
              fallback={
                <div class="studio-account-placeholder" aria-hidden="true" />
              }
            >
              <StudioAccount
                onNavigate={props.onNavigate}
                onMenuOpenChange={setAccountMenuOpen}
              />
            </Loading>
            <SettingsButton
              active={settingsActive()}
              onNavigate={props.onNavigate}
            />
          </div>
        </footer>
      </section>
    </div>
  )
}

function BackToAgents(props: { onNavigate?: () => void }) {
  const surfaces = useSurfaceCoordinator()
  return (
    <button
      type="button"
      class="studio-return-chats"
      onClick={() => {
        // Like the old Chats destination: back to the chat that was open,
        // or the chat home when none was.
        surfaces.openPrimary("chats")
        props.onNavigate?.()
      }}
    >
      <BrandIcon name="back" size={16} />
      <T>Back to agents</T>
    </button>
  )
}

function SettingsButton(props: { active: boolean; onNavigate?: () => void }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const label = () =>
    props.active ? t(msg("Exit settings")) : t(msg("Settings"))
  return (
    <button
      type="button"
      class={[
        "studio-icon-button studio-footer-settings-icon",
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
      <BrandIcon name={props.active ? "back" : "sliders"} />
    </button>
  )
}

/** Logos shown when nothing is connected yet: what Connect apps offers. */
const SUGGESTED_APPS = ["slack", "telegram", "googlemessages"]

/**
 * Prompt new users to connect their first app.
 */
function ConnectAppsCard(props: { onNavigate?: () => void }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const hasConnectedApps = useHasConnectedApps()
  const active = () =>
    mainSurface() === "settings" && settingsSurfaceTab() === "apps"
  return (
    <Show when={hasConnectedApps() === false}>
      <button
        type="button"
        class="connect-apps"
        aria-current={active() ? "page" : undefined}
        onClick={() => {
          surfaces.openSettings("apps")
          props.onNavigate?.()
        }}
      >
        <span class="connect-apps__logos" aria-hidden="true">
          <For each={SUGGESTED_APPS}>
            {(provider) => (
              <span class="connect-apps__logo">
                <ConnectorLogo provider={provider} size={14} decorative />
              </span>
            )}
          </For>
        </span>
        <span class="connect-apps__copy">
          <strong>
            <T>Connect apps</T>
          </strong>{" "}
          <small>{t(msg("Slack, Messages, Telegram…"))}</small>
        </span>
        <BrandIcon name="forward" size={16} />
      </button>
    </Show>
  )
}

/** Customize's panel lists both its groups (Ditto, Connections) as one menu. */
function StudioSidebarCustomize(props: { onNavigate?: () => void }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const ai = useStudioSettingsItems(() => "ai")
  const connections = useStudioSettingsItems(() => "connections")
  const items = createMemo(() => [...ai(), ...connections()])
  return (
    <StudioSettingsNav
      class="studio-sidebar-settings-nav studio-customize-nav"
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
function StudioSidebarSettings(props: {
  collapsed?: boolean
  onNavigate?: () => void
}) {
  const items = useStudioSettingsItems(() => "settings")
  const surfaces = useSurfaceCoordinator()
  return (
    <StudioSettingsNav
      class="studio-sidebar-settings-nav"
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
function StudioAccount(props: {
  collapsed?: boolean
  onNavigate?: () => void
  onMenuOpenChange?: (open: boolean) => void
}) {
  const t = useT()
  const identity = useProfileIdentity()
  const surfaces = useSurfaceCoordinator()
  const appearance = useAppearance()
  const { signOut, signOutAll } = useAuth()
  const startFeedbackReport = useStartFeedbackReport()
  useRecordActiveAccountProfile()
  // Controlled so a switch can keep the menu open until the new account is
  // active, then close it.
  const [menuOpen, setMenuOpen] = createSignal(false)
  const updateMenuOpen = (open: boolean) => {
    setMenuOpen(open)
    props.onMenuOpenChange?.(open)
  }
  onCleanup(() => props.onMenuOpenChange?.(false))
  const [avatarFailed, setAvatarFailed] = createSignal(false)
  createEffect(identity.avatarURL, () => {
    setAvatarFailed(false)
  })
  // Closing the menu returns focus to its trigger, which would pull it back
  // out of the composer the report starts in. Only skipped when the report
  // started: a leave guard's prompt, or a cancel, still gets the trigger.
  let focusingComposer = false
  const dark = () => appearance.effectiveTheme() === "dark"
  const go = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  return (
    <DropdownMenu
      modal={false}
      open={menuOpen()}
      onOpenChange={updateMenuOpen}
      placement={props.collapsed ? "right-end" : "top-start"}
      gutter={6}
    >
      <DropdownMenuTrigger
        class="studio-account"
        aria-label={t(msg("Account menu for {{name}}"), {
          name: identity.name(),
        })}
        title={identity.name()}
      >
        <span class="studio-avatar" aria-hidden="true">
          <Show
            when={identity.avatarURL() && !avatarFailed()}
            fallback={identity.initials()}
          >
            <img
              src={identity.avatarURL()}
              alt=""
              onError={() => setAvatarFailed(true)}
            />
          </Show>
        </span>
        <span class="studio-account-copy">
          <strong>{identity.name()}</strong>
          <Show when={identity.detail()}>
            <small>{identity.detail()}</small>
          </Show>
        </span>
        <BrandIcon name="down" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        class="floating-menu portal-scope studio-account-menu"
        onCloseAutoFocus={(event: Event) => {
          if (!focusingComposer) return
          focusingComposer = false
          event.preventDefault()
        }}
      >
        {/* Every signed-in account, the active one checked, and Add
            another account (DITTO-2482). Replaces the identity header: the
            checked row is the current account. */}
        <SidebarAccountSwitcher
          active={{
            get name() {
              return identity.name()
            },
            get detail() {
              return identity.detail()
            },
            get avatarURL() {
              return avatarFailed() ? undefined : identity.avatarURL()
            },
          }}
          onClose={() => updateMenuOpen(false)}
          onNavigate={props.onNavigate}
        />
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
        {/* Always reachable feedback (DITTO-1994): the same chat-drafted
            report as Settings ▸ Feedback, reviewed before it is sent. */}
        <DropdownMenuItem
          onSelect={() => {
            focusingComposer = startFeedbackReport()
            props.onNavigate?.()
          }}
        >
          <Megaphone size={16} aria-hidden="true" />
          <T>Send feedback</T>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut().catch(() => {})}>
          <LogOut size={16} aria-hidden="true" />
          <T>Log out</T>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void signOutAll().catch(() => {})}>
          <LogOut size={16} aria-hidden="true" />
          <T>Sign out of all accounts</T>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
