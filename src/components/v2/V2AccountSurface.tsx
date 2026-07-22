import { createMemo, createSignal, For, type JSX, Show } from "solid-js"
import { V2Icon } from "@/components/v2/V2Brand"
import { useAuth } from "@/hooks/useAuth"
import {
  requestFiles,
  requestNewChat,
  requestSettings,
  requestThreadView,
  setSettingsSurfaceTab,
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { useHippiusStorage } from "@/hooks/useHippiusStorage"
import { useUser } from "@/hooks/useUser"

interface V2AccountSurfaceProps {
  settingsSurface: JSX.Element
}

export default function V2AccountSurface(props: V2AccountSurfaceProps) {
  const [profileOpen, setProfileOpen] = createSignal(false)

  return (
    <Show
      when={settingsSurfaceTab() === "general"}
      fallback={<div class="v2-settings-detail">{props.settingsSurface}</div>}
    >
      <Show
        when={profileOpen()}
        fallback={
          <V2AccountLanding onOpenProfile={() => setProfileOpen(true)} />
        }
      >
        <V2PublicProfile onBack={() => setProfileOpen(false)} />
      </Show>
    </Show>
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

function V2AccountLanding(props: { onOpenProfile: () => void }) {
  const { user, signOut } = useAuth()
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
    setSettingsSurfaceTab(tab)
    requestSettings()
  }

  const settingsRows: Array<{
    label: string
    tab: SettingsSurfaceTab
  }> = [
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
        <button type="button" class="v2-header-back" onClick={requestNewChat}>
          <V2Icon name="back" />
          <span>Chats</span>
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
  const { sessions, setActiveThreadId } = useThreads()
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
                  if (item === "files") requestFiles({ workspaceId: null })
                  if (item === "companies") {
                    setSettingsSurfaceTab("companies")
                    requestSettings()
                  }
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
                  onClick={() => {
                    setActiveThreadId(session.id)
                    requestThreadView()
                  }}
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
