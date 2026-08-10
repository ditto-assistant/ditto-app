import {
  createEffect,
  createMemo,
  createSignal,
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
import { useSlackStatus } from "@/hooks/useSlack"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { formatDollarBalance } from "@/lib/billingFormat"
import { SiGoogleColor, SiSlackColor } from "@/lib/brand-icons"

interface V2AccountSurfaceProps {
  settingsSurface: JSX.Element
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
      <V2AccountLanding onOpenSettingsNavigation={navigation.openSidebar} />
    </Show>
  )
}

function V2SettingsDetail(props: {
  settingsSurface: JSX.Element
  onOpenSettingsNavigation: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  const title = createMemo(() => settingsNavTitleForTab(settingsSurfaceTab()))
  const backToAccount = (): void => {
    surfaces.openSettings("general")
  }

  return (
    <section
      class="v2-depth-surface v2-settings-surface"
      aria-label={`${title()} settings`}
      data-main-surface="settings"
    >
      <h1 class="sr-only">{title()}</h1>
      <header class="v2-depth-header v2-settings-depth-header">
        <button
          type="button"
          class="v2-header-back"
          aria-label="Back to Account"
          onClick={backToAccount}
        >
          <V2Icon name="back" />
          <span class="v2-header-back-label">Account</span>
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
  const inferenceState = createMemo(() => {
    if (profile.isPending || profile.isLoading) return "loading"
    return (profile.data?.balance ?? 0) > 0 ? "available" : "empty"
  })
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
  const storageConnectionCount = createMemo(() =>
    storage.isPending || storage.isLoading || storage.isError
      ? "—"
      : storage.data?.configured
        ? "1"
        : "0"
  )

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

        <article class="v2-usage-card">
          <div class="v2-usage-card-heading">
            <span>
              <strong>Inference</strong>
              <small>Ditto-managed model balance</small>
            </span>
            <b>{balance()}</b>
          </div>
          <div
            class="v2-usage-rail"
            data-state={inferenceState()}
            aria-label={`Inference balance ${balance()}`}
          >
            <span />
          </div>
          <div class="v2-usage-legend">
            <span>
              <strong>{balance()}</strong>
              <small>Available</small>
            </span>
            <span>
              <strong aria-label="Not available">n/a</strong>
              <small>Used</small>
            </span>
            <span>
              <strong>Open</strong>
              <small>Limit</small>
            </span>
          </div>
          <p>Detailed usage history isn’t available yet.</p>
        </article>

        <article class="v2-usage-card">
          <div class="v2-usage-card-heading">
            <span>
              <strong>Storage</strong>
              <small>Private DittoStorage connection</small>
            </span>
            <b>{storageLabel()}</b>
          </div>
          <div
            class="v2-usage-rail"
            data-state={storageState()}
            aria-label={`Storage ${storageLabel()}`}
          >
            <span />
          </div>
          <div class="v2-usage-legend">
            <span>
              <strong>{storageConnectionCount()}</strong>
              <small>Connected</small>
            </span>
            <span>
              <strong aria-label="Not available">n/a</strong>
              <small>Used</small>
            </span>
            <span>
              <strong aria-label="Not available">n/a</strong>
              <small>Quota</small>
            </span>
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

function V2AccountLanding(props: { onOpenSettingsNavigation: () => void }) {
  const { user, signOut } = useAuth()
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
    return profile.data?.subscriptionStatus === "active" ||
      (profile.data?.planTier ?? 0) > 0
      ? `Plan tier ${profile.data?.planTier || 1} · Active`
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
      case "search":
        return "Search"
      case "agent-tasks":
        return "Tasks"
      default:
        return "Chats"
    }
  })

  const openSettingsTab = (tab: SettingsSurfaceTab): void => {
    surfaces.openSettings(tab)
  }

  const settingsRows: Array<{
    label: string
    tab: SettingsSurfaceTab
  }> = [
    { label: "Interface", tab: "preferences" },
    { label: "Proactive Suggestions", tab: "automations" },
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
            <h1 id="v2-profile-name">{name()}</h1>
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
