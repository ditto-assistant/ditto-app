import { toast } from "@/lib/toast"
import { useQueryClient } from "@tanstack/solid-query"
import { useNavigate } from "@solidjs/router"
import { SettingsNavCount } from "@/components/workflows/WorkflowsNavCount"
import {
  type Accessor,
  createEffect,
  createMemo,
  For,
  JSX,
  Match,
  on,
  onCleanup,
  Show,
  Suspense,
  Switch,
  untrack,
  useContext,
} from "solid-js"
// Internal utilities & hooks
import { deleteUserAccount } from "@/api/userContent"
import AboutTabContent from "@/components/modals/Settings/AboutTabContent"
import AccountTabContent from "@/components/modals/Settings/AccountTabContent"
import V2AgentsSurface from "@/components/v2/V2AgentsSurface"
import WorkflowsSurface from "@/components/workflows/WorkflowsSurface"
import AppsTabContent from "@/components/modals/Settings/AppsTabContent"
import ArchivedTabContent from "@/components/modals/Settings/ArchivedTabContent"
import DevTabContent from "@/components/modals/Settings/DevTabContent"
import FeedbackTabContent from "@/components/modals/Settings/FeedbackTabContent"
import DittoCodeTabContent from "@/components/modals/Settings/DittoCodeTabContent"
import FriendsTabContent from "@/components/modals/Settings/FriendsTabContent"
import ImportTabContent from "@/components/modals/Settings/ImportTabContent"
import KnowledgeGraphsTabContent from "@/components/modals/Settings/KnowledgeGraphsTabContent"
import KeyboardShortcutsTabContent from "@/components/modals/Settings/KeyboardShortcutsTabContent"
import NotificationsTabContent from "@/components/modals/Settings/NotificationsTabContent"
import SecretsTabContent from "@/components/modals/Settings/SecretsTabContent"
import MCPKeysTabContent from "@/components/modals/Settings/MCPKeysTabContent"
import MCPServersTabContent from "@/components/modals/Settings/MCPServersTabContent"
import AdminTabContent from "@/components/modals/Settings/AdminTabContent"
import InferenceEndpointsSection from "@/components/modals/Settings/InferenceEndpointsSection"
import CompaniesTabContent from "@/components/modals/Settings/CompaniesTabContent"
import PassportTabContent from "@/components/modals/Settings/PassportTabContent"
import InstructionExtensionsSection from "@/components/modals/Settings/InstructionExtensionsSection"
import PreferencesTabContent from "@/components/modals/Settings/PreferencesTabContent"
import ReferralsTabContent from "@/components/modals/Settings/ReferralsTabContent"
import StorageTabContent from "@/components/modals/Settings/StorageTabContent"
import TeleportTabContent from "@/components/modals/Settings/TeleportTabContent"
import UsageTabContent from "@/components/modals/Settings/UsageTabContent"
import VoiceSettingsContent from "@/components/modals/Settings/VoiceSettingsContent"
// Settings Components
import ModelPreferencesModal from "@/components/model-preferences/ModelPreferencesModal"
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import {
  V2SettingsGroup,
  V2SettingsPage,
  V2SettingsRow,
} from "@/components/v2/V2SettingsPrimitives"
import {
  requestSettings,
  settingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { isDevSettingsTabVisible } from "@/lib/apiBase"
import { createPersistedScrollPositions } from "@/lib/scroll-position-persistence"
import { installScrollResetGuard } from "@/lib/scroll-reset-guard"
import { useSimulatorGate } from "@/simulator/useSimulatorGate"
import { cn } from "@/lib/utils"
import { useFeatures } from "@/hooks/useFeatures"
import {
  MobileSettingsSectionOwnerContext,
  SettingsSectionSelector,
} from "./MobileSettingsSections"
import {
  visibleNavigationSpaceItems,
  visiblePersonalSettingsItems,
  visibleSettingsNavItems,
} from "./settingsNav"
import {
  getSettingsTabSpace,
  type NavigationSpace,
  navigationSpaceTitle,
} from "@/lib/navigationSpaces"
import "./V2SettingsMobileCraft.css"
import V2StudioSettingsLayout from "@/components/v2/V2StudioSettingsLayout"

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
  const t = useT()
  const navigate = useNavigate()
  const { signOut, user } = useAuth()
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
    if (!user) {
      console.error("No user currently signed in")
      toast.error(
        t(msg("You are not currently signed in. Please sign in and try again."))
      )
      handleLogout()
      return
    }

    // The backend privacy pipeline handles Firebase auth deletion via the
    // Admin SDK (no recent-login requirement, no client-side `deleteUser()`
    // needed). We kick off the async deletion, then sign out locally. The
    // Admin SDK revokes refresh tokens but the current ID token remains
    // valid up to ~1 hour, so the explicit signOut() is required.
    const result = await deleteUserAccount()
    if (result instanceof Error) {
      console.error("Error deleting account: ", result)
      toast.error(
        t(msg("Error deleting account: {{message}}"), {
          message: result.message,
        })
      )
      return
    }

    console.log("Account deletion scheduled:", result.id)
    toast.success(t(msg("Account deletion scheduled. Signing you out…")))
    handleLogout()
  }

  const openDeleteDialog = () => {
    if (isSimulator) return gate()
    showConfirmationDialog({
      title: t(msg("Confirm Account Deletion")),
      content: t(
        msg(
          "Are you sure you want to delete your account? This action cannot be undone."
        )
      ),
      confirmLabel: t(msg("Delete")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: handleDeleteAccount,
      variant: "destructive",
    })
  }

  // Create the tab content for the danger zone
  const dangerTabContent = (
    <V2SettingsPage>
      <V2SettingsGroup title={<T>Privacy</T>}>
        <V2SettingsRow
          title={<T>Memory sharing</T>}
          description={
            <T>Review who can access your memories and shared graphs.</T>
          }
          action={
            <ModalButton onClick={() => onTabChange("groups")}>
              <T>Manage sharing</T>
            </ModalButton>
          }
        />
        <V2SettingsRow
          title={<T>Export & backup</T>}
          description={<T>Keep a copy of your conversations and memory.</T>}
          action={
            <ModalButton onClick={() => onTabChange("passport")}>
              <T>Open exports</T>
            </ModalButton>
          }
        />
        <V2SettingsRow
          title={<T>Account security</T>}
          description={
            <T>Manage sign-in methods and account access from your profile.</T>
          }
          action={
            <ModalButton onClick={() => onTabChange("general")}>
              <T>Open account settings</T>
            </ModalButton>
          }
        />
      </V2SettingsGroup>
      <V2SettingsGroup title={<T>Delete account</T>}>
        <V2SettingsRow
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
              class="v2-danger-delete-action"
            >
              <T>Delete account</T>
            </ModalButton>
          }
        />
      </V2SettingsGroup>
    </V2SettingsPage>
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
          <V2SettingsPage class="v2-instructions-page">
            <InstructionExtensionsSection />
          </V2SettingsPage>
        )
      case "keyboard":
        return <KeyboardShortcutsTabContent />
      case "notifications":
        return <NotificationsTabContent />
      case "friends":
        return <FriendsTabContent />
      case "groups":
        return <KnowledgeGraphsTabContent />
      case "usage":
        return <UsageTabContent />
      case "referrals":
        return <ReferralsTabContent />
      case "feedback":
        return <FeedbackTabContent />
      case "apps":
        return <AppsTabContent showTitle={showPageTitle()} />
      case "agents":
        return <V2AgentsSurface />
      case "workflows":
        return <WorkflowsSurface />
      case "archived":
        return <ArchivedTabContent />
      case "ditto-code":
        return <DittoCodeTabContent />
      case "models":
        return <ModelPreferencesModal />
      case "voice":
        return <VoiceSettingsContent />
      case "storage":
        return <StorageTabContent />
      case "teleport":
        return <TeleportTabContent />
      case "mcp":
        return (
          <V2SettingsPage class="v2-settings-mcp-page">
            <MCPKeysTabContent />
            <MCPServersTabContent />
          </V2SettingsPage>
        )
      case "endpoints":
        return <InferenceEndpointsSection />
      case "secrets":
        return <SecretsTabContent />
      case "developer":
        return <AdminTabContent />
      case "companies":
        return <CompaniesTabContent />
      case "import":
        return <ImportTabContent />
      case "passport":
        return <PassportTabContent />
      case "dev":
        return <DevTabContent />
      case "about":
        return <AboutTabContent />
      case "danger":
        return dangerTabContent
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
  space?: NavigationSpace
}) {
  const t = useT()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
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
  // user (the backend also 403s the create actions). Staff bypass is built into
  // useFeature (the backend grants all flags to verified @omniaura.ai).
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
  const space = () => props.space ?? getSettingsTabSpace(activeTab())
  const spaceTitle = () => t(navigationSpaceTitle(space()))
  const allVisibleItems = createMemo(() => visibleSettingsNavItems(featureOn))
  const visibleNavItems = createMemo(() =>
    space() === "settings"
      ? visiblePersonalSettingsItems(featureOn)
      : visibleNavigationSpaceItems(space(), featureOn)
  )
  // Agents & AI and Connections share the sidebar's Customize entry, so the
  // compact mobile picker offers both halves (grouped by their section).
  const customizePickerItems = createMemo(() =>
    space() === "settings"
      ? undefined
      : [
          ...visibleNavigationSpaceItems("ai", featureOn),
          ...visibleNavigationSpaceItems("connections", featureOn),
        ]
  )
  const activeTabIsVisible = (): boolean =>
    allVisibleItems().some((item) => item.id === activeTab())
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

  createEffect(() => {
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
    onCleanup(() => {
      guards.dispose()
      settingsScrollGuards = undefined
    })
  })

  createEffect(
    on(
      activeTab,
      (tab) => {
        settingsScrollGuards?.restoreRootScroll(
          settingsScrollPositions.get(tab)
        )
      },
      { defer: true }
    )
  )

  createEffect(() => {
    const tab = activeTab()
    if (features.isLoading || features.isPending || activeTabIsVisible()) return
    const fallback = visibleNavItems()[0]?.id
    if (fallback && tab !== fallback) selectTab(fallback)
  })

  const focusSettingsTab = (tabId: string) => {
    queueMicrotask(() => document.getElementById(settingsTabId(tabId))?.focus())
  }

  const handleTabListKeyDown = (event: KeyboardEvent) => {
    const items = visibleNavItems()
    const currentIndex = items.findIndex((item) => item.id === activeTab())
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
    <V2StudioSettingsLayout
      enabled={!!props.studioNavigation && !hasSectionOwner}
      space={space()}
      activeTab={activeTab()}
      items={visibleNavItems()}
      pickerItems={customizePickerItems()}
      onSelect={selectTab}
    >
      <div class="settings-surface-content v2-settings-panel-system flex h-full min-h-0 bg-background text-foreground">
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
                  aria-selected={activeTab() === item.id}
                  aria-controls={SETTINGS_SURFACE_PANEL_ID}
                  tabIndex={activeTab() === item.id ? 0 : -1}
                  class={cn(
                    "flex h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm font-medium transition-colors",
                    activeTab() === item.id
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
              asPageTitle={space() === "ai" && activeTab() === "models"}
              contextLabel={spaceTitle()}
              label={t(msg("{{space}} section"), { space: spaceTitle() })}
              items={visibleNavItems()}
              activeTab={activeTab()}
              onSelect={selectTab}
            />
          </Show>
          <div
            id={SETTINGS_SURFACE_PANEL_ID}
            ref={(element) => {
              settingsScrollRef = element
            }}
            role={props.showDesktopSidebar === false ? undefined : "tabpanel"}
            aria-labelledby={
              props.showDesktopSidebar === false
                ? undefined
                : settingsTabId(activeTab())
            }
            data-settings-tab={activeTab()}
            data-navigation-space={space()}
            class="settings-surface-scroll native-bottom-reachability-scroll min-h-0 flex-1 overflow-auto"
          >
            <div class="v2-settings-route">
              <Suspense fallback={<SettingsSkeleton />}>
                <Show
                  when={activeTabIsVisible()}
                  fallback={
                    <div class="v2-settings-state" role="status">
                      <T>Loading…</T>
                    </div>
                  }
                >
                  <Switch
                    fallback={
                      <div class="v2-settings-state" role="status">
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
                    <Match when={activeTab() === "referrals"}>
                      {content.tabContent("referrals")}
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
                    <Match when={activeTab() === "models"}>
                      {content.tabContent("models")}
                    </Match>
                    <Match when={activeTab() === "voice"}>
                      {content.tabContent("voice")}
                    </Match>
                    <Match when={activeTab() === "storage"}>
                      {content.tabContent("storage")}
                    </Match>
                    <Match when={activeTab() === "teleport"}>
                      {content.tabContent("teleport")}
                    </Match>
                    <Match when={activeTab() === "mcp"}>
                      {content.tabContent("mcp")}
                    </Match>
                    <Match when={activeTab() === "secrets"}>
                      {content.tabContent("secrets")}
                    </Match>
                    {/* settingsNav registers this tab as "Router" and tabContent()
                    renders InferenceEndpointsSection for it, but without an arm
                    here the Switch fell through to its "not available" state —
                    a nav entry a user can reach that renders nothing. */}
                    <Match when={activeTab() === "endpoints"}>
                      {content.tabContent("endpoints")}
                    </Match>
                    <Match when={activeTab() === "developer"}>
                      {content.tabContent("developer")}
                    </Match>
                    <Match when={activeTab() === "companies"}>
                      {content.tabContent("companies")}
                    </Match>
                    <Match when={activeTab() === "import"}>
                      {content.tabContent("import")}
                    </Match>
                    <Match when={activeTab() === "passport"}>
                      {content.tabContent("passport")}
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
              </Suspense>
            </div>
          </div>
        </div>
      </div>
    </V2StudioSettingsLayout>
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
