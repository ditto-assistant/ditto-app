import { LogOut, Megaphone, Moon, ScreenShare, Sun } from "lucide-solid"
import { useAppearance } from "@/components/appearance-provider"
import { brandPaletteFor, type Theme } from "@/lib/appearance"
import { keyboardShortcut, shortcutDisplayParts } from "@/lib/keyboardShortcuts"
import {
  createEffect,
  createSignal,
  Errored,
  For,
  lazy,
  Loading,
  Show,
} from "solid-js"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { useHasConnectedApps } from "@/hooks/useHasConnectedApps"
import { DesktopUpdateButton } from "@/desktop/DesktopUpdateButton"
import { AppMark, BrandIcon } from "./Brand"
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
import { useShellChrome } from "@/components/onboarding/conversationalOnboardingState"
import { settingsReturnLabel } from "@/lib/settingsReturnLabel"
import { destinationForSurface, shouldShowChatHistory } from "@/lib/shell"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useAuth } from "@/hooks/useAuth"
import { useStartFeedbackReport } from "@/hooks/useStartFeedbackReport"
import { computerLiveBridge } from "@/desktop/desktopComputerLive"
import {
  computerLiveAvailable,
  desktopComputerEnabled,
} from "@/desktop/liveLauncherState"
import { msg, T, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import { useStudioSettingsItems } from "./StudioSettingsLayout"
import StudioSettingsNav from "./StudioSettingsNav"
import BotSidebar from "./BotSidebar"
import MobileHomeSearch from "./MobileHomeSearch"
import { sidebarDrill } from "./agentPane"
import Launcher from "./Launcher"
import StudioRail from "./StudioRail"
import { SidebarSpaceSwitcher } from "./WorkspaceStrip"
import "./StudioSidebar.css"
import "./MobileHome.css"

// DITTO-2802: the Files module (and the document editor behind it) loads
// when the Files panel opens, not with the shell.
const FilesSidebarDirectory = lazy(() =>
  import("../files/FilesSurface").then((module) => ({
    default: module.FilesSidebarDirectory,
  }))
)
// The Code panel is only on screen in the Code view (DITTO-2802).
const CodeSidebarPanel = lazy(() =>
  import("@/components/code/CodeSidebarPanel").then((module) => ({
    default: module.CodeSidebarPanel,
  }))
)

/**
 * The left pane (DITTO-1753): Ditto agents and nothing else. Library, Code
 * and the other tools are in the launcher beside Search; apps and
 * coding clients too, so they are never mistaken for agents. The account
 * sits at the bottom of the pane.
 */
export default function StudioSidebar(props: {
  collapsed?: boolean
  /** Folded on desktop: show the icon rail in place of the panel. */
  rail?: boolean
  mobile?: boolean
  onToggle?: () => void
  onNavigate?: () => void
}) {
  // Settings stays shut during conversational onboarding (DITTO-2778).
  const chrome = useShellChrome()
  if (!props.mobile)
    return (
      <StudioDesktopSidebar
        collapsed={props.collapsed}
        rail={props.rail}
        onNavigate={props.onNavigate}
      />
    )
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const showChatHistory = () => shouldShowChatHistory(mainSurface())
  const destination = () => destinationForSurface(mainSurface())
  const codeActive = () => destination() === "code"
  const navigate = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  const [searchOpen, setSearchOpen] = createSignal(false)
  // The "Agents" heading (screen readers only) heads the list itself, not an
  // app's chats or a history drilled into from it.
  const onAgentsList = () =>
    showChatHistory() &&
    mainSurface() !== "temporary" &&
    !codeActive() &&
    !sidebarDrill()
  return (
    <div class="studio-sidebar is-mobile is-mobile-home">
      {/* Phones have no drawer: this is the home screen (option A inbox).
          The space you are in heads it, with the launcher, Settings and your
          account beside it; search sits at the bottom, within thumb reach. */}
      <header class="mobile-home__bar">
        <Show
          when={chrome.shows("workspace")}
          fallback={
            <button
              class="studio-brand"
              type="button"
              aria-label={t(msg("Ditto home"))}
              onClick={() => navigate(surfaces.openMainAgent)}
            >
              <AppMark size={28} />
            </button>
          }
        >
          <div class="mobile-home__space">
            <SidebarSpaceSwitcher onNavigate={props.onNavigate} />
          </div>
        </Show>
        <div class="mobile-home__actions">
          <Launcher
            mobileHome
            onNavigate={props.onNavigate}
            placement="bottom-end"
          />
          <Show when={chrome.shows("settings")}>
            <button
              type="button"
              class="studio-icon-button mobile-home__settings"
              aria-label={t(msg("Settings"))}
              title={t(msg("Settings"))}
              onClick={() => navigate(() => surfaces.openSettings())}
            >
              <BrandIcon name="sliders" />
            </button>
          </Show>
          <Loading
            fallback={
              <div class="studio-account-placeholder" aria-hidden="true" />
            }
          >
            <StudioAccount compact onNavigate={props.onNavigate} />
          </Loading>
        </div>
      </header>
      <Show
        when={(showChatHistory() || codeActive()) && chrome.shows("navigation")}
      >
        <WorkspaceModeTabs
          mode={codeActive() ? "code" : "chat"}
          mobile
          onSelectChat={() => navigate(() => surfaces.openPrimary("chats"))}
          onSelectCode={() => navigate(() => surfaces.openPrimary("code"))}
        />
      </Show>
      <Show when={onAgentsList()}>
        <h1 class="sr-only">
          <T>Agents</T>
        </h1>
      </Show>
      <Show when={codeActive()}>
        <h1 class="sr-only">
          <T>Code</T>
        </h1>
      </Show>
      <div class="studio-sidebar-scroll">
        <Show when={!showChatHistory() && !codeActive()}>
          <BackToAgents onNavigate={props.onNavigate} />
        </Show>
        <Show
          when={codeActive()}
          fallback={
            <Loading
              fallback={
                <p class="studio-sidebar-status" role="status">
                  <T>Loading agents…</T>
                </p>
              }
            >
              <Show
                when={mainSurface() === "temporary"}
                fallback={<BotSidebar mobile onNavigate={props.onNavigate} />}
              >
                <BackToAgents onNavigate={props.onNavigate} />
                <TemporaryChatsSidebar onNavigate={props.onNavigate} />
              </Show>
            </Loading>
          }
        >
          <Errored
            fallback={
              <p class="studio-sidebar-status" role="alert">
                <T>Couldn't load Code. Reload to try again.</T>
              </p>
            }
          >
            <Loading fallback={null}>
              <CodeSidebarPanel onNavigate={props.onNavigate} hideHeading />
            </Loading>
          </Errored>
        </Show>
        <Show when={chrome.shows("settings") && !codeActive()}>
          <div class="mobile-home__connect">
            <ConnectAppsCard onNavigate={props.onNavigate} />
          </div>
        </Show>
      </div>
      <Show when={chrome.shows("navigation")}>
        <div class="mobile-home__search-dock">
          <button
            type="button"
            class="mobile-home__search"
            aria-haspopup="dialog"
            aria-expanded={searchOpen() ? "true" : "false"}
            onClick={() => setSearchOpen(true)}
          >
            <BrandIcon name="search" aria-hidden="true" />
            <span>
              <T>Search agents and chats</T>
            </span>
          </button>
        </div>
      </Show>
      <Show when={searchOpen()}>
        <MobileHomeSearch
          onClose={() => setSearchOpen(false)}
          onNavigate={props.onNavigate}
        />
      </Show>
    </div>
  )
}

/**
 * Desktop: one panel. Its header holds Search and the launcher; Library,
 * Code and Settings take over the panel when open, with a way
 * back to the agents. The shell's top-bar toggle folds the panel to an icon
 * rail (StudioRail).
 */
function StudioDesktopSidebar(props: {
  collapsed?: boolean
  rail?: boolean
  onNavigate?: () => void
}) {
  // Settings stays shut during conversational onboarding (DITTO-2778).
  const chrome = useShellChrome()
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const navigation = useShellNavigation()
  const settingsActive = () => mainSurface() === "settings"
  const destination = () => destinationForSurface(mainSurface())
  const filesActive = () => destination() === "files"
  const studioActive = () => destination() === "studio"
  const codeActive = () => destination() === "code"
  const agentsActive = () =>
    !settingsActive() && !codeActive() && !studioActive() && !filesActive()
  const configurationExitLabel = () =>
    t(msg("Back to {{surface}}"), {
      surface: t(settingsReturnLabel(settingsReturnSurface())),
    })
  const panelTitle = () =>
    settingsActive()
      ? t(msg("Settings"))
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
          {/* Agents live in a space, so the agents pane is headed by the
              space you are in, and that title is where you change it. */}
          <Show
            when={
              agentsActive() &&
              destination() !== "friends" &&
              chrome.shows("workspace")
            }
            fallback={<h2>{panelTitle()}</h2>}
          >
            <h2 class="sr-only">{panelTitle()}</h2>
            <SidebarSpaceSwitcher onNavigate={props.onNavigate} />
          </Show>
          <button
            type="button"
            class="studio-icon-button studio-panel-search"
            aria-label={t(msg("Search"))}
            title={`${t(msg("Search Ditto"))} ${shortcutDisplayParts(keyboardShortcut("quick-search")).join("")}`}
            onClick={() => navigation.openQuickSearch()}
          >
            <BrandIcon name="search" />
          </button>
          <Launcher onNavigate={props.onNavigate} />
        </header>
        <Show
          when={
            (agentsActive() || codeActive()) &&
            destination() !== "friends" &&
            chrome.shows("navigation")
          }
        >
          <WorkspaceModeTabs
            mode={codeActive() ? "code" : "chat"}
            onSelectChat={() => navigate(() => surfaces.openPrimary("chats"))}
            onSelectCode={() => navigate(() => surfaces.openPrimary("code"))}
          />
        </Show>
        {/* Settings leaves for the chat (or page) it was opened from, and is
          named for it (ditto-app#2962). */}
        <Show when={settingsActive()}>
          <button
            type="button"
            class="studio-nav-search"
            onClick={() => navigate(surfaces.returnFromSettings)}
          >
            <BrandIcon name="back" />
            <span>{configurationExitLabel()}</span>
          </button>
        </Show>
        <Show
          when={
            settingsActive() && !props.collapsed && chrome.shows("workspace")
          }
        >
          <div class="studio-settings-space">
            <SidebarSpaceSwitcher />
          </div>
        </Show>
        {/* Folded, the rail carries the sections (one tablist, one set of
            tab ids). */}
        <Show when={settingsActive() && !props.collapsed}>
          <StudioSidebarSettings onNavigate={props.onNavigate} />
        </Show>
        <Show when={!agentsActive() && !settingsActive() && !codeActive()}>
          <BackToAgents onNavigate={props.onNavigate} />
        </Show>
        <Show when={codeActive()}>
          <div class="studio-sidebar-scroll">
            <Errored
              fallback={
                <p class="studio-sidebar-status" role="alert">
                  <T>Couldn't load Code. Reload to try again.</T>
                </p>
              }
            >
              <Loading fallback={null}>
                <CodeSidebarPanel onNavigate={props.onNavigate} hideHeading />
              </Loading>
            </Errored>
          </div>
        </Show>
        <Show when={studioActive()}>
          <p class="studio-sidebar-status">
            Documents created here open in the Library editor.
          </p>
        </Show>
        <Show when={filesActive()}>
          <div class="studio-sidebar-scroll">
            <Errored
              fallback={
                <p class="studio-sidebar-status" role="alert">
                  <T>Couldn't load folders. Reload to try again.</T>
                </p>
              }
            >
              <Loading
                fallback={
                  <p class="studio-sidebar-status" role="status">
                    <T>Loading folders…</T>
                  </p>
                }
              >
                <FilesSidebarDirectory />
              </Loading>
            </Errored>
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
                fallback={<BotSidebar onNavigate={props.onNavigate} />}
              >
                <BackToAgents onNavigate={props.onNavigate} />
                <TemporaryChatsSidebar onNavigate={props.onNavigate} />
              </Show>
            </Loading>
          </div>
        </div>
        <footer class="studio-panel-foot studio-pane-foot">
          <Show when={chrome.shows("settings")}>
            <ConnectAppsCard onNavigate={props.onNavigate} />
          </Show>
          <div class="studio-pane-account">
            <Loading
              fallback={
                <div class="studio-account-placeholder" aria-hidden="true" />
              }
            >
              <StudioAccount onNavigate={props.onNavigate} />
            </Loading>
            <DesktopUpdateButton />
            <Show when={chrome.shows("settings")}>
              <SettingsButton
                active={settingsActive()}
                onNavigate={props.onNavigate}
              />
            </Show>
          </div>
        </footer>
      </section>
      <Show when={props.collapsed && props.rail}>
        <StudioRail
          space={
            chrome.shows("workspace") ? (
              <SidebarSpaceSwitcher
                iconOnly
                placement="right-start"
                onNavigate={props.onNavigate}
              />
            ) : undefined
          }
          account={
            <Loading
              fallback={
                <div class="studio-account-placeholder" aria-hidden="true" />
              }
            >
              <StudioAccount collapsed onNavigate={props.onNavigate} />
            </Loading>
          }
          settings={
            <>
              <DesktopUpdateButton rail />
              <Show when={chrome.shows("settings")}>
                <SettingsButton
                  active={settingsActive()}
                  rail
                  onNavigate={props.onNavigate}
                />
              </Show>
            </>
          }
          settingsNav={() => (
            <StudioSidebarSettings collapsed onNavigate={props.onNavigate} />
          )}
        />
      </Show>
    </div>
  )
}

