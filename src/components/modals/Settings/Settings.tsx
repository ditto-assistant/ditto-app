import { toast } from "sonner-solid"
import {
  createEffect,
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
import AppsTabContent from "@/components/modals/Settings/AppsTabContent"
import ArchivedTabContent from "@/components/modals/Settings/ArchivedTabContent"
import DevTabContent from "@/components/modals/Settings/DevTabContent"
import DittoCodeTabContent from "@/components/modals/Settings/DittoCodeTabContent"
import FriendsTabContent from "@/components/modals/Settings/FriendsTabContent"
import ImportTabContent from "@/components/modals/Settings/ImportTabContent"
import KnowledgeGraphsTabContent from "@/components/modals/Settings/KnowledgeGraphsTabContent"
import MCPKeysTabContent from "@/components/modals/Settings/MCPKeysTabContent"
import MCPServersTabContent from "@/components/modals/Settings/MCPServersTabContent"
import MemoryControlsModal from "@/components/modals/Settings/MemoryControlsModal"
import AdminTabContent from "@/components/modals/Settings/AdminTabContent"
import PassportTabContent from "@/components/modals/Settings/PassportTabContent"
import PreferencesTabContent from "@/components/modals/Settings/PreferencesTabContent"
import UsageTabContent from "@/components/modals/Settings/UsageTabContent"
import VoiceSettingsContent from "@/components/modals/Settings/VoiceSettingsContent"
// Settings Components
import ModelPreferencesModal from "@/components/model-preferences/ModelPreferencesModal"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import {
  setSettingsSurfaceTab,
  settingsFocusRequest,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { track } from "@/lib/analytics"
import { installScrollResetGuard } from "@/lib/scroll-reset-guard"
import type { SettingsFocusTarget } from "@/lib/settingsTargets"
import { useSimulatorGate } from "@/simulator/useSimulatorGate"
import { cn } from "@/lib/utils"
import { settingsNavItems } from "./settingsNav"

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
  const { signOut, user } = useAuth()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { gate, isSimulator } = useSimulatorGate()

  const handleLogout = () => {
    signOut()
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
      <AccountTabContent onLogout={handleLogout} />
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
      <div
        class="flex flex-col gap-4"
        data-settings-focus="danger.delete-account"
        tabIndex={-1}
      >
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
      case "mcp":
        return mcpTabContent
      case "developer":
        return <AdminTabContent />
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

  createEffect(
    on(
      settingsFocusRequest,
      (request) => {
        if (!request) return
        scheduleSettingsFocus(settingsScrollRef, request.target)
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

  return (
    <div class="settings-surface-content flex h-full min-h-0 text-foreground">
      <ShowDesktopSettingsSidebar when={props.showDesktopSidebar !== false}>
        <div class="px-3 py-3">
          <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Settings
          </p>
        </div>
        <nav class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          <For each={settingsNavItems()}>
            {(item) => (
              <button
                type="button"
                onClick={() => selectTab(item.id)}
                class={cn(
                  "flex h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm font-medium transition-colors",
                  settingsSurfaceTab() === item.id
                    ? "bg-muted text-foreground ring-1 ring-border/70"
                    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                  item.customClass === "danger" && "text-destructive"
                )}
                aria-current={
                  settingsSurfaceTab() === item.id ? "page" : undefined
                }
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
          ref={(element) => {
            settingsScrollRef = element
          }}
          class="settings-surface-scroll min-h-0 flex-1 overflow-auto"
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
            <Match when={settingsSurfaceTab() === "mcp"}>
              {content.tabContent("mcp")}
            </Match>
            <Match when={settingsSurfaceTab() === "developer"}>
              {content.tabContent("developer")}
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

export default SettingsSurfaceContent

const SETTINGS_FOCUS_ATTEMPTS = 8
const SETTINGS_FOCUS_SELECTOR = (target: SettingsFocusTarget) =>
  `[data-settings-focus="${target}"]`

function scheduleSettingsFocus(
  root: HTMLElement | undefined,
  target: SettingsFocusTarget
) {
  if (typeof window === "undefined") return

  let attempts = 0
  const focus = () => {
    attempts += 1
    const element = root?.querySelector<HTMLElement>(
      SETTINGS_FOCUS_SELECTOR(target)
    )

    if (element) {
      element.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: "smooth",
      })
      element.focus({ preventScroll: true })
      element.animate?.(
        [
          {
            outlineColor: "color-mix(in oklch, var(--primary) 0%, transparent)",
            boxShadow:
              "0 0 0 0 color-mix(in oklch, var(--primary) 0%, transparent)",
          },
          {
            outlineColor:
              "color-mix(in oklch, var(--primary) 65%, transparent)",
            boxShadow:
              "0 0 0 4px color-mix(in oklch, var(--primary) 18%, transparent)",
          },
          {
            outlineColor: "color-mix(in oklch, var(--primary) 0%, transparent)",
            boxShadow:
              "0 0 0 0 color-mix(in oklch, var(--primary) 0%, transparent)",
          },
        ],
        {
          duration: 900,
          easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        }
      )
      return
    }

    if (attempts < SETTINGS_FOCUS_ATTEMPTS) {
      window.setTimeout(focus, attempts < 2 ? 0 : 80)
    }
  }

  window.requestAnimationFrame(() => window.requestAnimationFrame(focus))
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
