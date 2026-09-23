import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  on,
  onCleanup,
  onMount,
  Show,
  Suspense,
  untrack,
} from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  getAgentDisplayName,
  useAgentAccountsList,
} from "@/hooks/useAgentAccounts"
import { useRecentArtifactsInfinite } from "@/hooks/useAgentArtifacts"
import { useGoogleStatus } from "@/hooks/useGoogleApps"
import { AccountProfileEditor } from "@/components/modals/Settings/AccountTabContent"
import { settingsNavTitleForTab } from "@/components/modals/Settings/settingsNav"
import { MobileSettingsSectionOwnerContext } from "@/components/modals/Settings/MobileSettingsSections"
import V2StudioSettingsLayout, {
  useStudioSettingsItems,
} from "./V2StudioSettingsLayout"
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import { V2Icon } from "@/components/v2/V2Brand"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import { useV2ShellNavigation } from "@/components/v2/V2ShellNavigationContext"
import { v2Initials } from "@/components/v2/v2DisplayIdentity"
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
import { useUser } from "@/hooks/useUser"
import { localeEndonym, msg, useAppLocale, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { formatDollarBalance } from "@/lib/billingFormat"
import type { DittoAccountSession } from "@/lib/firebase"
import { planTierDisplayName } from "@/lib/planTierNames"
import { SiGoogleColor, SiSlackColor } from "@/lib/brand-icons"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { userAvatarSrc } from "@/lib/userAvatar"

interface V2AccountSurfaceProps {
  settingsSurface: JSX.Element
  navigateToAccountLogin?: (path: string) => void
}

export default function V2AccountSurface(props: V2AccountSurfaceProps) {
  const t = useT()
  const navigation = useV2ShellNavigation()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const surfaces = useSurfaceCoordinator()
  const settingsItems = useStudioSettingsItems(() => "settings")

  const { user } = useAuth()
  const [accountDetail, setAccountDetail] = createSignal<
    "profile" | "account" | null
  >(null)
  let editProfileButton: HTMLButtonElement | undefined
  let accountSettingsButton: HTMLButtonElement | undefined
  let returnFocusTo: "profile" | "account" | null = null
  createEffect(
    on(
      [settingsSurfaceTab, () => user()?.uid],
      () => {
        returnFocusTo = null
        setAccountDetail(null)
      },
      { defer: true }
    )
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

  return (
    <MobileSettingsSectionOwnerContext.Provider value={true}>
      <V2StudioSettingsLayout
        enabled
        space="settings"
        activeTab={settingsSurfaceTab()}
        items={settingsItems()}
        onSelect={(tab) => surfaces.openSettings(tab)}
      >
        <div
          class="v2-mobile-account-settings-owner"
          data-account-detail={accountDetail() ?? "overview"}
        >
          <Show
            when={settingsSurfaceTab() === "general" && !accountDetail()}
            fallback={
              <V2SettingsDetail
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
            <Suspense fallback={<SettingsSkeleton />}>
              <V2AccountLanding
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
            </Suspense>
          </Show>
        </div>
      </V2StudioSettingsLayout>
    </MobileSettingsSectionOwnerContext.Provider>
  )
}

function V2SettingsDetail(props: {
  settingsSurface: JSX.Element
  onOpenSettingsNavigation: () => void
  title?: string
  onBack?: () => void
  showBackOnMobile?: boolean
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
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
      class="v2-depth-surface v2-settings-surface"
      aria-label={t(msg("{{title}} settings"), { title: title() })}
      data-main-surface="settings"
    >
      <Show when={isDesktop() || props.showBackOnMobile}>
        <header class="v2-depth-header v2-settings-depth-header">
          <button
            type="button"
            class="v2-header-back"
            aria-label={t(msg("Back to Account"))}
            onClick={handleBack}
          >
            <V2Icon name="back" />
            <span class="v2-header-back-label">{t(msg("Account"))}</span>
          </button>
          <h1 class="v2-settings-depth-title">{title()}</h1>
          <Show when={isDesktop()}>
            <button
              type="button"
              class="v2-icon-action v2-settings-nav-trigger"
              aria-label={t(msg("Open settings navigation"))}
              onClick={props.onOpenSettingsNavigation}
            >
              <V2Icon name="sliders" />
            </button>
          </Show>
        </header>
      </Show>
      <div class="v2-settings-detail">
        <Show
          when={settingsSurfaceTab() === "usage"}
          fallback={props.settingsSurface}
        >
          <V2UsageOverview settingsSurface={props.settingsSurface} />
        </Show>
      </div>
    </section>
  )
}

function V2UsageOverview(props: { settingsSurface: JSX.Element }) {
  const t = useT()
  const profile = useUser()
  const storage = useHippiusStorage()
  // These `.data` reads are UNTRACKED on purpose; reactivity comes from
  // `dataUpdatedAt`, a plain store prop. An `isPending` guard alone is not
  // enough here (see AGENTS.md): with data already present the guard passes and
  // a *tracked* read goes through the solid-query resource's `read()`, which
  // registers this memo with the nearest <Suspense>. That boundary is the one
  // ChatFeed puts around the whole Account surface, so every later refetch of
  // `user` or the storage query — `refetchUsage()` does exactly this — left its
  // promise unresolved for a microtask, flipped the boundary to
  // <SettingsSkeleton/>, and tore down the entire Settings panel behind this
  // overview, losing scroll position, focus and any half-typed key.
  const balance = createMemo(() => {
    if (profile.isPending || profile.isLoading) return "—"
    void profile.dataUpdatedAt
    return formatDollarBalance(untrack(() => profile.data)?.balance)
  })
  const storageState = createMemo(() => {
    if (storage.isPending || storage.isLoading) return "loading"
    if (storage.isError) return "error"
    void storage.dataUpdatedAt
    const data = untrack(() => storage.data)
    if (!data?.configured) return "off"
    if (!data.enabled) return "paused"
    if (data.credentialState === "reconnect_required") return "reconnect"
    return "connected"
  })
  const storageLabel = createMemo(() => {
    switch (storageState()) {
      case "loading":
        return t(msg("Loading…"))
      case "error":
        return t(msg("Unavailable"))
      case "off":
        return t(msg("Not connected"))
      case "reconnect":
        return t(msg("Reconnect required"))
      case "paused":
        return t(msg("Connected · Paused"))
      case "connected":
        // A bucket name is user data, never a translatable string. Untracked
        // for the same reason as `storageState` above.
        return untrack(() => storage.data)?.bucket || t(msg("Connected"))
    }
  })
  return (
    <div class="v2-usage-page">
      <section class="v2-usage-overview" aria-labelledby="v2-usage-title">
        <header>
          <div>
            <p>{t(msg("Account"))}</p>
            <h2 id="v2-usage-title">{t(msg("Usage overview"))}</h2>
          </div>
          <span>{t(msg("Live account state"))}</span>
        </header>

        <article class="v2-usage-summary-row">
          <div class="v2-usage-card-heading">
            <span>
              <strong>{t(msg("Inference"))}</strong>
              <small>{t(msg("Ditto-managed model balance"))}</small>
            </span>
            <b>{balance()}</b>
          </div>
          <p>{t(msg("Detailed usage history isn’t available yet."))}</p>
        </article>

        <article class="v2-usage-summary-row">
          <div class="v2-usage-card-heading">
            <span>
              <strong>{t(msg("Storage"))}</strong>
              <small>{t(msg("Private DittoStorage connection"))}</small>
            </span>
            <b>{storageLabel()}</b>
          </div>
          <p>
            {t(msg("Storage totals aren’t available for this connection yet."))}
          </p>
        </article>
      </section>

      <section class="v2-usage-settings" aria-label={t(msg("Usage settings"))}>
        {props.settingsSurface}
      </section>
    </div>
  )
}

// These helpers return either user data (a display name, an email) or a
// fallback. The fallback is passed in already translated so `t()` is never
// applied to a person's own name, which could collide with a dictionary key.
function profileName(
  profile: ReturnType<typeof useUser>,
  authName: string | null | undefined,
  fallback: string
): string {
  if (profile.isPending || profile.isLoading) return authName || fallback
  return (
    [profile.data?.firstName, profile.data?.lastName]
      .filter(Boolean)
      .join(" ") ||
    authName ||
    fallback
  )
}

interface ConnectedService {
  id: string
  label: string
  detail: string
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
    <span class="v2-profile-service-mark" aria-hidden="true">
      <Show
        when={props.service.id === "slack"}
        fallback={
          <Show
            when={props.service.id === "google"}
            fallback={<V2Icon name="folder" />}
          >
            <SiGoogleColor class="v2-profile-service-brand-logo" />
          </Show>
        }
      >
        <SiSlackColor class="v2-profile-service-brand-logo" />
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
function V2AccountLanguageRow() {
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
    <div class="v2-account-language">
      <label id={labelId} for={selectId}>
        {t(msg("Language"))}
      </label>
      <select
        id={selectId}
        class="v2-account-language-select"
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

function V2AccountLanding(props: {
  onReady: () => void
  onOpenSettingsNavigation: () => void
  onEditProfile: () => void
  onOpenAccountSettings: () => void
  accountSettingsButtonRef: (element: HTMLButtonElement) => void
  editProfileButtonRef: (element: HTMLButtonElement) => void
  navigateToAccountLogin: (path: string) => void
}) {
  const t = useT()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const {
    user,
    accountSessions,
    activeAccountID,
    addAccount,
    switchAccount,
    signOut,
  } = useAuth()
  const surfaces = useSurfaceCoordinator()
  const profile = useUser()
  const storage = useHippiusStorage()
  const google = useGoogleStatus()
  const slack = useSlackStatus()
  const agentAccounts = useAgentAccountsList()
  const files = useV2FilesDirectory()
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
  onMount(() => {
    readyFrame = requestAnimationFrame(props.onReady)
  })
  onCleanup(() => {
    if (readyFrame !== undefined) cancelAnimationFrame(readyFrame)
  })
  const accountFallback = (): string => t(msg("Ditto account"))
  const name = createMemo(() =>
    profileName(profile, user()?.displayName, t(msg("Your account")))
  )
  const handle = createMemo(() =>
    profile.isPending || profile.isLoading
      ? ""
      : profile.data?.handle || profile.data?.username || ""
  )
  const avatarURL = createMemo(() => {
    if (profile.isPending || profile.isLoading)
      return userAvatarSrc(user()?.photoURL)
    return userAvatarSrc(profile.data?.avatarURL, user()?.photoURL)
  })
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
  createEffect(on(avatarURL, () => setAvatarFailed(false)))
  const description = createMemo(() => {
    if (profile.isPending || profile.isLoading) return ""
    return profile.data?.profileDescription || ""
  })
  const profileLinks = createMemo(() => {
    if (profile.isPending || profile.isLoading) return []
    return profile.data?.profileLinks ?? []
  })
  const plan = createMemo(() => {
    if (profile.isPending || profile.isLoading) return t(msg("Loading plan…"))
    const planTier = profile.data?.planTier ?? 0
    return profile.data?.subscriptionStatus === "active" || planTier > 0
      ? t(msg("{{tier}} · Active"), {
          tier: planTierDisplayName(planTier || 1),
        })
      : t(msg("Free plan"))
  })
  const storageDetail = createMemo(() => {
    if (storage.isPending || storage.isLoading)
      return t(msg("Loading storage…"))
    if (storage.isError) return t(msg("Storage unavailable"))
    if (!storage.data?.configured) return t(msg("Not connected"))
    if (!storage.data.enabled) return t(msg("Connected · Paused"))
    if (storage.data.credentialState === "reconnect_required")
      return t(msg("Reconnect storage"))
    return storage.data.bucket || t(msg("Connected"))
  })
  const storageState = createMemo(() => {
    if (storage.isPending || storage.isLoading) return "…"
    if (storage.isError || !storage.data?.configured) return t(msg("Off"))
    if (!storage.data.enabled) return t(msg("Paused"))
    if (storage.data.credentialState === "reconnect_required")
      return t(msg("Action needed"))
    return t(msg("Ready"))
  })
  const hasPaidPlan = createMemo(() => {
    if (profile.isPending || profile.isLoading) return false
    return (
      profile.data?.subscriptionStatus === "active" ||
      (profile.data?.planTier ?? 0) > 0
    )
  })
  const connectedServices = createMemo<ConnectedService[]>(() => {
    const services: ConnectedService[] = []

    if (!(slack.isPending || slack.isLoading) && slack.data?.connected) {
      const installs = slack.data.installs ?? []
      services.push({
        id: "slack",
        // Slack and Google are brand names and stay untranslated.
        label: "Slack",
        detail:
          installs.length === 1
            ? installs[0].teamName || t(msg("1 workspace"))
            : t(msg("{{count}} workspaces"), { count: installs.length }),
      })
    }

    if (!(google.isPending || google.isLoading) && google.data?.isConnected) {
      const accountCount = google.data.accounts.length
      services.push({
        id: "google",
        label: "Google",
        detail:
          accountCount === 1
            ? t(msg("1 account"))
            : t(msg("{{count}} accounts"), { count: accountCount }),
      })
    }

    if (
      !(storage.isPending || storage.isLoading || storage.isError) &&
      storage.data?.configured
    ) {
      services.push({
        id: "storage",
        label: "DittoStorage",
        detail: storage.data.enabled
          ? storage.data.bucket || t(msg("Connected"))
          : t(msg("Paused")),
      })
    }

    return services
  })
  const connectedAgents = createMemo(() => {
    if (agentAccounts.isPending || agentAccounts.isLoading) return []
    return (agentAccounts.data?.agents ?? []).filter(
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
    return (sharedArtifactsQuery.data?.pages ?? [])
      .flatMap((page) => page.items)
      .filter(
        (artifact) => !!artifact.userId && artifact.userId !== user()?.uid
      )
      .slice(0, 4)
  })
  const returnLabel = createMemo(() => {
    switch (settingsReturnSurface()) {
      case "ai":
        return t(msg("Agents & AI"))
      case "connections":
        return t(msg("Connections"))
      case "archived":
        return t(msg("Archived chats"))
      case "friends":
        return t(msg("Friends"))
      case "files":
      case "memories":
        return t(msg("Files"))
      case "temporary":
        return t(msg("Temporary chat"))
      case "agent-tasks":
        return t(msg("Tasks"))
      default:
        return t(msg("Chats"))
    }
  })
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
    <section
      class="v2-depth-surface v2-account-surface"
      data-main-surface="account"
    >
      <header class="v2-depth-header">
        <button
          type="button"
          class="v2-header-back"
          aria-label={t(msg("Back to {{surface}}"), { surface: returnLabel() })}
          onClick={returnFromSettings}
        >
          <V2Icon name="back" />
          <span class="v2-header-back-label">{returnLabel()}</span>
        </button>
        <Show when={isDesktop()}>
          <button
            type="button"
            class="v2-icon-action v2-settings-nav-trigger"
            aria-label={t(msg("Open settings navigation"))}
            onClick={props.onOpenSettingsNavigation}
          >
            <V2Icon name="sliders" />
          </button>
        </Show>
      </header>

      <div class="v2-depth-scroll v2-account-scroll">
        <section class="v2-profile-card" aria-labelledby="v2-profile-name">
          <div class="v2-profile-cover" aria-hidden="true" />
          <div class="v2-profile-identity">
            <span class="v2-profile-avatar">
              <Show
                when={avatarURL() && !avatarFailed()}
                fallback={v2Initials(name() || user()?.email, "D")}
              >
                <img
                  src={avatarURL()}
                  alt=""
                  onError={() => setAvatarFailed(true)}
                />
              </Show>
            </span>
            <div class="v2-profile-heading-row">
              <h1 id="v2-profile-name">{name()}</h1>
              <Show when={activeAccount()}>
                {(account) => (
                  <button
                    ref={(element) => {
                      accountSwitcherTrigger = element
                    }}
                    type="button"
                    class="v2-account-switcher-trigger"
                    aria-label={t(
                      msg("Switch account. Current account: {{account}}"),
                      { account: accountLabel(account(), accountFallback()) }
                    )}
                    aria-haspopup="menu"
                    aria-expanded={accountSwitcherOpen()}
                    aria-controls="v2-account-switcher"
                    onClick={toggleAccountSwitcher}
                  >
                    <span>
                      {account().email ||
                        accountLabel(account(), accountFallback())}
                    </span>
                    <V2Icon
                      name="down"
                      class={accountSwitcherOpen() ? "is-open" : ""}
                    />
                  </button>
                )}
              </Show>
            </div>
            <Show when={handle()}>
              <p class="v2-profile-handle">@{handle()}</p>
            </Show>
            <Show when={description()}>
              <p class="v2-profile-description">{description()}</p>
            </Show>

            <Show when={profileLinks().length > 0}>
              <div
                class="v2-profile-links"
                aria-label={t(msg("Profile links"))}
              >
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
              <div class="v2-account-switcher">
                <div
                  id="v2-account-switcher"
                  class="v2-account-switcher-list"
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
                          class="v2-account-switcher-row"
                          classList={{ "is-active": isActive() }}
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
                            class="v2-account-switcher-avatar"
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
                          <span class="v2-account-switcher-copy">
                            <strong>
                              {accountLabel(account, accountFallback())}
                            </strong>
                            <Show when={detail()}>
                              {(value) => <small>{value()}</small>}
                            </Show>
                          </span>
                          <span class="v2-account-switcher-state">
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
                    class="v2-account-switcher-add"
                    aria-busy={addingAccount() ? "true" : undefined}
                    disabled={accountChangePending()}
                    onClick={() => void useAnotherAccount()}
                  >
                    <V2Icon name="plus" />
                    <span>
                      {addingAccount()
                        ? t(msg("Opening sign-in…"))
                        : t(msg("Add another account"))}
                    </span>
                  </button>
                </div>

                <Show when={accountError()}>
                  <p class="v2-account-switcher-error" role="alert">
                    {accountError()}
                  </p>
                </Show>
              </div>
            </Show>
          </div>
        </section>

        <Suspense fallback={<SettingsSkeleton />}>
          <AccountProfileEditor embedded />
        </Suspense>

        <section
          class="v2-profile-section v2-profile-connections"
          aria-labelledby="v2-connected-services"
        >
          <header class="v2-profile-section-heading">
            <h2 id="v2-connected-services">{t(msg("Connected services"))}</h2>
            <button type="button" onClick={() => openSettingsTab("apps")}>
              {t(msg("Manage"))}
            </button>
          </header>
          <Show
            when={connectedServices().length > 0}
            fallback={
              <p class="v2-profile-section-empty">
                {t(msg("No connected services."))}
              </p>
            }
          >
            <div class="v2-profile-service-list">
              <For each={connectedServices()}>
                {(service) => (
                  <button
                    type="button"
                    class="v2-profile-service-row"
                    onClick={() => openSettingsTab("apps")}
                  >
                    <ConnectedServiceMark service={service} />
                    <span class="v2-person-copy">
                      <strong>{service.label}</strong>
                      <small>{service.detail}</small>
                    </span>
                    <V2Icon name="forward" />
                  </button>
                )}
              </For>
            </div>
          </Show>
        </section>

        <Show when={connectedAgents().length > 0}>
          <section
            class="v2-profile-section v2-profile-agents"
            aria-labelledby="v2-connected-agents"
          >
            <header class="v2-profile-section-heading">
              <h2 id="v2-connected-agents">{t(msg("Connected agents"))}</h2>
              <button type="button" onClick={() => openSettingsTab("agents")}>
                {t(msg("Manage"))}
              </button>
            </header>
            <div class="v2-profile-service-list">
              <For each={connectedAgents()}>
                {(agent) => (
                  <button
                    type="button"
                    class="v2-profile-service-row"
                    onClick={() => openSettingsTab("agents")}
                  >
                    <span class="v2-profile-service-mark" aria-hidden="true">
                      {v2Initials(getAgentDisplayName(agent), "D")}
                    </span>
                    <span class="v2-person-copy">
                      <strong>{getAgentDisplayName(agent)}</strong>
                      <small>{agent.status}</small>
                    </span>
                    <V2Icon name="forward" />
                  </button>
                )}
              </For>
            </div>
          </section>
        </Show>

        <Show when={sharedArtifacts().length > 0}>
          <section
            class="v2-profile-section v2-profile-shared"
            aria-labelledby="v2-shared-objects"
          >
            <header class="v2-profile-section-heading">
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
            <div class="v2-profile-shared-grid">
              <For each={sharedArtifacts()}>
                {(artifact) => (
                  <button
                    type="button"
                    class="v2-profile-shared-object"
                    onClick={() => files.openArtifact(artifact)}
                  >
                    <V2Icon name="doc" />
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
          class="v2-account-plan"
          onClick={() => openSettingsTab("storage")}
        >
          <span class="v2-person-copy">
            <strong>DittoStorage</strong>
            <small>{storageDetail()}</small>
          </span>
          <span>{storageState()}</span>
        </button>

        <button
          type="button"
          class="v2-account-plan"
          onClick={() => openSettingsTab("usage")}
        >
          <span class="v2-person-copy">
            <strong>
              {hasPaidPlan() ? t(msg("Manage plan")) : t(msg("Ditto Pro"))}
            </strong>
            <small>
              {hasPaidPlan()
                ? plan()
                : t(msg("More storage and managed inference"))}
            </small>
          </span>
          <span>
            {profile.isPending || profile.isLoading
              ? "…"
              : hasPaidPlan()
                ? t(msg("Active"))
                : t(msg("Plans"))}
          </span>
        </button>

        <div class="v2-account-links">
          <button
            ref={props.accountSettingsButtonRef}
            type="button"
            onClick={props.onOpenAccountSettings}
          >
            <span>{t(msg("Account settings"))}</span>
            <V2Icon name="forward" />
          </button>
          <V2AccountLanguageRow />
          <button type="button" onClick={() => void signOut()}>
            <span>{t(msg("Log out"))}</span>
            <V2Icon name="forward" />
          </button>
        </div>
      </div>
    </section>
  )
}
