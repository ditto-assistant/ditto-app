import { toast } from "sonner-solid"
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
import ArchivedTabContent from "@/components/modals/Settings/ArchivedTabContent"
import DevTabContent from "@/components/modals/Settings/DevTabContent"
import DittoCodeTabContent from "@/components/modals/Settings/DittoCodeTabContent"
import FriendsTabContent from "@/components/modals/Settings/FriendsTabContent"
import ImportTabContent from "@/components/modals/Settings/ImportTabContent"
import KnowledgeGraphsTabContent from "@/components/modals/Settings/KnowledgeGraphsTabContent"
import KeyboardShortcutsTabContent from "@/components/modals/Settings/KeyboardShortcutsTabContent"
import MCPKeysTabContent from "@/components/modals/Settings/MCPKeysTabContent"
import MCPServersTabContent from "@/components/modals/Settings/MCPServersTabContent"
import MemoryControlsModal from "@/components/modals/Settings/MemoryControlsModal"
import AdminTabContent from "@/components/modals/Settings/AdminTabContent"
import CompaniesTabContent from "@/components/modals/Settings/CompaniesTabContent"
import PassportTabContent from "@/components/modals/Settings/PassportTabContent"
import PreferencesTabContent from "@/components/modals/Settings/PreferencesTabContent"
import StorageTabContent from "@/components/modals/Settings/StorageTabContent"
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
  FLAG_COMPANIES,
  FLAG_DEDICATED_GRAPHS,
} from "@/api/features"
import { settingsNavItems } from "./settingsNav"

const SETTINGS_SURFACE_PANEL_ID = "settings-surface-panel"
const settingsTabId = (tabId: string) => `settings-tab-${tabId}`
// The mobile tab strip renders the same tabs as the desktop sidebar, so its
// buttons need their own id namespace to keep ids unique when both are in the
// DOM (the strip is CSS-hidden on md+, the sidebar on <md).
const settingsMobileTabId = (tabId: string) => `settings-mobile-tab-${tabId}`

