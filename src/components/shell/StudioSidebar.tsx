import { Gauge, Megaphone, Palette, ScreenShare } from "lucide-solid"
import { useQuery } from "@tanstack/solid-query"
import { getUsageForecast } from "@/api/usageForecast"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { useWeeklyLimit } from "@/hooks/useWeeklyLimit"
import { queryData } from "@/lib/queryData"
import { planForecast } from "./planForecast"
import { isComposingKey } from "@/lib/isComposingKey"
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
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { useHasConnectedApps } from "@/hooks/useHasConnectedApps"
import { DesktopUpdateButton } from "@/desktop/DesktopUpdateButton"
import { AppMark, BrandIcon } from "./Brand"
import TemporaryChatsSidebar from "./TemporaryChatsSidebar"
import {
  notificationsPopoverOpen,
  toggleNotificationsPopover,
  unreadNotificationCount,
} from "@/components/notifications/notificationList"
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
  setSignedOutChatsOpen,
  signedOutChatCount,
} from "@/desktop/signedOutChats"
import { mainSurface, settingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useShellChrome } from "@/components/onboarding/conversationalOnboardingState"
import { destinationForSurface, shouldShowChatHistory } from "@/lib/shell"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { activeGraphIsStudent } from "@/lib/studentPrivateThread"
import { useCourseHomeShowing } from "@/hooks/useSpaceCourse"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useAuth } from "@/hooks/useAuth"
import { useStartFeedbackReport } from "@/hooks/useStartFeedbackReport"
import { computerLiveBridge } from "@/desktop/desktopComputerLive"
import {
  computerLiveAvailable,
  desktopComputerEnabled,
} from "@/desktop/liveLauncherState"
import { msg, T, useAppLocale, useT } from "@/i18n"
import {
  formatCreditAmount,
  formatCredits,
  formatWeeklyRemaining,
} from "@/lib/billingFormat"
import { resourcePlanDisplayName } from "@/lib/planTierNames"
import { toast } from "@/lib/toast"
import { useStudioSettingsItems } from "./StudioSettingsLayout"
import StudioSettingsNav from "./StudioSettingsNav"
import BackToAgents from "./BackToAgents"
import BotSidebar from "./BotSidebar"
import MobileHomeSearch from "./MobileHomeSearch"
import { sidebarDrill } from "./agentPane"
import Launcher from "./Launcher"
import StudioRail from "./StudioRail"
import { SidebarSpaceSwitcher } from "./WorkspaceStrip"
import {
  createInlineMenus,
  foldInlineMenu,
  type InlineMenu,
  inlineMenuContent,
  keepFocusOutside,
} from "./inlineMenu"
import "./StudioSidebar.css"
import "./MobileHome.css"

// DITTO-2802: the Files module (and the document editor behind it) loads
// when the Files panel opens, not with the shell.
const CourseOutlineNav = lazy(
  () => import("@/components/course/CourseOutlineNav")
)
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
 * Chat owns Apps and Agents. Code owns Router history. The account menu
 * keeps Settings reachable on desktop, mobile and the folded rail.
 */
