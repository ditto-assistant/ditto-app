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
} from "solid-js"
// Internal utilities & hooks
import { deleteUserAccount } from "@/api/userContent"
import AboutTabContent from "@/components/modals/Settings/AboutTabContent"
import AccountTabContent from "@/components/modals/Settings/AccountTabContent"
import AgentIntegrationsTabContent from "@/components/modals/Settings/AgentIntegrationsTabContent"
import AutomationsSurface from "@/components/automations/AutomationsSurface"
import RecipesSurface from "@/components/recipes/RecipesSurface"
import { CodeModeDocsSurface } from "@/components/automations/CodeModeDocsSurface"
import AppsTabContent, {
  AppsInlineContent,
} from "@/components/modals/Settings/AppsTabContent"
import ArchivedTabContent from "@/components/modals/Settings/ArchivedTabContent"
import DevTabContent from "@/components/modals/Settings/DevTabContent"
import DittoCodeTabContent from "@/components/modals/Settings/DittoCodeTabContent"
import FriendsTabContent from "@/components/modals/Settings/FriendsTabContent"
import ImportTabContent from "@/components/modals/Settings/ImportTabContent"
import KnowledgeGraphsTabContent from "@/components/modals/Settings/KnowledgeGraphsTabContent"
import MCPKeysTabContent from "@/components/modals/Settings/MCPKeysTabContent"
import MCPServersTabContent from "@/components/modals/Settings/MCPServersTabContent"
import MemoryControlsModal from "@/components/modals/Settings/MemoryControlsModal"
import AdminReviewTabContent, {
  isOmniauraEmail,
} from "@/components/modals/Settings/AdminReviewTabContent"
import AdminTabContent from "@/components/modals/Settings/AdminTabContent"
import CompaniesTabContent from "@/components/modals/Settings/CompaniesTabContent"
import PassportTabContent from "@/components/modals/Settings/PassportTabContent"
import PreferencesTabContent, {
  PreferencesInlineContent,
} from "@/components/modals/Settings/PreferencesTabContent"
import StorageTabContent from "@/components/modals/Settings/StorageTabContent"
import UsageTabContent, {
  UsageInlineContent,
} from "@/components/modals/Settings/UsageTabContent"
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
import { track } from "@/lib/analytics"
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

function ShowDesktopSettingsSidebar(props: {
  when: boolean
  children: JSX.Element
}) {
  return (
    <Show when={props.when}>
      <aside
        class="hidden w-64 shrink-0 border-r border-border bg-muted/20 p-2 md:flex md:flex-col"
        aria-label="Settings sections"
      >
        {props.children}
      </aside>
    </Show>
  )
}

