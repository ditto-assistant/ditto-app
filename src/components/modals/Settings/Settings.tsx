import { hasShortcutModifier } from "./settingsKeyboard"
import { FLAG_SOVEREIGN_MEMORY } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import { toast } from "@/lib/toast"
import { useQueryClient } from "@tanstack/solid-query"
import { useNavigate } from "@solidjs/router"
import {
  AboutTabContent,
  AccountTabContent,
  AgentsSurface,
  AppsTabContent,
  ArchivedTabContent,
  ConsolesTabContent,
  DevTabContent,
  DittoCodeTabContent,
  EmailSequencesTabContent,
  FeedbackTabContent,
  FriendsTabContent,
  ImportTabContent,
  InstructionExtensionsSection,
  KeyboardShortcutsTabContent,
  KnowledgeGraphsTabContent,
  LauncherTabContent,
  LocalComputerTabContent,
  MCPKeysTabContent,
  MCPServersTabContent,
  MergeSettingsGroups,
  ModelPreferencesModal,
  NotificationsTabContent,
  PassportTabContent,
  PreferencesTabContent,
  ReceiptsTabContent,
  ReferralsTabContent,
  SecretsTabContent,
  SecurityKeysTabContent,
  SkillsTabContent,
  SovereignMemorySection,
  StandingApprovalsTabContent,
  StorageTabContent,
  TeleportTabContent,
  UsageTabContent,
  VaultSecrets,
  VoiceSettingsContent,
  WorkflowsSurface,
} from "./settingsPages"
import { SettingsNavCount } from "@/components/workflows/WorkflowsNavCount"
import {
  type Accessor,
  createEffect,
  createMemo,
  For,
  Loading,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
  untrack,
  useContext,
} from "solid-js"
// Internal utilities & hooks
import { deleteUserAccount } from "@/api/userContent"
import { refreshWaitingDeletion } from "@/hooks/useWaitingDeletion"
import { WaitingDeletion } from "./WaitingDeletion"
import {
  MyStoreSubscriptionNotice,
  PreloadStoreSubscription,
} from "@/components/billing/StoreSubscriptionNotice"
import { ConfirmCancelledError, withConfirmation } from "@/lib/confirmIdentity"
import { notifyError } from "@/lib/errors"
import { getActiveAuth } from "@/lib/firebase"
// Settings Components
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import {
  requestSettings,
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { isDevSettingsTabVisible } from "@/lib/apiBase"
import {
  isLauncherSettingsVisible,
  isLocalComputerSettingsVisible,
} from "@/lib/localComputerSettings"
import { createPersistedScrollPositions } from "@/lib/scroll-position-persistence"
import { installScrollResetGuard } from "@/lib/scroll-reset-guard"
import { useSimulatorGate } from "@/simulator/useSimulatorGate"
import { cn } from "@/lib/utils"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import { useFeatures } from "@/hooks/useFeatures"
import { useSovereignStatus } from "@/hooks/useSovereignMemory"
import {
  MobileSettingsSectionOwnerContext,
  SettingsSectionSelector,
} from "./MobileSettingsSections"
import {
  settingsPageIdForTab,
  visibleSettingsNavItems,
  visibleSettingsTabItems,
} from "./settingsNav"
import SettingsPageTabs, { settingsStripTab } from "./SettingsPageTabs"
import { DEFAULT_SETTINGS_TAB, settingsTabLayout } from "@/lib/navigationSpaces"
// Shared by the search fields on several pages, so it loads with the frame.
import "@/components/shell/StudioDirectories.css"
import "./SettingsMobileCraft.css"
import StudioSettingsLayout from "@/components/shell/StudioSettingsLayout"
import type { JSX } from "@solidjs/web"

const SETTINGS_SURFACE_PANEL_ID = "settings-surface-panel"
const settingsTabId = (tabId: string) => `settings-tab-${tabId}`

function ShowDesktopSettingsSidebar(props: {
  when: boolean
  children: JSX.Element
  label: string
}) {
  return (
    <Show when={props.when}>
      <aside
        class="hidden w-64 shrink-0 border-r border-border bg-muted/20 p-2 md:flex md:flex-col"
        aria-label={props.label}
      >
        {props.children}
      </aside>
    </Show>
  )
}

function useSettingsContent(
  onTabChange: (tab: SettingsSurfaceTab) => void,
  showPageTitle: () => boolean,
  accountOnly: () => boolean = () => false
) {
  const sovereign = useFeature(FLAG_SOVEREIGN_MEMORY)
  const sovereignStatus = useSovereignStatus(sovereign)
  // An account whose main memory is sovereign must not add cloud protection
  // on top. Until status answers, hold that offer back.
  const sovereignMain = () =>
    sovereign() &&
    (!sovereignStatus.isSuccess || sovereignStatus.data?.enrolled === true)
  const t = useT()
  const navigate = useNavigate()
  const { signOut } = useAuth()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { gate, isSimulator } = useSimulatorGate()

  const handleLogout = () => {
    signOut()
  }

  const handleAddAccount = () => {
    const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`
    navigate(`/login?redirect=${encodeURIComponent(currentPath)}`)
  }

  const handleDeleteAccount = async () => {
    // Fixed from here on: only this account may be deleted.
    const account = getActiveAuth().currentUser
    if (!account) {
      console.error("No user currently signed in")
      toast.error(
        t(msg("You are not currently signed in. Please sign in and try again."))
      )
      handleLogout()
      return
    }

    // The backend privacy pipeline handles Firebase auth deletion via the
    // Admin SDK (no client-side `deleteUser()` needed). We kick off the async deletion, then sign out locally. The
    // Admin SDK revokes refresh tokens but the current ID token remains
    // valid up to ~1 hour, so the explicit signOut() is required.
    let waits = false
    try {
      await withConfirmation(
        "account:delete",
        async (as, passkeyProof) => {
          const result = await deleteUserAccount(as, passkeyProof)
          if (result.err) throw result.err
          waits = !!result.ok?.waitsUntil
          console.log("Account deletion scheduled:", result.ok?.id)
        },
        account
      )
    } catch (error) {
      if (error instanceof ConfirmCancelledError) return
      notifyError(error, t, {
        operation: t(msg("Couldn't delete your account")),
        where: "Settings › Account › Delete account",
      })
      return
    }
    // Nothing has started, and the account can still be kept: stay signed in and
    // show until when.
    if (waits) {
      await refreshWaitingDeletion()
      toast.success(
        t(
          msg(
            "We've received your request. Settings shows by when your account is deleted, and how to keep it."
          )
        )
      )
      return
    }
    // Another account can be active by now; leave that one signed in.
    if (getActiveAuth().currentUser?.uid !== account.uid) {
      toast.success(t(msg("Account deletion scheduled.")))
      return
    }
    toast.success(t(msg("Account deletion scheduled. Signing you out…")))
    handleLogout()
  }

  const openDeleteDialog = () => {
    if (isSimulator) return gate()
    showConfirmationDialog({
      title: t(msg("Confirm account deletion")),
      // Nobody can bring the vault back: the server never had its key.
      content: sovereign()
        ? t(
            msg(
              "Are you sure you want to delete your account? This action cannot be undone. If you have a Sovereign Vault, it is deleted too, with the conversations and secrets in it. Your passkey, passphrase and recovery code can't bring it back."
            )
          )
        : t(
            msg(
              "Are you sure you want to delete your account? This action cannot be undone."
            )
          ),
      notice: () => <MyStoreSubscriptionNotice />,
      confirmLabel: t(msg("Delete")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: handleDeleteAccount,
      variant: "destructive",
    })
  }

  // The danger zone, built when its tab opens: the merge groups read merge
  // requests and Spaces, which no other tab needs.
  const dangerTabContent = () => (
    <SettingsPage>
      <PreloadStoreSubscription />
      {/* Merging accounts or Spaces deletes what is merged away, so it sits
          with Delete account (DITTO-2669, DITTO-2670). */}
      <MergeSettingsGroups />
      {/* Opened from the Account page (DITTO-2597). Sharing and sign-in have
          their own pages; only the export a person may want first stays. */}
      <SettingsGroup title={<T>Before you delete</T>}>
        <SettingsRow
          title={<T>Export & backup</T>}
          description={<T>Keep a copy of your conversations and memory.</T>}
          action={
            <ModalButton onClick={() => onTabChange("passport")}>
              <T>Open exports</T>
            </ModalButton>
          }
        />
      </SettingsGroup>
      <WaitingDeletion>
        <SettingsGroup title={<T>Delete account</T>}>
          <SettingsRow
            title={<T>Delete account</T>}
            description={
              <T>
                Permanently remove your account and its data. This cannot be
                undone.
              </T>
            }
            action={
              <ModalButton
                variant="destructive"
                onClick={openDeleteDialog}
                fixedWidth
                class="danger-delete-action"
              >
                <T>Delete account</T>
              </ModalButton>
            }
          />
        </SettingsGroup>
      </WaitingDeletion>
    </SettingsPage>
  )

  const tabContent = (tabId: string) => {
    switch (tabId) {
      case "general":
        return (
          <div class="h-full">
            <AccountTabContent
              onLogout={handleLogout}
              onAddAccount={handleAddAccount}
              accountOnly={accountOnly()}
            />
          </div>
        )
      case "preferences":
        return <PreferencesTabContent onTabChange={onTabChange} />
      case "instructions":
        return (
          <SettingsPage class="instructions-page">
            <InstructionExtensionsSection />
          </SettingsPage>
        )
      case "skills":
        return <SkillsTabContent />
      case "keyboard":
        return <KeyboardShortcutsTabContent />
      case "notifications":
        return <NotificationsTabContent />
      case "friends":
        return <FriendsTabContent />
      case "groups":
        return (
          <KnowledgeGraphsTabContent
            onOpenEncryption={() => onTabChange("security")}
          />
        )
      case "usage":
        return <UsageTabContent />
      case "receipts":
        return <ReceiptsTabContent />
      case "referrals":
        return <ReferralsTabContent />
      case "email-sequences":
        return <EmailSequencesTabContent />
      case "feedback":
        return <FeedbackTabContent />
      case "apps":
        // The Settings layout names the Connectors page above its tab strip.
        return <AppsTabContent showTitle={false} />
      case "agents":
        return <AgentsSurface />
      case "workflows":
        return <WorkflowsSurface />
      case "archived":
        return <ArchivedTabContent />
      case "ditto-code":
        return <DittoCodeTabContent />
      case "local-computer":
        return (
          <LocalComputerTabContent onOpenImport={() => onTabChange("import")} />
        )
      case "launcher":
        return <LauncherTabContent />
      case "models":
        return <ModelPreferencesModal />
      case "voice":
        return <VoiceSettingsContent />
      case "storage":
        return <StorageTabContent />
      case "mcp":
        return (
          <SettingsPage class="settings-mcp-page">
            <MCPServersTabContent />
          </SettingsPage>
        )
      case "ditto-mcp":
        return (
          <SettingsPage class="settings-mcp-page">
            <MCPKeysTabContent />
            {/* Agents that write into Ditto are part of using Ditto from
                other software, so they open from here (DITTO-2597). */}
            <SettingsGroup title={<T>Agents</T>}>
              <SettingsRow
                title={<T>Agents that use your memory</T>}
                description={
                  <T>
                    See which agents can read and write your Ditto memory, and
                    pause or revoke them.
                  </T>
                }
                action={
                  <ModalButton onClick={() => onTabChange("agents")}>
                    <T>Manage agents</T>
                  </ModalButton>
                }
              />
            </SettingsGroup>
          </SettingsPage>
        )
      case "security":
        return (
          <div class="space-y-6">
            <div class="space-y-1">
              <h2 class="text-base font-semibold">
                <T>Memory privacy</T>
              </h2>
              <p class="text-sm text-muted-foreground">
                <T>Ditto encrypts saved memories at rest automatically.</T>
              </p>
            </div>
            <SovereignMemorySection />
            <details
              data-space-protection=""
              class="rounded-xl border border-border p-4"
            >
              <summary class="cursor-pointer font-medium">
                <T>Existing cloud memories by Space</T>
              </summary>
              <KnowledgeGraphsTabContent
                view="encryption"
                sovereignPersonal={sovereignMain()}
                onOpenSharing={() => onTabChange("groups")}
              />
            </details>
          </div>
        )
      case "approvals":
        return <StandingApprovalsTabContent />
      case "security-keys":
        return <SecurityKeysTabContent />
      case "secrets":
        return (
          <VaultSecrets
            onSecurity={() => {
              // The pressed button leaves with this page, so hand focus to the
              // tab of the page it opens, as choosing that tab would.
              document
                .getElementById("settings-page-tab-security")
                ?.focus({ preventScroll: true })
              onTabChange("security")
            }}
          >
            <SecretsTabContent />
          </VaultSecrets>
        )
      case "consoles":
        return <ConsolesTabContent />
      case "import":
        return <ImportTabContent />
      case "passport":
        return <PassportTabContent />
      case "teleport":
        return <TeleportTabContent />
      case "dev":
        return <DevTabContent />
      case "about":
        return <AboutTabContent />
      case "danger":
        return dangerTabContent()
      default:
        return null
    }
  }

  return {
    tabContent,
  }
}

export function SettingsSurfaceContent(props: {
  activeTab?: Accessor<SettingsSurfaceTab>
  onTabChange?: (tab: SettingsSurfaceTab) => void
  showDesktopSidebar?: boolean
  studioNavigation?: boolean
}) {
  const t = useT()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const hasSectionOwner = useContext(MobileSettingsSectionOwnerContext)
  const activeTab = (): SettingsSurfaceTab =>
    props.activeTab?.() ?? settingsSurfaceTab()
  const selectTab = (tabId: SettingsSurfaceTab): void => {
    if (props.onTabChange) props.onTabChange(tabId)
    else requestSettings(tabId)
    track("settings", { action: "navigate", context: tabId })
  }
  const content = useSettingsContent(
    selectTab,
    () => true,
    () => hasSectionOwner
  )
  // Feature-flag gating for the rollout: hide a tab whose flag is off for this
  // user (the backend also 403s the create actions). Staff get no implicit
  // flags: a flag is on only where Backroom granted it (user, company, domain).
  const features = useFeatures()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  // Query-cache projection keeps the Settings nav outside the app-root
  // Suspense path during a features reset. Missing scope/cache fails closed.
  const featureOn = (flag: string): boolean => {
    const uid = user()?.uid
    void features.dataUpdatedAt
    if (!uid) return false
    return (
      queryClient.getQueryData<{ features: Record<string, boolean> }>([
        "features",
        uid,
      ])?.features[flag] === true
    )
  }
  // Every configuration page is a Settings tab (DITTO-2472).
  const spaceTitle = () => t(msg("Settings"))
  const allVisibleItems = createMemo(() => visibleSettingsNavItems(featureOn))
  const visibleNavItems = createMemo(() => visibleSettingsTabItems(featureOn))
  const activeTabIsVisible = (): boolean =>
    allVisibleItems().some((item) => item.id === activeTab())
  // The navigation lists pages; the active tab may be any tab on one.
  const stripTab = () => settingsStripTab(visibleNavItems(), activeTab())
  const activeNavId = (): SettingsSurfaceTab =>
    settingsPageIdForTab(activeTab(), visibleNavItems()) ?? activeTab()
  let settingsScrollRef: HTMLDivElement | undefined
  let settingsScrollGuards:
    | ReturnType<typeof installSettingsScrollResetGuards>
    | undefined

  // Per-tab scroll positions in sessionStorage so a WKWebView memory-pressure
  // reload (which restores the last tab via settings:lastTab) also resumes the
  // panel's scroll position instead of reopening at the top.
  const settingsScrollPositions = createPersistedScrollPositions(
    "settings:scrollTop:"
  )
  const nestedSettingsScrollPositions = createPersistedScrollPositions(
    "settings:nestedScrollTop:"
  )
  onCleanup(() => settingsScrollPositions.dispose())
  onCleanup(() => nestedSettingsScrollPositions.dispose())

  onSettled(() => {
    const element = settingsScrollRef
    if (!element) return
    const guards = installSettingsScrollResetGuards(element, {
      // The guard only reports user-intended positions (it swallows the
      // programmatic resets it reverts), so this feed is safe to persist as-is.
      onRootMemoryChange: (scrollTop) =>
        settingsScrollPositions.set(untrack(activeTab), scrollTop),
      onNestedMemoryChange: (key, scrollTop) =>
        nestedSettingsScrollPositions.set(
          `${untrack(activeTab)}:${key}`,
          scrollTop
        ),
      getNestedScrollTop: (key) =>
        nestedSettingsScrollPositions.get(`${untrack(activeTab)}:${key}`),
    })
    settingsScrollGuards = guards
    guards.restoreRootScroll(settingsScrollPositions.get(untrack(activeTab)))
    return () => {
      guards.dispose()
      settingsScrollGuards = undefined
    }
  })

  createEffect(activeTab, (tab, previous) => {
    if (previous !== undefined) {
      settingsScrollGuards?.restoreRootScroll(settingsScrollPositions.get(tab))
    }
  })

  createEffect(
    () => ({
      tab: activeTab(),
      pending: features.isPending,
      visible: activeTabIsVisible(),
      // A hidden or unknown tab lands on Profile when it can, as before the
      // pages were grouped; the first page now opens on Appearance.
      fallback: allVisibleItems().some(
        (item) => item.id === DEFAULT_SETTINGS_TAB
      )
        ? DEFAULT_SETTINGS_TAB
        : visibleNavItems()[0]?.id,
    }),
    ({ tab, pending, visible, fallback }) => {
      if (!pending && !visible && fallback && tab !== fallback)
        selectTab(fallback)
    }
  )

  const focusSettingsTab = (tabId: string) => {
    queueMicrotask(() => document.getElementById(settingsTabId(tabId))?.focus())
  }

  const handleTabListKeyDown = (event: KeyboardEvent) => {
    if (hasShortcutModifier(event)) return
    const items = visibleNavItems()
    const currentIndex = items.findIndex((item) => item.id === activeNavId())
    if (currentIndex < 0) return

    let nextIndex: number | null = null
    switch (event.key) {
      case "ArrowDown":
      case "ArrowRight":
        nextIndex = (currentIndex + 1) % items.length
        break
      case "ArrowUp":
      case "ArrowLeft":
        nextIndex = (currentIndex - 1 + items.length) % items.length
        break
      case "Home":
        nextIndex = 0
        break
      case "End":
        nextIndex = items.length - 1
        break
      default:
        return
    }

    event.preventDefault()
    const nextTab = items[nextIndex]
    selectTab(nextTab.id)
    focusSettingsTab(nextTab.id)
  }

  return (
    <StudioSettingsLayout
      enabled={!!props.studioNavigation && !hasSectionOwner}
      activeTab={activeTab()}
      items={visibleNavItems()}
      onSelect={selectTab}
    >
      <div class="settings-surface-content settings-panel-system flex h-full min-h-0 bg-background text-foreground">
        <ShowDesktopSettingsSidebar
          when={!props.studioNavigation && props.showDesktopSidebar !== false}
          label={t(msg("{{space}} sections"), { space: spaceTitle() })}
        >
          <div class="px-3 py-3">
            <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              {spaceTitle()}
            </p>
          </div>
          <nav
            class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto"
            role="tablist"
            aria-label={t(msg("{{space}} sections"), { space: spaceTitle() })}
            onKeyDown={handleTabListKeyDown}
          >
            <For each={visibleNavItems()}>
              {(item) => (
                <button
                  id={settingsTabId(item.id)}
                  type="button"
                  role="tab"
                  onClick={() => selectTab(item.id)}
                  aria-selected={activeNavId() === item.id ? "true" : "false"}
                  aria-controls={SETTINGS_SURFACE_PANEL_ID}
                  tabindex={activeNavId() === item.id ? 0 : -1}
                  class={cn(
                    "flex h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm font-medium transition-colors",
                    activeNavId() === item.id
                      ? "bg-muted text-foreground ring-1 ring-border/70"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                    item.customClass === "danger" && "text-destructive"
                  )}
                >
                  <span class="shrink-0">{item.icon}</span>
                  <span class="truncate">{t(item.label)}</span>
                  <SettingsNavCount tab={item.id} />
                </button>
              )}
            </For>
          </nav>
        </ShowDesktopSettingsSidebar>
        <div class="settings-surface-panel flex min-w-0 flex-1 flex-col overflow-hidden">
          <Show
            when={
              !props.studioNavigation &&
              !hasSectionOwner &&
              props.showDesktopSidebar === false &&
              !isDesktop()
            }
          >
            <SettingsSectionSelector
              asPageTitle={activeTab() === "models"}
              contextLabel={spaceTitle()}
              label={t(msg("{{space}} section"), { space: spaceTitle() })}
              items={visibleNavItems()}
              activeTab={activeTab()}
              onSelect={selectTab}
            />
          </Show>
          <SettingsPageTabs
            items={visibleNavItems()}
            activeTab={activeTab()}
            onSelect={selectTab}
            showTitle={!!props.studioNavigation}
            panelId={SETTINGS_SURFACE_PANEL_ID}
          />
          <div
            id={SETTINGS_SURFACE_PANEL_ID}
            ref={(element) => {
              settingsScrollRef = element
            }}
            // A tabpanel for whichever tab list controls it: the page's strip
            // when it has one (named by its current tab), else the rail.
            role={
              stripTab() || props.showDesktopSidebar !== false
                ? "tabpanel"
                : undefined
            }
            aria-labelledby={
              stripTab()
                ? `settings-page-tab-${stripTab()}`
                : props.showDesktopSidebar === false
                  ? undefined
                  : settingsTabId(activeNavId())
            }
            data-settings-tab={activeTab()}
            data-navigation-space={settingsTabLayout(activeTab())}
            class="settings-surface-scroll native-bottom-reachability-scroll min-h-0 flex-1 overflow-auto"
          >
            <div class="settings-route">
              <Loading on={activeTab()} fallback={<SettingsSkeleton />}>
                <Show
                  when={activeTabIsVisible()}
                  fallback={
                    <div class="settings-state" role="status">
                      <T>Loading…</T>
                    </div>
                  }
                >
                  <Switch
                    fallback={
                      <div class="settings-state" role="status">
                        <T>This page is not available.</T>
                      </div>
                    }
                  >
                    <Match when={activeTab() === "general"}>
                      {content.tabContent("general")}
                    </Match>
                    <Match when={activeTab() === "preferences"}>
                      {content.tabContent("preferences")}
                    </Match>
                    <Match when={activeTab() === "instructions"}>
                      {content.tabContent("instructions")}
                    </Match>
                    <Match when={activeTab() === "skills"}>
                      {content.tabContent("skills")}
                    </Match>
                    <Match when={activeTab() === "keyboard"}>
                      {content.tabContent("keyboard")}
                    </Match>
                    {/* Without this explicit Match the tab falls through to the
                  `fallback={content.tabContent("general")}` and silently
                  renders Account — the documented easy-to-miss step. */}
                    <Match when={activeTab() === "notifications"}>
                      {content.tabContent("notifications")}
                    </Match>
                    <Match when={activeTab() === "friends"}>
                      {content.tabContent("friends")}
                    </Match>
                    <Match when={activeTab() === "groups"}>
                      {content.tabContent("groups")}
                    </Match>
                    <Match when={activeTab() === "usage"}>
                      {content.tabContent("usage")}
                    </Match>
                    <Match when={activeTab() === "receipts"}>
                      {content.tabContent("receipts")}
                    </Match>
                    <Match when={activeTab() === "referrals"}>
                      {content.tabContent("referrals")}
                    </Match>
                    <Match when={activeTab() === "email-sequences"}>
                      {content.tabContent("email-sequences")}
                    </Match>
                    <Match when={activeTab() === "feedback"}>
                      {content.tabContent("feedback")}
                    </Match>
                    <Match when={activeTab() === "apps"}>
                      {content.tabContent("apps")}
                    </Match>
                    <Match when={activeTab() === "agents"}>
                      {content.tabContent("agents")}
                    </Match>
                    <Match when={activeTab() === "workflows"}>
                      {content.tabContent("workflows")}
                    </Match>
                    <Match when={activeTab() === "archived"}>
                      {content.tabContent("archived")}
                    </Match>
                    <Match when={activeTab() === "ditto-code"}>
                      {content.tabContent("ditto-code")}
                    </Match>
                    <Match
                      when={
                        activeTab() === "local-computer" &&
                        (isLocalComputerSettingsVisible() ||
                          featureOn(FLAG_LOCAL_COMPUTERS))
                      }
                    >
                      {content.tabContent("local-computer")}
                    </Match>
                    <Match
                      when={
                        activeTab() === "launcher" &&
                        isLauncherSettingsVisible()
                      }
                    >
                      {content.tabContent("launcher")}
                    </Match>
                    <Match when={activeTab() === "models"}>
                      {content.tabContent("models")}
                    </Match>
                    <Match when={activeTab() === "voice"}>
                      {content.tabContent("voice")}
                    </Match>
                    <Match when={activeTab() === "storage"}>
                      {content.tabContent("storage")}
                    </Match>
                    <Match when={activeTab() === "mcp"}>
                      {content.tabContent("mcp")}
                    </Match>
                    <Match when={activeTab() === "ditto-mcp"}>
                      {content.tabContent("ditto-mcp")}
                    </Match>
                    <Match when={activeTab() === "security"}>
                      {content.tabContent("security")}
                    </Match>
                    <Match when={activeTab() === "approvals"}>
                      {content.tabContent("approvals")}
                    </Match>
                    <Match when={activeTab() === "security-keys"}>
                      {content.tabContent("security-keys")}
                    </Match>
                    <Match when={activeTab() === "secrets"}>
                      {content.tabContent("secrets")}
                    </Match>
                    <Match when={activeTab() === "consoles"}>
                      {content.tabContent("consoles")}
                    </Match>
                    <Match when={activeTab() === "import"}>
                      {content.tabContent("import")}
                    </Match>
                    <Match when={activeTab() === "passport"}>
                      {content.tabContent("passport")}
                    </Match>
                    <Match when={activeTab() === "teleport"}>
                      {content.tabContent("teleport")}
                    </Match>
                    <Match
                      when={activeTab() === "dev" && isDevSettingsTabVisible()}
                    >
                      {content.tabContent("dev")}
                    </Match>
                    <Match when={activeTab() === "about"}>
                      {content.tabContent("about")}
                    </Match>
                    <Match when={activeTab() === "danger"}>
                      {content.tabContent("danger")}
                    </Match>
                  </Switch>
                </Show>
              </Loading>
            </div>
          </div>
        </div>
      </div>
    </StudioSettingsLayout>
  )
}

export default SettingsSurfaceContent

const SETTINGS_SCROLL_GUARD_SELECTOR = "[data-scroll-reset-guard]"

function installSettingsScrollResetGuards(
  root: HTMLElement,
  options: {
    onRootMemoryChange?: (scrollTop: number) => void
    onNestedMemoryChange?: (key: string, scrollTop: number) => void
    getNestedScrollTop?: (key: string) => number
  } = {}
) {
  const guards = new Map<
    HTMLElement,
    ReturnType<typeof installScrollResetGuard>
  >()

  const refresh = () => {
    const nextElements = new Set<HTMLElement>([root])
    root
      .querySelectorAll<HTMLElement>(SETTINGS_SCROLL_GUARD_SELECTOR)
      .forEach((element) => nextElements.add(element))

    for (const [element, guard] of guards) {
      if (nextElements.has(element)) continue
      guard.dispose()
      guards.delete(element)
    }

    for (const element of nextElements) {
      if (!guards.has(element)) {
        const key = element.dataset.scrollResetKey
        guards.set(
          element,
          installScrollResetGuard(
            element,
            element === root
              ? { onMemoryChange: options.onRootMemoryChange }
              : key
                ? {
                    onMemoryChange: (scrollTop) =>
                      options.onNestedMemoryChange?.(key, scrollTop),
                  }
                : undefined
          )
        )
        if (key) {
          const savedScrollTop = options.getNestedScrollTop?.(key) ?? 0
          if (savedScrollTop > 0) {
            element.scrollTop = savedScrollTop
            guards.get(element)?.remember(savedScrollTop)
          }
        }
      }
    }
  }

  refresh()

  const observer =
    typeof MutationObserver !== "undefined"
      ? new MutationObserver(refresh)
      : undefined
  observer?.observe(root, { childList: true, subtree: true })

  return {
    /**
     * Reset every guard for a tab change, then point the root panel at the
     * tab's saved position. `remember` (not `reset`) hands the position to the
     * guard's mutation-driven restore machinery, which finishes the job once
     * the tab content mounts and grows tall enough to scroll.
     */
    restoreRootScroll: (savedScrollTop: number) => {
      // Tab changes replace nested panel contents. Resetting every nested
      // guard here calls its persistence callback with 0 before the outgoing
      // element is removed, which erases the Models catalog position that we
      // need when its keyed scroller mounts again. Only the root panel belongs
      // to the incoming tab's scroll lifecycle.
      guards.get(root)?.reset(0)
      // Reset the DOM position too: reset() only clears the guard memory.
      // A first visit must not inherit the outgoing tab's scroll offset.
      root.scrollTop = savedScrollTop
      const rootGuard = guards.get(root)
      if (savedScrollTop > 0 && rootGuard) {
        rootGuard.remember(savedScrollTop)
      }
    },
    dispose: () => {
      observer?.disconnect()
      for (const guard of guards.values()) {
        guard.dispose()
      }
      guards.clear()
    },
  }
}
