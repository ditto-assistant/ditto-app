import { toast } from "sonner-solid"
import { useQueryClient } from "@tanstack/solid-query"
import { useNavigate } from "@solidjs/router"
import {
  createEffect,
  createMemo,
  For,
  JSX,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
  untrack,
} from "solid-js"
// Internal utilities & hooks
import { deleteUserAccount } from "@/api/userContent"
import AboutTabContent from "@/components/modals/Settings/AboutTabContent"
import AccountTabContent from "@/components/modals/Settings/AccountTabContent"
import AgentIntegrationsTabContent from "@/components/modals/Settings/AgentIntegrationsTabContent"
import WorkflowsSurface from "@/components/workflows/WorkflowsSurface"
import { CodeModeDocsSurface } from "@/components/automations/CodeModeDocsSurface"
import AppsTabContent from "@/components/modals/Settings/AppsTabContent"
import ConnectionsTabContent from "@/components/modals/Settings/ConnectionsTabContent"
import ArchivedTabContent from "@/components/modals/Settings/ArchivedTabContent"
import DevTabContent from "@/components/modals/Settings/DevTabContent"
import FeedbackTabContent from "@/components/modals/Settings/FeedbackTabContent"
import DittoCodeTabContent from "@/components/modals/Settings/DittoCodeTabContent"
import FriendsTabContent from "@/components/modals/Settings/FriendsTabContent"
import ImportTabContent from "@/components/modals/Settings/ImportTabContent"
import KnowledgeGraphsTabContent from "@/components/modals/Settings/KnowledgeGraphsTabContent"
import KeyboardShortcutsTabContent from "@/components/modals/Settings/KeyboardShortcutsTabContent"
import MCPKeysTabContent from "@/components/modals/Settings/MCPKeysTabContent"
import MCPServersTabContent from "@/components/modals/Settings/MCPServersTabContent"
import AdminTabContent from "@/components/modals/Settings/AdminTabContent"
import InferenceEndpointsSection from "@/components/modals/Settings/InferenceEndpointsSection"
import CompaniesTabContent from "@/components/modals/Settings/CompaniesTabContent"
import PassportTabContent from "@/components/modals/Settings/PassportTabContent"
import PreferencesTabContent from "@/components/modals/Settings/PreferencesTabContent"
import StorageTabContent from "@/components/modals/Settings/StorageTabContent"
import TeleportTabContent from "@/components/modals/Settings/TeleportTabContent"
import UsageTabContent from "@/components/modals/Settings/UsageTabContent"
import VoiceSettingsContent from "@/components/modals/Settings/VoiceSettingsContent"
// Settings Components
import ModelPreferencesModal from "@/components/model-preferences/ModelPreferencesModal"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import {
  setSettingsSurfaceTab,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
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
  FLAG_APPS,
  FLAG_CHAT_CONNECTORS,
  FLAG_COMPANIES,
  FLAG_DEDICATED_GRAPHS,
} from "@/api/features"
import { settingsNavItems } from "./settingsNav"

const SETTINGS_SURFACE_PANEL_ID = "settings-surface-panel"
const settingsTabId = (tabId: string) => `settings-tab-${tabId}`

function ShowDesktopSettingsSidebar(props: {
  when: boolean
  children: JSX.Element
}) {
  const t = useT()
  return (
    <Show when={props.when}>
      <aside
        class="hidden w-64 shrink-0 border-r border-border bg-muted/20 p-2 md:flex md:flex-col"
        aria-label={t(msg("Settings sections"))}
      >
        {props.children}
      </aside>
    </Show>
  )
}