function WorkspaceModeTabs(props: {
  mode: "chat" | "code"
  mobile?: boolean
  onSelectChat: () => void
  onSelectCode: () => void
}) {
  const t = useT()
  return (
    <div
      class={["studio-mode-tabs", { "is-mobile": !!props.mobile }]}
      role="group"
      aria-label={t(msg("Workspace mode"))}
    >
      <button
        type="button"
        class="studio-mode-tab"
        aria-pressed={props.mode === "chat" ? "true" : "false"}
        data-mode="chat"
        onClick={() => props.onSelectChat()}
      >
        <BrandIcon name="chats" size={16} aria-hidden="true" />
        <span>
          <T>Chat</T>
        </span>
      </button>
      <button
        type="button"
        class="studio-mode-tab"
        aria-pressed={props.mode === "code" ? "true" : "false"}
        data-mode="code"
        onClick={() => props.onSelectCode()}
      >
        <BrandIcon name="code-mode" size={16} aria-hidden="true" />
        <span>
          <T>Code</T>
        </span>
      </button>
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

/**
 * Settings, which turns into Back while Settings is open. On the rail it is
 * named by a tooltip to its right, like the rail's other buttons.
 */
function SettingsButton(props: {
  active: boolean
  rail?: boolean
  onNavigate?: () => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const label = () =>
    props.active ? t(msg("Exit settings")) : t(msg("Settings"))
  return (
    <Tooltip
      placement="right"
      gutter={10}
      open={props.rail ? undefined : false}
    >
      <TooltipTrigger
        type="button"
        class={[
          "studio-icon-button studio-footer-settings-icon",
          { "is-selected": props.active },
        ]}
        aria-label={label()}
        title={props.rail ? undefined : label()}
        onClick={() => {
          if (props.active) surfaces.returnFromSettings()
          else surfaces.openSettings()
          props.onNavigate?.()
        }}
      >
        <BrandIcon name={props.active ? "back" : "sliders"} />
      </TooltipTrigger>
      <Show when={props.rail}>
        <TooltipContent class="studio-rail__tooltip">{label()}</TooltipContent>
      </Show>
    </Tooltip>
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

/** Mount the Settings query projection only while its desktop navigation is used. */
function StudioSidebarSettings(props: {
  collapsed?: boolean
  onNavigate?: () => void
}) {
  const items = useStudioSettingsItems()
  const surfaces = useSurfaceCoordinator()
  return (
    <StudioSettingsNav
      class="studio-sidebar-settings-nav"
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
  /** The phone home's header: just the avatar, its menu dropping down. */
  compact?: boolean
  onNavigate?: () => void
}) {
  // Settings stays shut during conversational onboarding (DITTO-2778).
  const chrome = useShellChrome()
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
  const [avatarFailed, setAvatarFailed] = createSignal(false)
  createEffect(identity.avatarURL, () => {
    setAvatarFailed(false)
  })
  // Closing the menu returns focus to its trigger, which would pull it back
  // out of the composer the report starts in. Only skipped when the report
  // started: a leave guard's prompt, or a cancel, still gets the trigger.
  let focusingComposer = false
  const dark = () => appearance.effectiveTheme() === "dark"
  // A plain accessor, not a ternary in JSX: Kobalte reads placement inside
  // its positioning effect, where a compiled memo may not be created.
  const menuPlacement = () => {
    if (props.compact) return "bottom-end" as const
    return props.collapsed ? ("right-end" as const) : ("top-start" as const)
  }
  const go = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  return (
    <DropdownMenu
      modal={false}
      open={menuOpen()}
      onOpenChange={setMenuOpen}
      placement={menuPlacement()}
      // On the rail the menu clears the rail's edge (40px trigger centred
      // in the 60px rail: 10px to the edge, then the usual 4px).
      gutter={props.collapsed ? 14 : 6}
    >
      <DropdownMenuTrigger
        class={props.compact ? "studio-account is-compact" : "studio-account"}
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
        class={
          props.compact
            ? "floating-menu portal-scope studio-account-menu is-mobile-home-menu"
            : "floating-menu portal-scope studio-account-menu"
        }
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
          onClose={() => setMenuOpen(false)}
          onNavigate={props.onNavigate}
        />
        <DropdownMenuSeparator />
        <Show when={chrome.shows("settings")}>
          <DropdownMenuItem
            onSelect={() => go(() => surfaces.openSettings("general"))}
          >
            <BrandIcon name="sliders" size={16} aria-hidden="true" />
            <T>Settings</T>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => go(() => surfaces.openSettings("usage"))}
          >
            <BrandIcon name="sliders" size={16} aria-hidden="true" />
            <T>Plans and billing</T>
          </DropdownMenuItem>
        </Show>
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
        {/* Ditto Desktop with `desktop_live_mode`: grant or revoke Computer Use
            for the unified Live Mode session. */}
        <Show when={computerLiveAvailable()}>
          <DropdownMenuItem
            onSelect={() =>
              go(() => {
                const bridge = computerLiveBridge()
                if (!bridge) return
                const request = desktopComputerEnabled()
                  ? bridge.revoke()
                  : bridge.openSetup()
                void request.then(
                  (result) => {
                    if (!result?.ok) {
                      toast.error(
                        t(msg("Couldn't update Computer Use. Try again."))
                      )
                    }
                  },
                  () => {
                    toast.error(
                      t(msg("Couldn't update Computer Use. Try again."))
                    )
                  }
                )
              })
            }
          >
            <ScreenShare size={16} aria-hidden="true" />
            <Show
              when={desktopComputerEnabled()}
              fallback={<T>Computer Use</T>}
            >
              <T>Disable Computer Use</T>
            </Show>
          </DropdownMenuItem>
        </Show>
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