function useSettingsContent() {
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
        "You are not currently signed in. Please sign in and try again."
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
      toast.error(`Error deleting account: ${result.message}`)
      return
    }

    console.log("Account deletion scheduled:", result.id)
    toast.success("Account deletion scheduled. Signing you out…")
    handleLogout()
  }

  const openDeleteDialog = () => {
    if (isSimulator) return gate()
    showConfirmationDialog({
      title: "Confirm Account Deletion",
      content:
        "Are you sure you want to delete your account? This action cannot be undone.",
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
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
          Warning: Actions in this section can result in irreversible data loss.
        </p>
      </div>
      <div class="flex flex-col gap-4">
        <ModalButton
          variant="destructive"
          onClick={openDeleteDialog}
          fixedWidth
        >
          DELETE ACCOUNT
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
      case "friends":
        return <FriendsTabContent />
      case "graphs":
        return <KnowledgeGraphsTabContent />
      case "usage":
        return <UsageTabContent />
      case "apps":
        return <AppsTabContent />
      case "agents":
        return <AgentIntegrationsTabContent />
      case "automations":
        return <AutomationsSurface />
      case "recipes":
        return <RecipesSurface />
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
      case "admin":
        return <AdminReviewTabContent />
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
  const content = useSettingsContent()
  // Staff-only tabs (omniauraOnly) are hidden from the nav for everyone else;
  // their content also self-guards so a deep link can't bypass this. Gate on the
  // VERIFIED Firebase identity (matches the backend's RequireOmniauraAdmin) — NOT
  // the mutable Ditto profile email, which can read @omniaura.ai even when you're
  // signed in via a different account (e.g. a personal account that owns the
  // @omniaura company).
  const { user: authUser } = useAuth()
  const isStaff = createMemo(() => {
    const u = authUser()
    return !!u?.emailVerified && isOmniauraEmail(u.email)
  })
  // Feature-flag gating for the rollout: hide a tab whose flag is off for this
  // user (the backend also 403s the create actions). Staff bypass is built into
  // useFeature (the backend grants all flags to verified @omniaura.ai).
  const features = useFeatures()
  const flagFor = (id: string): string | undefined =>
    id === "companies"
      ? FLAG_COMPANIES
      : id === "graphs"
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
      if (item.omniauraOnly && !isStaff()) return false
      const flag = flagFor(item.id)
      return !flag || featureOn(flag)
    })
  )
  let settingsScrollRef: HTMLDivElement | undefined
  let settingsScrollGuards:
    | ReturnType<typeof installSettingsScrollResetGuards>
    | undefined

  createEffect(() => {
    const element = settingsScrollRef
    if (!element) return
    settingsScrollGuards = installSettingsScrollResetGuards(element)
    onCleanup(() => {
      settingsScrollGuards?.dispose()
      settingsScrollGuards = undefined
    })
  })

  createEffect(
    on(
      settingsSurfaceTab,
      () => {
        settingsScrollGuards?.reset(0)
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
                <span class="truncate">{item.label}</span>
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
            <Match when={settingsSurfaceTab() === "friends"}>
              {content.tabContent("friends")}
            </Match>
            <Match when={settingsSurfaceTab() === "graphs"}>
              {content.tabContent("graphs")}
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
            <Match when={settingsSurfaceTab() === "automations"}>
              {content.tabContent("automations")}
            </Match>
            <Match when={settingsSurfaceTab() === "recipes"}>
              {content.tabContent("recipes")}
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
            <Match when={settingsSurfaceTab() === "admin"}>
              {content.tabContent("admin")}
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
            <Match when={settingsSurfaceTab() === "dev"}>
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

const SETTINGS_SCROLL_GUARD_SELECTOR = "[data-scroll-reset-guard]"

function installSettingsScrollResetGuards(root: HTMLElement) {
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
        guards.set(element, installScrollResetGuard(element))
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
    reset: (scrollTop = 0) => {
      for (const guard of guards.values()) {
        guard.reset(scrollTop)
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

export function SettingsInlineTabContent(props: {
  tab: ReturnType<typeof settingsNavItems>[number]["id"]
  target?: string
}) {
  const content = useSettingsContent()
  const normalizedTarget = () =>
    props.target?.trim().toLowerCase().replace(/_/g, "-") ?? ""
  const isMCPServerTarget = () =>
    normalizedTarget().includes("server") ||
    normalizedTarget().includes("custom-mcp")
  const isMCPKeyTarget = () =>
    normalizedTarget().includes("key") ||
    normalizedTarget().includes("token") ||
    normalizedTarget().includes("bearer")

  return (
    <div class="settings-inline-tab-content">
      <Switch fallback={content.tabContent(props.tab)}>
        <Match when={props.tab === "preferences"}>
          <PreferencesInlineContent target={props.target} />
        </Match>
        <Match when={props.tab === "usage"}>
          <UsageInlineContent target={props.target} />
        </Match>
        <Match when={props.tab === "apps"}>
          <AppsInlineContent target={props.target} />
        </Match>
        <Match when={props.tab === "mcp" && isMCPServerTarget()}>
          <MCPServersTabContent
            autoOpenCreate={normalizedTarget().includes("create")}
          />
        </Match>
        <Match when={props.tab === "mcp" && isMCPKeyTarget()}>
          <MCPKeysTabContent
            autoOpenCreate={normalizedTarget().includes("create")}
            target={props.target}
          />
        </Match>
        <Match when={props.tab === "mcp"}>
          <MCPKeysTabContent target={props.target} />
        </Match>
      </Switch>
    </div>
  )
}

export default SettingsSurfaceContent