// The mobile strip's horizontal scroll survives a full remount of the settings
// surface: a background refetch (e.g. features/entitlements refetching on window
// focus) can briefly suspend the app-wide boundary, which re-inserts the whole
// `.settings-surface-content` subtree and resets the strip's scrollLeft to 0.
// The tabpanel papers over the same remount for its *vertical* scroll via
// installSettingsScrollResetGuards; this is the strip's horizontal analog.
// Persisted at module scope so it outlives that remount.
let lastMobileTabsScrollLeft = 0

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
  const generalTabContent = (
    <div class="h-full">
      <AccountTabContent
        onLogout={handleLogout}
        onAddAccount={handleAddAccount}
      />
    </div>
  )

  const mcpTabContent = (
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
        return generalTabContent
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
      case "memory":
        return <MemoryControlsModal />
      case "voice":
        return <VoiceSettingsContent />
      case "storage":
        return <StorageTabContent />
      case "mcp":
        return mcpTabContent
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
        return generalTabContent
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
  const flagFor = (id: string): string | undefined =>
    id === "companies"
      ? FLAG_COMPANIES
      : id === "groups"
        ? FLAG_DEDICATED_GRAPHS
        : id === "apps" || id === "developer"
          ? FLAG_APPS
          : undefined
  const featureOn = (flag: string): boolean =>
    features.isLoading || features.isPending
      ? false
      : features.data?.features?.[flag] === true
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
  onCleanup(() => settingsScrollPositions.dispose())

  createEffect(() => {
    const element = settingsScrollRef
    if (!element) return
    const guards = installSettingsScrollResetGuards(element, {
      // The guard only reports user-intended positions (it swallows the
      // programmatic resets it reverts), so this feed is safe to persist as-is.
      onRootMemoryChange: (scrollTop) =>
        settingsScrollPositions.set(untrack(settingsSurfaceTab), scrollTop),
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

  const focusSettingsTab = (elementId: string) => {
    queueMicrotask(() => document.getElementById(elementId)?.focus())
  }

  // Shared roving-focus keyboard handler for both settings tablists (desktop
  // sidebar + mobile strip); `idFor` picks the id namespace to move focus in.
  const makeTabListKeyDownHandler =
    (idFor: (tabId: string) => string) => (event: KeyboardEvent) => {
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
      focusSettingsTab(idFor(nextTab.id))
    }

  const handleTabListKeyDown = makeTabListKeyDownHandler(settingsTabId)
  const handleMobileTabListKeyDown =
    makeTabListKeyDownHandler(settingsMobileTabId)

  // Keep the active tab visible inside the mobile strip (no-op on md+, where
  // the strip is display:none, and when the element isn't mounted yet).
  // Deferred a frame: on first mount (lazy-loaded surface) the effect fires
  // before the strip has its final layout, and scrollIntoView would no-op.
  createEffect(() => {
    const activeTab = settingsSurfaceTab()
    requestAnimationFrame(() => {
      document
        .getElementById(settingsMobileTabId(activeTab))
        ?.scrollIntoView({ inline: "nearest", block: "nearest" })
    })
  })

  // Preserve the strip's horizontal scroll across surface re-inserts (see
  // lastMobileTabsScrollLeft above). Remember the user's position on scroll and
  // restore it when the surface subtree is re-inserted or the tab is resumed
  // from the background — the events/mutations that reset it.
  let mobileTabsScrollRef: HTMLElement | undefined
  const rememberMobileTabsScroll = () => {
    if (mobileTabsScrollRef) {
      lastMobileTabsScrollLeft = mobileTabsScrollRef.scrollLeft
    }
  }
  createEffect(() => {
    const element = mobileTabsScrollRef
    if (!element) return
    const restore = () => {
      const target = lastMobileTabsScrollLeft
      if (target <= 0) return
      // The re-insert that clobbers scrollLeft can land a frame or two after the
      // triggering event/mutation, so re-assert across two frames.
      requestAnimationFrame(() => {
        if (element.scrollLeft !== target) element.scrollLeft = target
        requestAnimationFrame(() => {
          if (element.scrollLeft !== target) element.scrollLeft = target
        })
      })
    }
    // A surface remount re-inserts `.settings-surface-content` as a direct child
    // of `.main-surface-body`; observe that so any refetch-driven re-insert
    // restores scroll, not just focus-triggered ones.
    const surface = element.closest(".main-surface-body") ?? document.body
    const reinsertObserver = new MutationObserver(restore)
    reinsertObserver.observe(surface, { childList: true })
    window.addEventListener("focus", restore)
    window.addEventListener("pageshow", restore)
    document.addEventListener("visibilitychange", restore)
    restore()
    onCleanup(() => {
      reinsertObserver.disconnect()
      window.removeEventListener("focus", restore)
      window.removeEventListener("pageshow", restore)
      document.removeEventListener("visibilitychange", restore)
    })
  })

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
        {/* Mobile-only tab strip: on <md the settings nav lives in the app
            sidebar drawer, which closes after every selection — this strip
            keeps all tabs one tap away. Hidden on md+ (desktop keeps the
            sidebar nav unchanged). It sits above the scrollable tabpanel, so
            it stays pinned while the panel content scrolls. */}
        <div class="settings-mobile-tabs shrink-0 border-b border-border bg-background md:hidden">
          <nav
            ref={(element) => {
              mobileTabsScrollRef = element
            }}
            role="tablist"
            aria-label="Settings sections"
            aria-orientation="horizontal"
            onKeyDown={handleMobileTabListKeyDown}
            onScroll={rememberMobileTabsScroll}
            class="settings-mobile-tabs-scroll flex items-stretch gap-1 overflow-x-auto px-2 py-1.5"
            style={{
              /* Hide the horizontal scrollbar but keep scrollability */
              "scrollbar-width": "none" /* Firefox + Chromium 121+ */,
              "-ms-overflow-style": "none" /* IE/Edge */,
            }}
          >
            <For each={visibleNavItems()}>
              {(item) => (
                <button
                  id={settingsMobileTabId(item.id)}
                  type="button"
                  role="tab"
                  onClick={() => selectTab(item.id)}
                  aria-selected={settingsSurfaceTab() === item.id}
                  aria-controls={SETTINGS_SURFACE_PANEL_ID}
                  tabIndex={settingsSurfaceTab() === item.id ? 0 : -1}
                  class={cn(
                    "flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
                    settingsSurfaceTab() === item.id
                      ? "bg-muted text-foreground ring-1 ring-border/70"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                    item.customClass === "danger" && "text-destructive"
                  )}
                >
                  <span class="shrink-0">{item.icon}</span>
                  <span>{t(item.label)}</span>
                </button>
              )}
            </For>
          </nav>
          {/* WebKit (iOS Safari) has no scrollbar-width; hide it explicitly */}
          <style>{`
            .settings-mobile-tabs-scroll::-webkit-scrollbar {
              display: none;
            }
          `}</style>
        </div>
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
            <Match when={settingsSurfaceTab() === "memory"}>
              {content.tabContent("memory")}
            </Match>
            <Match when={settingsSurfaceTab() === "voice"}>
              {content.tabContent("voice")}
            </Match>
            <Match when={settingsSurfaceTab() === "storage"}>
              {content.tabContent("storage")}
            </Match>
            <Match when={settingsSurfaceTab() === "mcp"}>
              {content.tabContent("mcp")}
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
  options: { onRootMemoryChange?: (scrollTop: number) => void } = {}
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
        guards.set(
          element,
          installScrollResetGuard(
            element,
            element === root
              ? { onMemoryChange: options.onRootMemoryChange }
              : undefined
          )
        )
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
      for (const guard of guards.values()) {
        guard.reset(0)
      }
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
