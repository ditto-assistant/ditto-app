import { createMemo, createSignal, For, type JSX, Show } from "solid-js"
import { settingsNavTitleForTab } from "@/components/modals/Settings/settingsNav"
import { V2Icon } from "@/components/v2/V2Brand"
import { useV2ShellNavigation } from "@/components/v2/V2ShellNavigationContext"
import { useAuth } from "@/hooks/useAuth"
import {
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useHippiusStorage } from "@/hooks/useHippiusStorage"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"

interface V2AccountSurfaceProps {
  settingsSurface: JSX.Element
}

export default function V2AccountSurface(props: V2AccountSurfaceProps) {
  const [profileOpen, setProfileOpen] = createSignal(false)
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
      <Show
        when={profileOpen()}
        fallback={
          <V2AccountLanding
            onOpenProfile={() => setProfileOpen(true)}
            onOpenSettingsNavigation={navigation.openSidebar}
          />
        }
      >
        <V2PublicProfile onBack={() => setProfileOpen(false)} />
      </Show>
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
      <div class="v2-settings-detail">{props.settingsSurface}</div>
    </section>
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

function initialsFor(value: string): string {
  return value
    .split(/\s+|@/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("")
}

function V2AccountLanding(props: {
  onOpenProfile: () => void
  onOpenSettingsNavigation: () => void
}) {
  const { user, signOut } = useAuth()
  const surfaces = useSurfaceCoordinator()
  const profile = useUser()
  const storage = useHippiusStorage()
  const name = createMemo(() => profileName(profile, user()?.displayName))
  const handle = createMemo(() =>
    profile.isPending || profile.isLoading
      ? ""
      : profile.data?.handle || profile.data?.username || ""
  )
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
    return storage.data.bucket || "Connected"
  })
  const storageState = createMemo(() => {
    if (storage.isPending || storage.isLoading) return "…"
    if (storage.isError || !storage.data?.configured) return "Off"
    return storage.data.enabled ? "Ready" : "Paused"
  })
  const hasPaidPlan = createMemo(() => {
    if (profile.isPending || profile.isLoading) return false
    return (
      profile.data?.subscriptionStatus === "active" ||
      (profile.data?.planTier ?? 0) > 0
    )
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
          aria-label="Back to chats"
          onClick={surfaces.openNewChat}
        >
          <V2Icon name="back" />
          <span class="v2-header-back-label">Chats</span>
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
        <button
          type="button"
          class="v2-account-profile-card"
          onClick={props.onOpenProfile}
        >
          <span class="v2-account-avatar">
            {initialsFor(name() || user()?.email || "D")}
          </span>
          <span class="v2-person-copy">
            <strong>{name()}</strong>
            <small>
              {handle()
                ? `@${handle()} · View public profile`
                : "View public profile"}
            </small>
          </span>
          <V2Icon name="forward" />
        </button>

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

function V2PublicProfile(props: { onBack: () => void }) {
  const { user } = useAuth()
  const profile = useUser()
  const { sessions } = useThreads()
  const surfaces = useSurfaceCoordinator()
  const [tab, setTab] = createSignal<"dittos" | "files" | "companies">("dittos")
  const name = createMemo(() => profileName(profile, user()?.displayName))
  const handle = createMemo(() =>
    profile.isPending || profile.isLoading
      ? ""
      : profile.data?.handle || profile.data?.username || ""
  )
  const description = createMemo(() =>
    profile.isPending || profile.isLoading
      ? ""
      : profile.data?.profileDescription || "No public bio yet."
  )

  return (
    <section
      class="v2-depth-surface v2-profile-surface"
      data-main-surface="profile"
    >
      <header class="v2-depth-header">
        <button type="button" class="v2-header-back" onClick={props.onBack}>
          <V2Icon name="back" />
          <span>Account</span>
        </button>
      </header>

      <div class="v2-depth-scroll">
        <div class="v2-profile-cover" />
        <span class="v2-profile-avatar">
          {initialsFor(name() || user()?.email || "D")}
        </span>
        <h2>{name()}</h2>
        <Show when={handle()}>
          <p class="v2-profile-handle">@{handle()}</p>
        </Show>
        <p class="v2-profile-description">{description()}</p>

        <div class="v2-profile-tabs" role="tablist">
          <For each={["dittos", "files", "companies"] as const}>
            {(item) => (
              <button
                type="button"
                role="tab"
                aria-selected={tab() === item}
                classList={{ "is-active": tab() === item }}
                onClick={() => {
                  setTab(item)
                  if (item === "files")
                    surfaces.openFiles({ workspaceId: null })
                  if (item === "companies") surfaces.openSettings("companies")
                }}
              >
                {item[0].toUpperCase() + item.slice(1)}
              </button>
            )}
          </For>
        </div>

        <Show when={tab() === "dittos"}>
          <div class="v2-profile-dittos">
            <Show when={sessions().length === 0}>
              <div class="v2-directory-state">No saved Dittos yet.</div>
            </Show>
            <For each={sessions().slice(0, 12)}>
              {(session) => (
                <button
                  type="button"
                  class="v2-search-result"
                  onClick={() => surfaces.openThread(session.id)}
                >
                  <span class="v2-result-copy">
                    <strong>{session.title || "Untitled Ditto"}</strong>
                    <small>{session.type}</small>
                  </span>
                  <V2Icon name="forward" />
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </section>
  )
}