export default function StudioSidebar(props: {
  collapsed?: boolean
  /** Folded on desktop: show the icon rail in place of the panel. */
  rail?: boolean
  mobile?: boolean
  returningToAgents?: boolean
  onLeaveCodeList?: () => void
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
  const activeGraph = useActiveGraphState()
  const isStudent = () => activeGraphIsStudent(activeGraph())
  // A history pop returns to Agents. Opening the sidebar explicitly still
  // exposes the Code task list. Neither path needs to open a different chat.
  const agentsFromCode = () =>
    destination() === "code" && props.returningToAgents
  const showChatHistory = () =>
    agentsFromCode() || shouldShowChatHistory(mainSurface())
  const destination = () => destinationForSurface(mainSurface())
  const filesActive = () => destination() === "files"
  const codeActive = () =>
    !isStudent() && destination() === "code" && !agentsFromCode()
  const navigate = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  const [searchOpen, setSearchOpen] = createSignal(false)
  // The "Agents" heading (screen readers only) heads the list itself, not an
  // app's chats or a history drilled into from it. Leaving a tool page such as
  // Library or To-dos shows this same list (DITTO-5135).
  const onAgentsList = () =>
    mainSurface() !== "temporary" && !codeActive() && !sidebarDrill()
  return (
    <div class="studio-sidebar is-mobile is-mobile-home">
      {/* Phones have no drawer: this is the home screen (option A inbox).
          The space you are in heads it, with Tools and your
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
          <Show when={chrome.shows("notifications")}>
            <MobileHomeBell />
          </Show>
          <Launcher
            mobileHome
            showApps={onAgentsList() && !isStudent()}
            onNavigate={props.onNavigate}
            placement="bottom-end"
          />
          <Loading
            fallback={
              <div class="studio-account-placeholder" aria-hidden="true" />
            }
          >
            <StudioAccount compact onNavigate={props.onNavigate} />
          </Loading>
        </div>
      </header>
      {/* Code lives in the Tools launcher; only a student space keeps the
          Chat/Lessons switch. */}
      <Show
        when={
          isStudent() &&
          (showChatHistory() || filesActive()) &&
          chrome.shows("navigation")
        }
      >
        <WorkspaceModeTabs
          mode={filesActive() ? "lessons" : "chat"}
          mobile
          onSelectChat={() => navigate(() => surfaces.openPrimary("chats"))}
          onSelectLessons={() =>
            navigate(() => surfaces.openFiles({ workspaceId: null }))
          }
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
        {/* Only Code replaces the agents here; over any other page this screen
            is the agents already. */}
        <Show when={codeActive()}>
          <BackToAgents
            onBack={props.onLeaveCodeList}
            onNavigate={props.onNavigate}
          />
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
      </div>
      <Show when={chrome.shows("navigation")}>
        <div class="mobile-home__search-dock">
          <button
            type="button"
            class="mobile-home__search"
            aria-haspopup="dialog"
            aria-expanded={searchOpen() ? "true" : "false"}
            onKeyDown={(event) => {
              // Cancel can return focus here before Enter is released.
              if (
                event.key === "Enter" &&
                event.repeat &&
                !isComposingKey(event)
              )
                event.preventDefault()
            }}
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

/** Home covers the chat bar and its bell, so home needs one of its own. */
function MobileHomeBell() {
  const t = useT()
  const unread = () => unreadNotificationCount()
  return (
    <button
      type="button"
      class="studio-icon-button mobile-home__bell"
      aria-haspopup="dialog"
      aria-expanded={notificationsPopoverOpen() ? "true" : "false"}
      aria-controls="header-notifications-drawer"
      aria-label={
        unread() > 0
          ? t(msg("Notifications, {{count}} unread"), { count: unread() })
          : t(msg("Notifications"))
      }
      onKeyDown={(event) => {
        // Closing with Enter returns focus here before the key is released.
        if (event.key === "Enter" && event.repeat && !isComposingKey(event))
          event.preventDefault()
      }}
      onClick={() => toggleNotificationsPopover()}
    >
      <BrandIcon name="bell" />
      <Show when={unread() > 0}>
        <span class="mobile-home__bell-count" aria-hidden="true">
          {unread() > 99 ? "99+" : unread()}
        </span>
      </Show>
    </button>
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
  const activeGraph = useActiveGraphState()
  const isStudent = () => activeGraphIsStudent(activeGraph())
  const courseShowing = useCourseHomeShowing()
  // Tools open in the slot under the header.
  const [headHost, setHeadHost] = createSignal<HTMLElement>()
  const [accountHost, setAccountHost] = createSignal<HTMLElement>()
  const inlineMenu = createInlineMenus<"tools" | "account">()
  const settingsActive = () => mainSurface() === "settings"
  const destination = () => destinationForSurface(mainSurface())
  const filesActive = () => destination() === "files"
  const studioActive = () => destination() === "studio"
  const codeActive = () => !isStudent() && destination() === "code"
  const agentsActive = () =>
    !settingsActive() && !codeActive() && !studioActive() && !filesActive()
  const panelTitle = () =>
    settingsActive()
      ? t(msg("Settings"))
      : codeActive()
        ? t(msg("Code"))
        : filesActive()
          ? courseShowing()
            ? t(msg("Course"))
            : isStudent()
              ? t(msg("Lessons"))
              : t(msg("Library"))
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
              (agentsActive() || codeActive()) &&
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
            onKeyDown={(event) => {
              // Closing Search can return focus before Enter is released.
              if (
                event.key === "Enter" &&
                event.repeat &&
                !isComposingKey(event)
              )
                event.preventDefault()
            }}
            onClick={() => navigation.openQuickSearch()}
          >
            <BrandIcon name="search" />
          </button>
          <Launcher
            inline={inlineMenu("tools", headHost)}
            onNavigate={props.onNavigate}
          />
        </header>
        {/* Tools open here, above Ditto, and move the pane down. */}
        <div
          ref={[setHeadHost, keepFocusOutside, foldInlineMenu()]}
          class="studio-inline-menu-host"
        />
        <Show
          when={
            isStudent() &&
            (agentsActive() || filesActive()) &&
            destination() !== "friends" &&
            chrome.shows("navigation")
          }
        >
          <WorkspaceModeTabs
            mode={filesActive() ? "lessons" : "chat"}
            onSelectChat={() => navigate(() => surfaces.openPrimary("chats"))}
            onSelectLessons={() =>
              navigate(() => surfaces.openFiles({ workspaceId: null }))
            }
          />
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
        <Show when={!agentsActive() && !settingsActive()}>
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
                <Show
                  when={courseShowing()}
                  fallback={<FilesSidebarDirectory />}
                >
                  <CourseOutlineNav />
                </Show>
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
          {/* The account menu opens here, above the account, and the agents
              give it the room. */}
          <div
            ref={[
              setAccountHost,
              keepFocusOutside,
              foldInlineMenu({ pushUp: true }),
            ]}
            class="studio-inline-menu-host is-above"
          />
          <Show when={chrome.shows("settings") && !isStudent()}>
            <ConnectAppsCard onNavigate={props.onNavigate} />
          </Show>
          <div class="studio-pane-account">
            <Loading
              fallback={
                <div class="studio-account-placeholder" aria-hidden="true" />
              }
            >
              <StudioAccount
                inline={inlineMenu("account", accountHost)}
                onNavigate={props.onNavigate}
              />
            </Loading>
            <DesktopUpdateButton />
          </div>
        </footer>
      </section>
      <Show when={props.collapsed && props.rail}>
        <StudioRail
          student={isStudent()}
          studentKgID={activeGraph().kgID}
          space={
            chrome.shows("workspace") ? (
              <SidebarSpaceSwitcher iconOnly onNavigate={props.onNavigate} />
            ) : undefined
          }
          account={
            <>
              <Loading
                fallback={
                  <div class="studio-account-placeholder" aria-hidden="true" />
                }
              >
                <StudioAccount collapsed onNavigate={props.onNavigate} />
              </Loading>
              <DesktopUpdateButton rail />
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

/** A student space's Chat/Lessons switch. Code is in the Tools launcher. */
function WorkspaceModeTabs(props: {
  mode: "chat" | "lessons"
  mobile?: boolean
  onSelectChat: () => void
  onSelectLessons: () => void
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
        aria-pressed={props.mode === "lessons" ? "true" : "false"}
        data-mode="lessons"
        onClick={() => props.onSelectLessons()}
      >
        <BrandIcon name="docs-folder" size={16} aria-hidden="true" />
        <span>
          <T>Lessons</T>
        </span>
      </button>
    </div>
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
export function StudioAccount(props: {
  collapsed?: boolean
  /** The phone home's header: just the avatar, its menu dropping down. */
  compact?: boolean
  /** Opens the menu inside this element, in the page's flow, as Tools does,
      instead of floating it over the pane. */
  inline?: InlineMenu
  onNavigate?: () => void
}) {
  // Settings stays shut during conversational onboarding (DITTO-2778).
  const chrome = useShellChrome()
  const t = useT()
  const identity = useProfileIdentity()
  const credits = () => {
    const balance = identity.balance()
    return chrome.shows("settings") && balance != null
      ? formatCredits(balance, t)
      : undefined
  }
  const { locale } = useAppLocale()
  const billing = useResourceBilling()
  const plan = () => {
    if (!credits() || billing.query.isPlaceholderData) return undefined
    // queryData also keeps a successful, UID-scoped result on refetch error.
    const current = queryData(billing.query)
    return current?.status === "active" && current.payerScope === "personal"
      ? current
      : undefined
  }
  const planName = () => {
    const current = plan()
    return current && resourcePlanDisplayName(current, t)
  }
  const allowance = () => plan()?.flexibleAllowance
  const weeklyLimit = useWeeklyLimit(plan)
  // Weekly plans are described as usage, never as a credit amount.
  const planUsage = () => {
    const weekly = weeklyLimit()
    if (weekly)
      return weekly.unlimitedActive
        ? t(msg("Weekly limit temporarily lifted"))
        : t(msg("{{percent}} of weekly usage left"), {
            percent: formatWeeklyRemaining(weekly),
          })
    const included = allowance()
    return (
      included &&
      t(msg("{{amount}} plan credits remaining"), {
        amount: formatCreditAmount(included.remaining),
      })
    )
  }
  // The forecast covers the monthly allowance, so it cannot speak for a week.
  const canForecast = () => !!allowance()?.remaining && !weeklyLimit()
  const subtitle = () => {
    const amount = credits()
    if (!amount) return identity.detail()
    const name = planName()
    return name ? [name, amount].join(" · ") : amount
  }
  const surfaces = useSurfaceCoordinator()
  const { user } = useAuth()
  const startFeedbackReport = useStartFeedbackReport()
  useRecordActiveAccountProfile()
  // Controlled so a switch can keep the menu open until the new account is
  // active, then close it.
  const [floatingOpen, setFloatingOpen] = createSignal(false)
  const menuOpen = () => props.inline?.open() ?? floatingOpen()
  const setMenuOpen = (open: boolean) => {
    if (props.inline) props.inline.setOpen(open)
    else setFloatingOpen(open)
  }
  const [avatarFailed, setAvatarFailed] = createSignal(false)
  createEffect(identity.avatarURL, () => {
    setAvatarFailed(false)
  })
  // Closing the menu returns focus to its trigger, which would pull it back
  // out of the composer the report starts in. Only skipped when the report
  // started: a leave guard's prompt, or a cancel, still gets the trigger.
  let focusingComposer = false
  // Share Billing's display-only query. No polling or paid prediction on open.
  const forecast = useQuery(() => ({
    queryKey: ["billingUsageForecast", user()?.uid],
    queryFn: getUsageForecast,
    enabled: menuOpen() && !!user()?.uid && !!credits() && canForecast(),
    retry: false,
    staleTime: 60 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }))
  const outlook = () => {
    const current = plan()
    if (
      !menuOpen() ||
      !credits() ||
      !current ||
      !canForecast() ||
      !forecast.isSuccess ||
      forecast.isPlaceholderData
    )
      return undefined
    return planForecast(
      queryData(forecast),
      current.planName,
      current.periodEnd,
      locale(),
      t
    )
  }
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
        aria-description={
          props.compact || props.collapsed ? undefined : subtitle()
        }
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
          <Show when={subtitle()}>
            <small>{subtitle()}</small>
          </Show>
        </span>
        <BrandIcon name="down" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        class={
          props.compact
            ? "floating-menu portal-scope studio-account-menu is-mobile-home-menu"
            : props.inline
              ? "studio-account-menu studio-inline-menu"
              : "floating-menu portal-scope studio-account-menu"
        }
        {...inlineMenuContent(props.inline)}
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
          // Inside the pane the account's own row is right below.
          hideOnlyAccount={!!props.inline}
        >
          {/* Ditto Desktop: chats made signed out belong to no account. */}
          <Show when={signedOutChatCount() > 0}>
            <DropdownMenuItem
              onSelect={() => go(() => setSignedOutChatsOpen(true))}
            >
              <BrandIcon name="chats" size={16} aria-hidden="true" />
              <span class="studio-account-copy">
                <span>
                  <T>Local chats</T>
                </span>
                <small>
                  <T>Only on this device</T>
                </small>
              </span>
            </DropdownMenuItem>
          </Show>
          <Show when={chrome.shows("settings")}>
            <DropdownMenuItem
              onSelect={() => go(() => surfaces.openSettings("usage"))}
            >
              <Gauge size={16} aria-hidden="true" />
              <span class="studio-account-copy">
                <span class="flex flex-wrap items-center justify-between gap-x-2">
                  <span>{planName() || t(msg("Balance"))}</span>{" "}
                  <span class="text-muted-foreground">
                    {allowance()
                      ? t(msg("{{amount}} top-up"), {
                          amount: formatCreditAmount(identity.balance()),
                        })
                      : credits()}
                  </span>
                </span>
                <Show when={planUsage()}>
                  <small class="studio-plan-forecast">{planUsage()}</small>
                </Show>
                <Show when={outlook()}>
                  <small class="studio-plan-forecast">{outlook()}</small>
                </Show>
              </span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => go(() => surfaces.openSettings("general"))}
            >
              <BrandIcon name="sliders" size={16} aria-hidden="true" />
              <T>Settings</T>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => go(() => surfaces.openSettings("preferences"))}
            >
              <Palette size={16} aria-hidden="true" />
              <T>Appearance</T>
            </DropdownMenuItem>
          </Show>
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
        </SidebarAccountSwitcher>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