function useSettingsContent() {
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

  // Create the account tab content.
  const generalTabContent = () => (
    <div class="h-full">
      <AccountTabContent
        onLogout={handleLogout}
        onAddAccount={handleAddAccount}
      />
    </div>
  )

  const mcpTabContent = () => (
    <div class="min-h-full">
      <MCPKeysTabContent />
      <div class="mx-4 border-t" />
      <MCPServersTabContent />
    </div>
  )

  // Create the tab content for the danger zone
  const dangerTabContent = (
    <div class="p-4 space-y-6">
      <div class="bg-destructive/10 p-4 rounded-md text-sm text-destructive">
        <p>
          <T>
            Warning: Actions in this section can result in irreversible data
            loss.
          </T>
        </p>
      </div>
      <div class="flex flex-col gap-4">
        <ModalButton
          variant="destructive"
          onClick={openDeleteDialog}
          fixedWidth
        >
          <T>DELETE ACCOUNT</T>
        </ModalButton>
      </div>
    </div>
  )

  const tabContent = (tabId: string) => {
    switch (tabId) {
      case "general":
        return generalTabContent()
      case "preferences":
        return <PreferencesTabContent />
      case "keyboard":
        return <KeyboardShortcutsTabContent />
      case "friends":
        return <FriendsTabContent />
      case "groups":
        return <KnowledgeGraphsTabContent />
      case "usage":
        return <UsageTabContent />
      case "feedback":
        return <FeedbackTabContent />
      case "apps":
        return <AppsTabContent />
      case "agents":
        return <AgentIntegrationsTabContent />
      case "workflows":
        return <WorkflowsSurface />
      case "code-mode":
        return <CodeModeDocsSurface />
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
        return mcpTabContent()
      case "endpoints":
        return <InferenceEndpointsSection />
      case "developer":
        return <AdminTabContent />
      case "companies":
        return <CompaniesTabContent />
      case "import":
        return <ImportTabContent />
      case "passport":
        return <PassportTabContent />
      case "connections":
        return <ConnectionsTabContent />
      case "dev":
        return <DevTabContent />
      case "about":
        return <AboutTabContent />
      case "danger":
        return dangerTabContent
      default:
        return generalTabContent()
    }
  }

  const handleTabChange = (tabId: string) => {
    track("settings", { action: "navigate", context: tabId })
  }

  return {
    tabContent,
    handleTabChange,
  }
}

