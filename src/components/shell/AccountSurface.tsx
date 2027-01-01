import { PageHeading } from "@/components/shell/PageHeading"
import { queryData } from "@/lib/queryData"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Loading,
  onCleanup,
  onSettled,
  Show,
  snapshot,
} from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { User } from "@/api/getUser"
import {
  getAgentDisplayName,
  useAgentAccountsList,
} from "@/hooks/useAgentAccounts"
import { useRecentArtifactsInfinite } from "@/hooks/useAgentArtifacts"
import { useGoogleStatus } from "@/hooks/useGoogleApps"
import { useGoogleWorkspaceBundle } from "@/components/apps/GoogleWorkspaceBundle"
import {
  describeGoogleWorkspace,
  isGoogleWorkspaceConnected,
} from "@/components/apps/googleWorkspace"
import { AccountProfileEditor } from "@/components/modals/Settings/AccountTabContent"
import { settingsNavTitleForTab } from "@/components/modals/Settings/settingsNav"
import { MobileSettingsSectionOwnerContext } from "@/components/modals/Settings/MobileSettingsSections"
import SettingsPageTabs from "@/components/modals/Settings/SettingsPageTabs"
import StudioSettingsLayout, {
  useStudioSettingsItems,
} from "./StudioSettingsLayout"
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import { BrandIcon } from "@/components/shell/Brand"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { useConnectorConnections } from "@/hooks/useConnectorMessages"
import { chatProviderName } from "@/components/shell/chatContacts"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import { useShellNavigation } from "@/components/shell/ShellNavigationContext"
import { identityInitials } from "@/components/shell/displayIdentity"
import { useAuth } from "@/hooks/useAuth"
import {
  returnFromSettings,
  settingsReturnSurface,
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useHippiusStorage } from "@/hooks/useHippiusStorage"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSlackStatus } from "@/hooks/useSlack"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { userQueryKey, useUser } from "@/hooks/useUser"
import { useQueryCacheRevision } from "@/lib/untrackedQueryData"
import { localeEndonym, msg, useAppLocale, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import type { DittoAccountSession } from "@/lib/firebase"
import { isComposingKey } from "@/lib/isComposingKey"
import { isPayAsYouGoPlan, planTierDisplayName } from "@/lib/planTierNames"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { SiGoogleColor, SiSlackColor } from "@/lib/brand-icons"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { registerSettingsEscapeStep } from "@/lib/settingsEscapeStep"
import { settingsReturnLabel } from "@/lib/settingsReturnLabel"
import { userAvatarSrc } from "@/lib/userAvatar"
import { showDemoHandoff } from "@/simulator/demoHandoff"
import type { JSX } from "@solidjs/web"

// A store trial is a paid plan in its free period: show plan management, not the upsell.
const isPaidSubscriptionStatus = (status: string | null | undefined) =>
  status === "active" || status === "trialing"

// Opening or closing the chooser moves focus before Enter is released.
function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

interface AccountSurfaceProps {
  settingsSurface: JSX.Element
  navigateToAccountLogin?: (path: string) => void
}

export default function AccountSurface(props: AccountSurfaceProps) {
  const t = useT()
  const navigation = useShellNavigation()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const surfaces = useSurfaceCoordinator()
  const settingsItems = useStudioSettingsItems()

  const { user } = useAuth()
  const [accountDetail, setAccountDetail] = createSignal<
    "profile" | "account" | null
  >(null)
  let editProfileButton: HTMLButtonElement | undefined
  let accountSettingsButton: HTMLButtonElement | undefined
  let returnFocusTo: "profile" | "account" | null = null
  createEffect(
    () => [settingsSurfaceTab(), user()?.uid],
    (_, previous) => {
      if (previous === undefined) return
      returnFocusTo = null
      setAccountDetail(null)
    }
  )
  const restoreAccountTriggerFocus = () => {
    const target =
      returnFocusTo === "profile"
        ? editProfileButton
        : returnFocusTo === "account"
          ? accountSettingsButton
          : undefined
    if (!target?.isConnected) return
    target.focus({ preventScroll: true })
    returnFocusTo = null
  }
  const closeAccountDetail = () => {
    returnFocusTo = accountDetail()
    setAccountDetail(null)
  }
  createEffect(accountDetail, (detail) => {
    if (!detail) return
    return registerSettingsEscapeStep(closeAccountDetail)
  })

  return (
    <MobileSettingsSectionOwnerContext value={true}>
      <StudioSettingsLayout
        enabled
        activeTab={settingsSurfaceTab()}
        items={settingsItems()}
        onSelect={(tab) => surfaces.openSettings(tab)}
      >
        <div
          class="mobile-account-settings-owner"
          data-account-detail={accountDetail() ?? "overview"}
        >
          {/* The Account landing names its page like every other Settings
              page (DITTO-2597); the other tabs render the Settings surface,
              which carries its own heading and tab strip. */}
          <Show when={settingsSurfaceTab() === "general" && !accountDetail()}>
            <SettingsPageTabs
              items={settingsItems()}
              activeTab={settingsSurfaceTab()}
              onSelect={(tab) => surfaces.openSettings(tab)}
              showTitle
            />
          </Show>
          <Show
            when={settingsSurfaceTab() === "general" && !accountDetail()}
            fallback={
              <SettingsDetail
                settingsSurface={
                  <Show
                    when={accountDetail() === "profile"}
                    fallback={props.settingsSurface}
                  >
                    <AccountProfileEditor onClose={closeAccountDetail} />
                  </Show>
                }
                onOpenSettingsNavigation={navigation.openSidebar}
                title={
                  accountDetail() === "profile"
                    ? t(msg("Edit profile"))
                    : accountDetail() === "account"
                      ? t(msg("Account settings"))
                      : undefined
                }
                onBack={accountDetail() ? closeAccountDetail : undefined}
                showBackOnMobile={!!accountDetail()}
              />
            }
          >
            <Loading fallback={<SettingsSkeleton />}>
              <AccountLanding
                onReady={restoreAccountTriggerFocus}
                onEditProfile={() => setAccountDetail("profile")}
                onOpenAccountSettings={() => setAccountDetail("account")}
                accountSettingsButtonRef={(element) => {
                  accountSettingsButton = element
                }}
                editProfileButtonRef={(element) => {
                  editProfileButton = element
                }}
                onOpenSettingsNavigation={() => {
                  if (isDesktop()) navigation.openSidebar()
                  else
                    document.getElementById("settings-mobile-section")?.focus()
                }}
                navigateToAccountLogin={
                  props.navigateToAccountLogin ??
                  ((path) => window.location.assign(path))
                }
              />
            </Loading>
          </Show>
        </div>
      </StudioSettingsLayout>
    </MobileSettingsSectionOwnerContext>
  )
}

function SettingsDetail(props: {
  settingsSurface: JSX.Element
  onOpenSettingsNavigation: () => void
  title?: string
  onBack?: () => void
  showBackOnMobile?: boolean
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  // settingsNavTitleForTab returns a msg()-marked source string.
  const title = createMemo(
    () => props.title ?? t(settingsNavTitleForTab(settingsSurfaceTab()))
  )
  const handleBack = (): void => {
    if (props.onBack) {
      props.onBack()
      return
    }
    surfaces.openSettings("general")
  }

  return (
    <section
      class="depth-surface settings-surface"
      aria-label={t(msg("{{title}} settings"), { title: title() })}
      data-main-surface="settings"
    >
      <Show when={props.showBackOnMobile}>
        <header class="depth-header settings-depth-header">
          <button
            type="button"
            class="header-back"
            aria-label={t(msg("Back to account"))}
            onClick={handleBack}
          >
            <BrandIcon name="back" />
            <span class="header-back-label">{t(msg("Account"))}</span>
          </button>
          <PageHeading class="settings-depth-title">{title()}</PageHeading>
          <Show when={isDesktop()}>
            <button
              type="button"
              class="icon-action settings-nav-trigger"
              aria-label={t(msg("Open settings navigation"))}
              onClick={props.onOpenSettingsNavigation}
            >
              <BrandIcon name="sliders" />
            </button>
          </Show>
        </header>
      </Show>
      <div class="settings-detail">
        <Show
          when={settingsSurfaceTab() === "usage"}
          fallback={props.settingsSurface}
        >
          <div class="usage-page">
            <section
              class="usage-settings"
              aria-label={t(msg("Usage settings"))}
            >
              {props.settingsSurface}
            </section>
          </div>
        </Show>
      </div>
    </section>
  )
}

// These helpers return either user data (a display name, an email) or a
// fallback. The fallback is passed in already translated so `t()` is never
// applied to a person's own name, which could collide with a dictionary key.
function profileName(
  profile: User | undefined,
  authName: string | null | undefined,
  fallback: string
): string {
  return (
    [profile?.firstName, profile?.lastName].filter(Boolean).join(" ") ||
    authName ||
    fallback
  )
}

interface ConnectedService {
  id: string
  label: string
  detail: string
  /** A connected chat app's brand key, drawn with its connector logo. */
  logoKey?: string
}

type AccountIdentity = Pick<
  DittoAccountSession,
  "uid" | "email" | "displayName" | "photoURL"
>

function accountLabel(account: AccountIdentity, fallback: string): string {
  return account.displayName?.trim() || account.email || fallback
}

function accountDetail(account: AccountIdentity, fallback: string): string {
  const label = accountLabel(account, fallback)
  const detail = account.email || account.uid
  return detail === label ? "" : detail
}

function accountInitial(account: AccountIdentity, fallback: string): string {
  return accountLabel(account, fallback).charAt(0).toUpperCase() || "D"
}

function ConnectedServiceMark(props: { service: ConnectedService }) {
  return (
    <span class="profile-service-mark" aria-hidden="true">
      <Show
        when={!props.service.logoKey}
        fallback={
          <ConnectorLogo
            decorative
            logoKey={props.service.logoKey}
            size={22}
            class="profile-service-brand-logo"
          />
        }
      >
        <Show
          when={props.service.id === "slack"}
          fallback={
            <Show
              when={props.service.id.startsWith("google")}
              fallback={<BrandIcon name="folder" />}
            >
              <SiGoogleColor class="profile-service-brand-logo" />
            </Show>
          }
        >
          <SiSlackColor class="profile-service-brand-logo" />
        </Show>
      </Show>
    </span>
  )
}

/**
 * Display-language control for the Account page.
 *
 * Shares `useAppLocale()` with the Personalization tab and the login-screen
 * menu, so all three stay in sync off one persisted locale. Each option is
 * labeled with its own endonym and tagged `lang`, so a user who cannot read
 * the active language can still find and pronounce their own.
 */
function AccountLanguageRow() {
  const t = useT()
  const { locale, setLocale, availableLocales } = useAppLocale()
  const labelId = createUniqueId()
  const selectId = createUniqueId()

  const selectLocale = (code: string): void => {
    if (code === locale()) return
    track("language", { action: "change", locale: code, context: "account" })
    setLocale(code)
  }

  return (
    <div class="account-language">
      <label id={labelId} for={selectId}>
        {t(msg("Language"))}
      </label>
      <select
        id={selectId}
        class="account-language-select min-h-11!"
        value={locale()}
        onChange={(event) => selectLocale(event.currentTarget.value)}
      >
        <For each={availableLocales()}>
          {(code) => (
            <option value={code} lang={code} selected={code === locale()}>
              {localeEndonym(code)}
            </option>
          )}
        </For>
      </select>
    </div>
  )
}

function AccountLanding(props: {
  onReady: () => void
  onOpenSettingsNavigation: () => void
  onEditProfile: () => void
  onOpenAccountSettings: () => void
  accountSettingsButtonRef: (element: HTMLButtonElement) => void
  editProfileButtonRef: (element: HTMLButtonElement) => void
  navigateToAccountLogin: (path: string) => void
}) {
  const t = useT()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const {
    user,
    accountSessions,
    activeAccountID,
    addAccount,
    switchAccount,
    signOut,
    signOutAll,
  } = useAuth()
  const surfaces = useSurfaceCoordinator()
  const profile = useUser()
  const resourceBilling = useResourceBilling()
  const storage = useHippiusStorage()
  const google = useGoogleStatus()
  // Same bundle the Manage (Connectors) view reads, so the profile lists every
  // Google service linked there — Composio-backed Gmail, Calendar, Drive, ...
  // — not only the legacy Google Workspace connection (#3200).
  const googleWorkspace = useGoogleWorkspaceBundle()
  const slack = useSlackStatus()
  // The user's own connected chat apps (Telegram, Slack, WhatsApp, ...): the
  // same list Chats and Manage read. The Slack status above is only the
  // workspace bot install, so a user whose apps are all personal connections
  // saw "No connected services" here (ditto-app#2761).
  const chatConnections = useConnectorConnections()
  const agentAccounts = useAgentAccountsList()
  const files = useFilesDirectory()
  // "Shared with you" renders at most four filenames. This used to fan out one
  // request per agent across ~1000 agents, with no `enabled` gate at all, so
  // simply mounting the Account surface issued the whole burst. One request,
  // and only while this surface is actually showing.
  const sharedArtifactsQuery = useRecentArtifactsInfinite({
    pageSize: () => 100,
    enabled: () => surfaces.surface() === "settings",
  })
  // This mount can be deferred by Suspense while Account queries warm up.
  // Wait for its next paint: focusing in the closing microtask races the
  // overview's DOM handoff and the button immediately loses focus again.
  let readyFrame: number | undefined
  onSettled(() => {
    readyFrame = requestAnimationFrame(props.onReady)
  })
  onCleanup(() => {
    if (readyFrame !== undefined) cancelAnimationFrame(readyFrame)
  })
  const accountFallback = (): string => t(msg("Ditto account"))
  // Query resets must not remove the identity rows above an open editor and
  // shift its scroll position. Retain the last profile only for this user.
  const profileRevision = useQueryCacheRevision(() => userQueryKey(user()?.uid))
  const retainedProfile = createMemo<{ uid: string; data: User } | undefined>(
    (previous) => {
      const uid = user()?.uid
      if (!uid) return undefined
      const retained = previous?.uid === uid ? previous : undefined
      if (profile.isPending || profile.isLoading || profile.isError)
        return retained
      void profileRevision()
      const data = queryData(profile)
      return data ? { uid, data: snapshot(data) } : undefined
    }
  )
  const profileData = () => retainedProfile()?.data
  const name = createMemo(() =>
    profileName(profileData(), user()?.displayName, t(msg("Your account")))
  )
  const handle = createMemo(
    () => profileData()?.handle || profileData()?.username || ""
  )
  const avatarURL = createMemo(() =>
    userAvatarSrc(profileData()?.avatarURL, user()?.photoURL)
  )
  const [avatarFailed, setAvatarFailed] = createSignal(false)
  const [accountSwitcherOpen, setAccountSwitcherOpen] = createSignal(false)
  const [switchingAccountID, setSwitchingAccountID] = createSignal<
    string | null
  >(null)
  const [addingAccount, setAddingAccount] = createSignal(false)
  const [accountError, setAccountError] = createSignal("")
  let accountSwitcherTrigger: HTMLButtonElement | undefined
  let firstSwitchTarget: HTMLButtonElement | undefined
  let addAccountTarget: HTMLButtonElement | undefined
  createEffect(avatarURL, () => {
    setAvatarFailed(false)
  })
  const description = createMemo(() => profileData()?.profileDescription || "")
  const profileLinks = createMemo(() => profileData()?.profileLinks ?? [])
  // A Flex, Plus or Pro subscription is the account's real plan; the profile's
  // numeric tier is a legacy field the new plans never rewrite (a Pro bought
  // on a legacy Strong account still reads tier 2, which names "Plus").
  const versionedPlan = () => {
    const snapshot = resourceBilling.snapshot()
    return snapshot?.billingModel === "flexible_credits" &&
      snapshot.status !== "legacy"
      ? snapshot
      : undefined
  }
  const billingResolving = () =>
    !resourceBilling.snapshot() && !resourceBilling.query.isError
  const plan = createMemo(() => {
    if (profile.isError) return t(msg("Plan unavailable"))
    if (billingResolving()) return t(msg("Loading plan…"))
    const versioned = versionedPlan()
    if (versioned) {
      if (isPayAsYouGoPlan(versioned.planKey)) return t(msg("Pay as you go"))
      return versioned.status === "active"
        ? t(msg("{{tier}} · Active"), { tier: versioned.planName })
        : t(msg("{{tier}} · Payment needed"), { tier: versioned.planName })
    }
    const data = profileData()
    if (!data)
      return profile.isPending || profile.isLoading || !user()?.uid
        ? t(msg("Loading plan…"))
        : t(msg("Plan unavailable"))
    const planTier = data.planTier ?? 0
    return isPaidSubscriptionStatus(data.subscriptionStatus) || planTier > 0
      ? t(msg("{{tier}} · Active"), {
          tier: planTierDisplayName(planTier || 1),
        })
      : t(msg("Pay as you go"))
  })
  const storageDetail = createMemo(() => {
    if (storage.isPending || storage.isLoading)
      return t(msg("Loading storage…"))
    if (storage.isError) return t(msg("Storage unavailable"))
    const data = queryData(storage)
    if (!data?.configured) return t(msg("Not connected"))
    if (!data.enabled) return t(msg("Connected · Paused"))
    if (data.credentialState === "reconnect_required")
      return t(msg("Reconnect storage"))
    return data.bucket || t(msg("Connected"))
  })
  const storageState = createMemo(() => {
    if (storage.isPending || storage.isLoading) return "…"
    const data = queryData(storage)
    if (storage.isError || !data?.configured) return t(msg("Off"))
    if (!data.enabled) return t(msg("Paused"))
    if (data.credentialState === "reconnect_required")
      return t(msg("Action needed"))
    return t(msg("Ready"))
  })
  const hasPaidPlan = createMemo(() => {
    if (profile.isError) return false
    if (billingResolving()) return false
    const versioned = versionedPlan()
    if (versioned) return versioned.planKey !== "free"
    return (
      isPaidSubscriptionStatus(profileData()?.subscriptionStatus) ||
      (profileData()?.planTier ?? 0) > 0
    )
  })
  const connectedServices = createMemo<ConnectedService[]>(() => {
    const services: ConnectedService[] = []
    const slackData = queryData(slack)
    const googleData = queryData(google)
    const storageData = queryData(storage)

    if (!(slack.isPending || slack.isLoading) && slackData?.connected) {
      const installs = slackData.installs ?? []
      services.push({
        id: "slack",
        // Slack is a brand name and stays untranslated.
        label: "Slack",
        detail:
          installs.length === 1
            ? installs[0].teamName || t(msg("1 workspace"))
            : t(msg("{{count}} workspaces"), { count: installs.length }),
      })
    }

    for (const connection of queryData(chatConnections) ?? []) {
      if (connection.status === "disconnected") continue
      const needsAttention =
        connection.status === "error" || connection.needsReconnect === true
      // Named as its Chats row is; brand names stay untranslated.
      const appName =
        chatProviderName(connection.provider) ??
        (connection.name || connection.provider)
      services.push({
        id: `chat:${connection.id}`,
        // The user's own Slack account, told apart from the workspace bot
        // install listed above under plain "Slack".
        label:
          connection.provider === "slack"
            ? t(msg("{{app}} (personal)"), { app: appName })
            : appName,
        detail: needsAttention
          ? t(msg("Needs attention"))
          : connection.status === "pending"
            ? t(msg("Connecting"))
            : connection.displayName || t(msg("Connected")),
        logoKey: connection.logoKey || connection.provider,
      })
    }

    // One entry, named and described as in Manage, however Google is connected.
    const workspaceConnected =
      !googleWorkspace.isPending() &&
      !googleWorkspace.isError() &&
      isGoogleWorkspaceConnected(googleWorkspace.summary())
    const firstConnected =
      !(google.isPending || google.isLoading) && !!googleData?.isConnected
    if (workspaceConnected || firstConnected) {
      const accountCount = googleData?.accounts.length ?? 0
      services.push({
        id: "google",
        label: "Google",
        detail: workspaceConnected
          ? describeGoogleWorkspace(googleWorkspace.summary(), t, {
              firstAccounts: googleData?.accounts.map(({ email }) => email),
            })
          : accountCount === 1
            ? t(msg("1 account"))
            : t(msg("{{count}} accounts"), { count: accountCount }),
      })
    }

    if (
      !(storage.isPending || storage.isLoading || storage.isError) &&
      storageData?.configured
    ) {
      services.push({
        id: "storage",
        label: "DittoStorage",
        detail: storageData.enabled
          ? storageData.bucket || t(msg("Connected"))
          : t(msg("Paused")),
      })
    }

    return services
  })
  const connectedAgents = createMemo(() => {
    if (agentAccounts.isPending || agentAccounts.isLoading) return []
    return (queryData(agentAccounts)?.agents ?? []).filter(
      (agent) => agent.status !== "revoked"
    )
  })
  const sharedArtifacts = createMemo<AgentArtifact[]>(() => {
    if (
      sharedArtifactsQuery.isPending ||
      sharedArtifactsQuery.isLoading ||
      !user()?.uid
    ) {
      return []
    }
    return (queryData(sharedArtifactsQuery)?.pages ?? [])
      .flatMap((page) => page.items)
      .filter(
        (artifact) => !!artifact.userId && artifact.userId !== user()?.uid
      )
      .slice(0, 4)
  })
  const returnLabel = createMemo(() =>
    t(settingsReturnLabel(settingsReturnSurface()))
  )
  const activeAccount = createMemo<AccountIdentity | undefined>(() => {
    const savedAccount = accountSessions().find(
      (account) => account.id === activeAccountID()
    )
    if (savedAccount) return savedAccount

    const activeUser = user()
    if (!activeUser) return undefined
    return {
      uid: activeUser.uid,
      email: activeUser.email,
      displayName: activeUser.displayName,
      photoURL: activeUser.photoURL,
    }
  })
  const accountChangePending = () =>
    switchingAccountID() !== null || addingAccount()

  const changeAccount = async (accountID: string): Promise<void> => {
    if (accountChangePending() || accountID === activeAccountID()) {
      return
    }

    if (
      deferSurfaceLeave(() => {
        void changeAccount(accountID)
      })
    )
      return
    setAccountError("")
    setSwitchingAccountID(accountID)
    try {
      await switchAccount(accountID)
      closeAccountSwitcher()
    } catch (error) {
      console.error("Unable to switch Ditto accounts:", error)
      setAccountError(t(msg("Couldn’t switch accounts. Please try again.")))
    } finally {
      setSwitchingAccountID(null)
    }
  }

  const useAnotherAccount = async (): Promise<void> => {
    if (accountChangePending()) return
    // The demo has one account and no sign-in page; leaving for /login would
    // drop the visitor out of the demo.
    if (import.meta.env.VITE_SIMULATOR) {
      closeAccountSwitcher()
      showDemoHandoff()
      return
    }

    setAccountError("")
    setAddingAccount(true)
    try {
      const returnPath = `${window.location.pathname}${window.location.search}${window.location.hash}`
      await addAccount()
      props.navigateToAccountLogin(
        `/login?redirect=${encodeURIComponent(returnPath)}`
      )
    } catch (error) {
      console.error("Unable to add a Ditto account:", error)
      setAccountError(t(msg("Couldn’t start sign-in. Please try again.")))
      setAddingAccount(false)
    }
  }

  const closeAccountSwitcher = (): void => {
    setAccountSwitcherOpen(false)
    queueMicrotask(() => accountSwitcherTrigger?.focus())
  }

  const toggleAccountSwitcher = (): void => {
    if (accountSwitcherOpen()) {
      closeAccountSwitcher()
      return
    }

    firstSwitchTarget = undefined
    addAccountTarget = undefined
    setAccountError("")
    setAccountSwitcherOpen(true)
    queueMicrotask(() => (firstSwitchTarget ?? addAccountTarget)?.focus())
  }

  const handleAccountSwitcherKeyDown = (event: KeyboardEvent): void => {
    preventRepeatedEnter(event)
    if (event.key === "Escape") {
      event.preventDefault()
      closeAccountSwitcher()
      return
    }

    if (event.key === "Tab") {
      setAccountSwitcherOpen(false)
      return
    }

    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      return
    }

    const menu = event.currentTarget
    if (!(menu instanceof HTMLDivElement)) return

    const menuItems: HTMLButtonElement[] = Array.from(
      menu.querySelectorAll<HTMLButtonElement>(
        "[role='menuitem']:not(:disabled)"
      )
    )
    if (menuItems.length === 0) return

    event.preventDefault()
    const currentIndex = menuItems.indexOf(
      document.activeElement as HTMLButtonElement
    )
    let nextIndex = currentIndex
    if (event.key === "Home") nextIndex = 0
    if (event.key === "End") nextIndex = menuItems.length - 1
    if (event.key === "ArrowDown") {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % menuItems.length
    }
    if (event.key === "ArrowUp") {
      nextIndex =
        currentIndex < 0
          ? menuItems.length - 1
          : (currentIndex - 1 + menuItems.length) % menuItems.length
    }
    menuItems[nextIndex]?.focus()
  }

  const openSettingsTab = (tab: SettingsSurfaceTab): void => {
    surfaces.openSettings(tab)
  }

  return (
    <section class="depth-surface account-surface" data-main-surface="account">
      <header class="depth-header">
        <button
          type="button"
          class="header-back"
          aria-label={t(msg("Back to {{surface}}"), { surface: returnLabel() })}
          onClick={returnFromSettings}
        >
          <BrandIcon name="back" />
          <span class="header-back-label">{returnLabel()}</span>
        </button>
        <Show when={isDesktop()}>
          <button
            type="button"
            class="icon-action settings-nav-trigger"
            aria-label={t(msg("Open settings navigation"))}
            onClick={props.onOpenSettingsNavigation}
          >
            <BrandIcon name="sliders" />
          </button>
        </Show>
      </header>

      <div class="depth-scroll account-scroll">
        <section class="profile-card" aria-labelledby="v2-profile-name">
          <div class="profile-cover" aria-hidden="true" />
          <div class="profile-identity">
            <span class="profile-avatar">
              <Show
                when={avatarURL() && !avatarFailed()}
                fallback={identityInitials(name() || user()?.email, "D")}
              >
                <img
                  src={avatarURL()}
                  alt=""
                  onError={() => setAvatarFailed(true)}
                />
              </Show>
            </span>
            <div class="profile-heading-row">
              <h2 id="v2-profile-name">{name()}</h2>
              <Show when={activeAccount()}>
                {(account) => (
                  <button
                    ref={(element) => {
                      accountSwitcherTrigger = element
                    }}
                    type="button"
                    class="account-switcher-trigger"
                    aria-label={t(
                      msg("Switch account. Current account: {{account}}"),
                      { account: accountLabel(account(), accountFallback()) }
                    )}
                    aria-haspopup="menu"
                    aria-expanded={accountSwitcherOpen() ? "true" : "false"}
                    aria-controls="account-switcher"
                    onKeyDown={preventRepeatedEnter}
                    onClick={toggleAccountSwitcher}
                  >
                    {/* An address is only worth showing when it tells saved
                        accounts apart; otherwise it just puts the user's
                        email on screen (DITTO-1795). */}
                    <span>
                      {accountSessions().length > 1
                        ? account().email ||
                          accountLabel(account(), accountFallback())
                        : t(msg("Switch account"))}
                    </span>
                    <BrandIcon
                      name="down"
                      class={accountSwitcherOpen() ? "is-open" : ""}
                    />
                  </button>
                )}
              </Show>
            </div>
            <Show when={handle()}>
              <p class="profile-handle [overflow-wrap:anywhere]">@{handle()}</p>
            </Show>
            <Show when={description()}>
              <p class="profile-description">{description()}</p>
            </Show>

            <Show when={profileLinks().length > 0}>
              <div class="profile-links" aria-label={t(msg("Profile links"))}>
                <For each={profileLinks()}>
                  {(link) => (
                    <a href={link.url} target="_blank" rel="noreferrer">
                      {link.title}
                    </a>
                  )}
                </For>
              </div>
            </Show>

            <Show when={accountSwitcherOpen()}>
              <div class="account-switcher">
                <div
                  id="account-switcher"
                  class="account-switcher-list"
                  role="menu"
                  aria-label={t(msg("Signed in accounts"))}
                  onKeyDown={handleAccountSwitcherKeyDown}
                >
                  <For each={accountSessions()}>
                    {(account) => {
                      const isActive = () => account.id === activeAccountID()
                      const detail = () =>
                        accountDetail(account, accountFallback())
                      return (
                        <button
                          ref={(element) => {
                            if (!isActive() && !firstSwitchTarget) {
                              firstSwitchTarget = element
                            }
                          }}
                          type="button"
                          role="menuitem"
                          class={[
                            "account-switcher-row",
                            { "is-active": isActive() },
                          ]}
                          aria-label={
                            isActive()
                              ? t(msg("Current account: {{account}}"), {
                                  account: accountLabel(
                                    account,
                                    accountFallback()
                                  ),
                                })
                              : t(msg("Switch to {{account}}, {{detail}}"), {
                                  account: accountLabel(
                                    account,
                                    accountFallback()
                                  ),
                                  detail: account.email || account.uid,
                                })
                          }
                          aria-current={isActive() ? "true" : undefined}
                          aria-busy={
                            switchingAccountID() === account.id
                              ? "true"
                              : undefined
                          }
                          disabled={accountChangePending() || isActive()}
                          onClick={() => void changeAccount(account.id)}
                        >
                          <span
                            class="account-switcher-avatar"
                            aria-hidden="true"
                          >
                            <Show
                              when={userAvatarSrc(account.photoURL)}
                              fallback={accountInitial(
                                account,
                                accountFallback()
                              )}
                            >
                              {(photoURL) => <img src={photoURL()} alt="" />}
                            </Show>
                          </span>
                          <span class="account-switcher-copy">
                            <strong>
                              {accountLabel(account, accountFallback())}
                            </strong>
                            <Show when={detail()}>
                              {(value) => <small>{value()}</small>}
                            </Show>
                          </span>
                          <span class="account-switcher-state">
                            {switchingAccountID() === account.id
                              ? t(msg("Switching…"))
                              : isActive()
                                ? t(msg("Current"))
                                : t(msg("Switch"))}
                          </span>
                        </button>
                      )
                    }}
                  </For>

                  <button
                    ref={(element) => {
                      addAccountTarget = element
                    }}
                    type="button"
                    role="menuitem"
                    class="account-switcher-add"
                    aria-busy={addingAccount() ? "true" : undefined}
                    disabled={accountChangePending()}
                    onClick={() => void useAnotherAccount()}
                  >
                    <BrandIcon name="plus" />
                    <span>
                      {addingAccount()
                        ? t(msg("Opening sign-in…"))
                        : t(msg("Add another account"))}
                    </span>
                  </button>
                </div>
              </div>
            </Show>
            {/* The switch can fail after the chooser was dismissed. */}
            <Show when={accountError()}>
              <div class="account-switcher">
                <p class="account-switcher-error" role="alert">
                  {accountError()}
                </p>
              </div>
            </Show>
          </div>
        </section>

        <Loading fallback={<SettingsSkeleton />}>
          <AccountProfileEditor embedded />
        </Loading>

        <section
          class="profile-section"
          aria-labelledby="v2-connected-services"
        >
          <header class="profile-section-heading">
            <h2 id="v2-connected-services">{t(msg("Connected services"))}</h2>
            <button type="button" onClick={() => openSettingsTab("apps")}>
              {t(msg("Manage"))}
            </button>
          </header>
          <Show
            when={connectedServices().length > 0}
            fallback={
              <p class="profile-section-empty">
                {t(msg("No connected services."))}
              </p>
            }
          >
            <div class="profile-service-list">
              <For each={connectedServices()}>
                {(service) => (
                  <button
                    type="button"
                    class="profile-service-row"
                    onClick={() => openSettingsTab("apps")}
                  >
                    <ConnectedServiceMark service={service} />
                    <span class="person-copy">
                      <strong>{service.label}</strong>
                      <small>{service.detail}</small>
                    </span>
                    <BrandIcon name="forward" />
                  </button>
                )}
              </For>
            </div>
          </Show>
        </section>

        <Show when={connectedAgents().length > 0}>
          <section
            class="profile-section"
            aria-labelledby="v2-connected-agents"
          >
            <header class="profile-section-heading">
              <h2 id="v2-connected-agents">{t(msg("Connected agents"))}</h2>
              <button type="button" onClick={() => openSettingsTab("agents")}>
                {t(msg("Manage"))}
              </button>
            </header>
            <div class="profile-service-list">
              <For each={connectedAgents()}>
                {(agent) => (
                  <button
                    type="button"
                    class="profile-service-row"
                    onClick={() => openSettingsTab("agents")}
                  >
                    <span class="profile-service-mark" aria-hidden="true">
                      {identityInitials(getAgentDisplayName(agent), "D")}
                    </span>
                    <span class="person-copy">
                      <strong>{getAgentDisplayName(agent)}</strong>
                      <small>{agent.status}</small>
                    </span>
                    <BrandIcon name="forward" />
                  </button>
                )}
              </For>
            </div>
          </section>
        </Show>

        <Show when={sharedArtifacts().length > 0}>
          <section class="profile-section" aria-labelledby="v2-shared-objects">
            <header class="profile-section-heading">
              <h2 id="v2-shared-objects">{t(msg("Shared with you"))}</h2>
              <button
                type="button"
                onClick={() => {
                  files.selectSourceFilter("shared-with-me")
                  surfaces.openFiles({ workspaceId: null })
                }}
              >
                {t(msg("View all"))}
              </button>
            </header>
            <div class="profile-shared-grid">
              <For each={sharedArtifacts()}>
                {(artifact) => (
                  <button
                    type="button"
                    class="profile-shared-object"
                    onClick={() => files.openArtifact(artifact)}
                  >
                    <BrandIcon name="doc" />
                    <span>
                      {artifact.title ||
                        artifact.originalFilename ||
                        artifact.path}
                    </span>
                  </button>
                )}
              </For>
            </div>
          </section>
        </Show>

        <button
          type="button"
          class="account-plan"
          onClick={() => openSettingsTab("storage")}
        >
          <span class="person-copy">
            <strong>DittoStorage</strong>
            <small>{storageDetail()}</small>
          </span>
          <span class="inline-flex items-center gap-2">
            {storageState()}
            <BrandIcon name="forward" />
          </span>
        </button>

        <button
          type="button"
          class="account-plan"
          onClick={() => openSettingsTab("usage")}
        >
          <span class="person-copy">
            <strong>
              {profile.isError || !profileData()
                ? t(msg("Plan"))
                : hasPaidPlan()
                  ? t(msg("Manage plan"))
                  : t(msg("Plans and billing"))}
            </strong>
            <Show when={!profile.isError && profileData()}>
              <small>
                {hasPaidPlan()
                  ? plan()
                  : t(msg("Compare Pay as you go, Plus and Pro"))}
              </small>
            </Show>
          </span>
          <span class="inline-flex items-center gap-2">
            {profile.isError || !profileData() || billingResolving()
              ? plan()
              : hasPaidPlan()
                ? t(msg("Active"))
                : t(msg("Plans"))}
            <BrandIcon name="forward" />
          </span>
        </button>

        <div class="account-links">
          <button
            ref={props.accountSettingsButtonRef}
            type="button"
            onClick={props.onOpenAccountSettings}
          >
            <span>{t(msg("Account settings"))}</span>
            <BrandIcon name="forward" />
          </button>
          <AccountLanguageRow />
          <button type="button" onClick={() => void signOut().catch(() => {})}>
            <span>{t(msg("Log out"))}</span>
            <BrandIcon name="forward" />
          </button>
          <button
            type="button"
            onClick={() => void signOutAll().catch(() => {})}
          >
            <span>{t(msg("Sign out of all accounts"))}</span>
            <BrandIcon name="forward" />
          </button>
          {/* Merging or deleting the account lives with the account
              (DITTO-2597, DITTO-2670). */}
          <button
            type="button"
            class="account-link-danger"
            onClick={() => openSettingsTab("danger")}
          >
            <span>{t(msg("Merge or delete account"))}</span>
            <BrandIcon name="forward" />
          </button>
        </div>
      </div>
    </section>
  )
}
