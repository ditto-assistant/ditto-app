import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  on,
  Show,
} from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  getAgentDisplayName,
  useAgentAccountsList,
} from "@/hooks/useAgentAccounts"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useAgentArtifactsInfinite,
} from "@/hooks/useAgentArtifacts"
import { useGoogleStatus } from "@/hooks/useGoogleApps"
import { settingsNavTitleForTab } from "@/components/modals/Settings/settingsNav"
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
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { localeEndonym, msg, useAppLocale, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { formatDollarBalance } from "@/lib/billingFormat"
import type { DittoAccountSession } from "@/lib/firebase"
import { planTierDisplayName } from "@/lib/planTierNames"
import { SiGoogleColor, SiSlackColor } from "@/lib/brand-icons"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"

interface V2AccountSurfaceProps {
  settingsSurface: JSX.Element
  navigateToAccountLogin?: (path: string) => void
}

export default function V2AccountSurface(props: V2AccountSurfaceProps) {
  const navigation = useV2ShellNavigation()

  return (
    <Show
      when={settingsSurfaceTab() === "general"}
      fallback={
        <V2SettingsDetail
          settingsSurface={props.settingsSurface}
          onOpenSettingsNavigation={navigation.openSidebar}
        />
      }
    >
      <V2AccountLanding
        onOpenSettingsNavigation={navigation.openSidebar}
        navigateToAccountLogin={
          props.navigateToAccountLogin ??
          ((path) => window.location.assign(path))
        }
      />
    </Show>
  )
}

function V2SettingsDetail(props: {
  settingsSurface: JSX.Element
  onOpenSettingsNavigation: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const title = createMemo(() => settingsNavTitleForTab(settingsSurfaceTab()))
  const handleBack = (): void => {
    surfaces.openSettings("general")
  }

  return (
    <section
      class="v2-depth-surface v2-settings-surface"
      aria-label={`${title()} settings`}
      data-main-surface="settings"
    >
      <Show when={isDesktop()}>
        <header class="v2-depth-header v2-settings-depth-header">
          <button
            type="button"
            class="v2-header-back"
            aria-label="Back to Account"
            onClick={handleBack}
          >
            <V2Icon name="back" />
            <span class="v2-header-back-label">Account</span>
          </button>
          <h1 class="v2-settings-depth-title">{title()}</h1>
          <button
            type="button"
            class="v2-icon-action v2-settings-nav-trigger"
            aria-label="Open settings navigation"
            onClick={props.onOpenSettingsNavigation}
          >
            <V2Icon name="sliders" />
          </button>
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
  const profile = useUser()
  const storage = useHippiusStorage()
  const balance = createMemo(() =>
    profile.isPending || profile.isLoading
      ? "—"
      : formatDollarBalance(profile.data?.balance)
  )
  const storageState = createMemo(() => {
    if (storage.isPending || storage.isLoading) return "loading"
    if (storage.isError) return "error"
    if (!storage.data?.configured) return "off"
    if (!storage.data.enabled) return "paused"
    if (storage.data.credentialState === "reconnect_required")
      return "reconnect"
    return "connected"
  })
  const storageLabel = createMemo(() => {
    switch (storageState()) {
      case "loading":
        return "Loading…"
      case "error":
        return "Unavailable"
      case "off":
        return "Not connected"
      case "reconnect":
        return "Reconnect required"
      case "paused":
        return "Connected · Paused"
      case "connected":
        return storage.data?.bucket || "Connected"
    }
  })
  return (
    <div class="v2-usage-page">
      <section class="v2-usage-overview" aria-labelledby="v2-usage-title">
        <header>
          <div>
            <p>Account</p>
            <h2 id="v2-usage-title">Usage overview</h2>
          </div>
          <span>Live account state</span>
        </header>

        <article class="v2-usage-summary-row">
          <div class="v2-usage-card-heading">
            <span>
              <strong>Inference</strong>
              <small>Ditto-managed model balance</small>
            </span>
            <b>{balance()}</b>
          </div>
          <p>Detailed usage history isn’t available yet.</p>
        </article>

        <article class="v2-usage-summary-row">
          <div class="v2-usage-card-heading">
            <span>
              <strong>Storage</strong>
              <small>Private DittoStorage connection</small>
            </span>
            <b>{storageLabel()}</b>
          </div>
          <p>Storage totals aren’t available for this connection yet.</p>
        </article>
      </section>

      <section class="v2-usage-settings" aria-label="Usage settings">
        {props.settingsSurface}
      </section>
    </div>
  )
}

function profileName(
  profile: ReturnType<typeof useUser>,
  authName: string | null | undefined
): string {
  if (profile.isPending || profile.isLoading) return authName || "Your account"
  return (
    [profile.data?.firstName, profile.data?.lastName]
      .filter(Boolean)
      .join(" ") ||
    authName ||
    "Your account"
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

function accountLabel(account: AccountIdentity): string {
  return account.displayName?.trim() || account.email || "Ditto account"
}

function accountDetail(account: AccountIdentity): string {
  const label = accountLabel(account)
  const detail = account.email || account.uid
  return detail === label ? "" : detail
}

function accountInitial(account: AccountIdentity): string {
  return accountLabel(account).charAt(0).toUpperCase() || "D"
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
  onOpenSettingsNavigation: () => void
  navigateToAccountLogin: (path: string) => void
}) {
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
  const { sessions } = useThreads()
  const files = useV2FilesDirectory()
  const sharedArtifactsQuery = useAgentArtifactsInfinite(
    () => ALL_AGENT_ARTIFACTS_ID,
    () => ({ compact: true }),
    () => 100,
    { allAgentIds: () => sessions().map((session) => session.id) }
  )
  const name = createMemo(() => profileName(profile, user()?.displayName))
  const handle = createMemo(() =>
    profile.isPending || profile.isLoading
      ? ""
      : profile.data?.handle || profile.data?.username || ""
  )
  const avatarURL = createMemo(() => {
    if (profile.isPending || profile.isLoading) return user()?.photoURL || ""
    return profile.data?.avatarURL || user()?.photoURL || ""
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
    if (profile.isPending || profile.isLoading) return "Loading plan…"
    const planTier = profile.data?.planTier ?? 0
    return profile.data?.subscriptionStatus === "active" || planTier > 0
      ? `${planTierDisplayName(planTier || 1)} · Active`
      : "Free plan"
  })
  const storageDetail = createMemo(() => {
    if (storage.isPending || storage.isLoading) return "Loading storage…"
    if (storage.isError) return "Storage unavailable"
    if (!storage.data?.configured) return "Not connected"
    if (!storage.data.enabled) return "Connected · Paused"
    if (storage.data.credentialState === "reconnect_required")
      return "Reconnect storage"
    return storage.data.bucket || "Connected"
  })
  const storageState = createMemo(() => {
    if (storage.isPending || storage.isLoading) return "…"
    if (storage.isError || !storage.data?.configured) return "Off"
    if (!storage.data.enabled) return "Paused"
    if (storage.data.credentialState === "reconnect_required")
      return "Action needed"
    return "Ready"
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
        label: "Slack",
        detail:
          installs.length === 1
            ? installs[0].teamName || "1 workspace"
            : `${installs.length} workspaces`,
      })
    }

    if (!(google.isPending || google.isLoading) && google.data?.isConnected) {
      const accountCount = google.data.accounts.length
      services.push({
        id: "google",
        label: "Google",
        detail: `${accountCount} ${accountCount === 1 ? "account" : "accounts"}`,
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
          ? storage.data.bucket || "Connected"
          : "Paused",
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
      case "friends":
        return "Friends"
      case "files":
      case "memories":
        return "Files"
      case "temporary":
        return "Temporary chat"
      case "agent-tasks":
        return "Tasks"
      default:
        return "Chats"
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

    setAccountError("")
    setSwitchingAccountID(accountID)
    try {
      await switchAccount(accountID)
      closeAccountSwitcher()
    } catch (error) {
      console.error("Unable to switch Ditto accounts:", error)
      setAccountError("Couldn’t switch accounts. Please try again.")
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
      setAccountError("Couldn’t start sign-in. Please try again.")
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

  const settingsRows: Array<{
    label: string
    tab: SettingsSurfaceTab
  }> = [
    { label: "Personalization", tab: "preferences" },
    { label: "Workflows", tab: "workflows" },
    { label: "Privacy rules", tab: "memory" },
    { label: "Connectors", tab: "apps" },
  ]

  return (
    <section
      class="v2-depth-surface v2-account-surface"
      data-main-surface="account"
    >
      <header class="v2-depth-header">
        <button
          type="button"
          class="v2-header-back"
          aria-label={`Back to ${returnLabel()}`}
          onClick={returnFromSettings}
        >
          <V2Icon name="back" />
          <span class="v2-header-back-label">{returnLabel()}</span>
        </button>
        <button
          type="button"
          class="v2-icon-action v2-settings-nav-trigger"
          aria-label="Open settings navigation"
          onClick={props.onOpenSettingsNavigation}
        >
          <V2Icon name="sliders" />
        </button>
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
                    aria-label={`Switch account. Current account: ${accountLabel(account())}`}
                    aria-haspopup="menu"
                    aria-expanded={accountSwitcherOpen()}
                    aria-controls="v2-account-switcher"
                    onClick={toggleAccountSwitcher}
                  >
                    <span>{account().email || accountLabel(account())}</span>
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
              <div class="v2-profile-links" aria-label="Profile links">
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
                  aria-label="Signed in accounts"
                  onKeyDown={handleAccountSwitcherKeyDown}
                >
                  <For each={accountSessions()}>
                    {(account) => {
                      const isActive = () => account.id === activeAccountID()
                      const detail = () => accountDetail(account)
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
                              ? `Current account: ${accountLabel(account)}`
                              : `Switch to ${accountLabel(account)}, ${account.email || account.uid}`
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
                              when={account.photoURL}
                              fallback={accountInitial(account)}
                            >
                              {(photoURL) => <img src={photoURL()} alt="" />}
                            </Show>
                          </span>
                          <span class="v2-account-switcher-copy">
                            <strong>{accountLabel(account)}</strong>
                            <Show when={detail()}>
                              {(value) => <small>{value()}</small>}
                            </Show>
                          </span>
                          <span class="v2-account-switcher-state">
                            {switchingAccountID() === account.id
                              ? "Switching…"
                              : isActive()
                                ? "Current"
                                : "Switch"}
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
                        ? "Opening sign-in…"
                        : "Add another account"}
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

        <section
          class="v2-profile-section v2-profile-connections"
          aria-labelledby="v2-connected-services"
        >
          <header class="v2-profile-section-heading">
            <h2 id="v2-connected-services">Connected services</h2>
            <button type="button" onClick={() => openSettingsTab("apps")}>
              Manage
            </button>
          </header>
          <Show
            when={connectedServices().length > 0}
            fallback={
              <p class="v2-profile-section-empty">No connected services.</p>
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
              <h2 id="v2-connected-agents">Connected agents</h2>
              <button type="button" onClick={() => openSettingsTab("agents")}>
                Manage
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
              <h2 id="v2-shared-objects">Shared with you</h2>
              <button
                type="button"
                onClick={() => {
                  files.selectSourceFilter("shared-with-me")
                  surfaces.openFiles({ workspaceId: null })
                }}
              >
                View all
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
            <strong>{hasPaidPlan() ? "Manage plan" : "Ditto Pro"}</strong>
            <small>
              {hasPaidPlan() ? plan() : "More storage and managed inference"}
            </small>
          </span>
          <span>
            {profile.isPending || profile.isLoading
              ? "…"
              : hasPaidPlan()
                ? "Active"
                : "Plans"}
          </span>
        </button>

        <div class="v2-account-links">
          <V2AccountLanguageRow />
          <For each={settingsRows}>
            {(row) => (
              <button type="button" onClick={() => openSettingsTab(row.tab)}>
                <span>{row.label}</span>
                <V2Icon name="forward" />
              </button>
            )}
          </For>
          <button type="button" onClick={() => void signOut()}>
            <span>Log out</span>
            <V2Icon name="forward" />
          </button>
        </div>
      </div>
    </section>
  )
}