export function SettingsSurfaceContent(props: {
  showDesktopSidebar?: boolean
}) {
  const t = useT()
  const content = useSettingsContent()
  // Feature-flag gating for the rollout: hide a tab whose flag is off for this
  // user (the backend also 403s the create actions). Staff bypass is built into
  // useFeature (the backend grants all flags to verified @omniaura.ai).
  const features = useFeatures()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const flagFor = (id: string): string | undefined =>
    id === "companies"
      ? FLAG_COMPANIES
      : id === "groups"
        ? FLAG_DEDICATED_GRAPHS
        : id === "apps" || id === "developer" || id === "endpoints"
          ? FLAG_APPS
          : id === "connections"
            ? FLAG_CHAT_CONNECTORS
            : undefined
  const featureOn = (flag: string): boolean => {
    const uid = user()?.uid
    // Query-cache projection keeps Settings nav outside the app-root Suspense
    // path during a features reset. Missing scope/cache fails closed.
    void features.dataUpdatedAt
    if (!uid) return false
    return (
      queryClient.getQueryData<{ features: Record<string, boolean> }>([
        "features",
        uid,
      ])?.features[flag] === true
    )
  }
  const visibleNavItems = createMemo(() =>
    settingsNavItems().filter((item) => {
      const flag = flagFor(item.id)
      return !flag || featureOn(flag)
    })
  )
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
        settingsScrollPositions.set(untrack(settingsSurfaceTab), scrollTop),
      onNestedMemoryChange: (key, scrollTop) =>
        nestedSettingsScrollPositions.set(
          `${untrack(settingsSurfaceTab)}:${key}`,
          scrollTop
        ),
      getNestedScrollTop: (key) =>
        nestedSettingsScrollPositions.get(
          `${untrack(settingsSurfaceTab)}:${key}`
        ),
    })
    settingsScrollGuards = guards
    guards.restoreRootScroll(
      settingsScrollPositions.get(untrack(settingsSurfaceTab))
    )
    onCleanup(() => {
      guards.dispose()
      settingsScrollGuards = undefined
    })
  })

  createEffect(
    on(
      settingsSurfaceTab,
      (tab) => {
        settingsScrollGuards?.restoreRootScroll(
          settingsScrollPositions.get(tab)
        )
      },
      { defer: true }
    )
  )

  const selectTab = (
    tabId: ReturnType<typeof settingsNavItems>[number]["id"]
  ) => {
    setSettingsSurfaceTab(tabId)
    content.handleTabChange(tabId)
  }

  const focusSettingsTab = (tabId: string) => {
    queueMicrotask(() => document.getElementById(settingsTabId(tabId))?.focus())
  }

  const handleTabListKeyDown = (event: KeyboardEvent) => {
    const items = visibleNavItems()
    const currentIndex = items.findIndex(
      (item) => item.id === settingsSurfaceTab()
    )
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
    <div class="settings-surface-content flex h-full min-h-0 bg-background text-foreground">
      <ShowDesktopSettingsSidebar when={props.showDesktopSidebar !== false}>
        <div class="px-3 py-3">
          <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Settings
          </p>
        </div>
        <nav
          class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto"
          role="tablist"
          aria-label="Settings sections"
          onKeyDown={handleTabListKeyDown}
        >
          <For each={visibleNavItems()}>
            {(item) => (
              <button
                id={settingsTabId(item.id)}
                type="button"
                role="tab"
                onClick={() => selectTab(item.id)}
                aria-selected={settingsSurfaceTab() === item.id}
                aria-controls={SETTINGS_SURFACE_PANEL_ID}
                tabIndex={settingsSurfaceTab() === item.id ? 0 : -1}
                class={cn(
                  "flex h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm font-medium transition-colors",
                  settingsSurfaceTab() === item.id
                    ? "bg-muted text-foreground ring-1 ring-border/70"
                    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                  item.customClass === "danger" && "text-destructive"
                )}
              >
                <span class="shrink-0">{item.icon}</span>
                <span class="truncate">{t(item.label)}</span>
              </button>
            )}
          </For>
        </nav>
      </ShowDesktopSettingsSidebar>
      <div class="settings-surface-panel flex min-w-0 flex-1 flex-col overflow-hidden">
        <div
          id={SETTINGS_SURFACE_PANEL_ID}
          ref={(element) => {
            settingsScrollRef = element
          }}
          role="tabpanel"
          aria-labelledby={settingsTabId(settingsSurfaceTab())}
          class="settings-surface-scroll native-bottom-reachability-scroll min-h-0 flex-1 overflow-auto"
        >
          <Switch fallback={content.tabContent("general")}>
            <Match when={settingsSurfaceTab() === "general"}>
              {content.tabContent("general")}
            </Match>
            <Match when={settingsSurfaceTab() === "preferences"}>
              {content.tabContent("preferences")}
            </Match>
            <Match when={settingsSurfaceTab() === "keyboard"}>
              {content.tabContent("keyboard")}
            </Match>
            <Match when={settingsSurfaceTab() === "friends"}>
              {content.tabContent("friends")}
            </Match>
            <Match when={settingsSurfaceTab() === "groups"}>
              {content.tabContent("groups")}
            </Match>
            <Match when={settingsSurfaceTab() === "usage"}>
              {content.tabContent("usage")}
            </Match>
            <Match when={settingsSurfaceTab() === "feedback"}>
              {content.tabContent("feedback")}
            </Match>
            <Match when={settingsSurfaceTab() === "apps"}>
              {content.tabContent("apps")}
            </Match>
            <Match when={settingsSurfaceTab() === "agents"}>
              {content.tabContent("agents")}
            </Match>
            <Match when={settingsSurfaceTab() === "workflows"}>
              {content.tabContent("workflows")}
            </Match>
            <Match when={settingsSurfaceTab() === "code-mode"}>
              {content.tabContent("code-mode")}
            </Match>
            <Match when={settingsSurfaceTab() === "archived"}>
              {content.tabContent("archived")}
            </Match>
            <Match when={settingsSurfaceTab() === "ditto-code"}>
              {content.tabContent("ditto-code")}
            </Match>
            <Match when={settingsSurfaceTab() === "models"}>
              {content.tabContent("models")}
            </Match>
            <Match when={settingsSurfaceTab() === "voice"}>
              {content.tabContent("voice")}
            </Match>
            <Match when={settingsSurfaceTab() === "storage"}>
              {content.tabContent("storage")}
            </Match>
            <Match when={settingsSurfaceTab() === "teleport"}>
              {content.tabContent("teleport")}
            </Match>
            <Match when={settingsSurfaceTab() === "mcp"}>
              {content.tabContent("mcp")}
            </Match>
            <Match when={settingsSurfaceTab() === "endpoints"}>
              {content.tabContent("endpoints")}
            </Match>
            <Match when={settingsSurfaceTab() === "developer"}>
              {content.tabContent("developer")}
            </Match>
            <Match when={settingsSurfaceTab() === "companies"}>
              {content.tabContent("companies")}
            </Match>
            <Match when={settingsSurfaceTab() === "import"}>
              {content.tabContent("import")}
            </Match>
            <Match when={settingsSurfaceTab() === "passport"}>
              {content.tabContent("passport")}
            </Match>
            <Match when={settingsSurfaceTab() === "connections"}>
              {content.tabContent("connections")}
            </Match>
            <Match
              when={settingsSurfaceTab() === "dev" && isDevSettingsTabVisible()}
            >
              {content.tabContent("dev")}
            </Match>
            <Match when={settingsSurfaceTab() === "about"}>
              {content.tabContent("about")}
            </Match>
            <Match when={settingsSurfaceTab() === "danger"}>
              {content.tabContent("danger")}
            </Match>
          </Switch>
        </div>
      </div>
    </div>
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
      const rootGuard = guards.get(root)
      if (savedScrollTop > 0 && rootGuard) {
        root.scrollTop = savedScrollTop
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
