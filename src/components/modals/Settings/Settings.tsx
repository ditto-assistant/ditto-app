// External dependencies
import { Settings as SettingsIcon } from "lucide-solid"
import { toast } from "sonner-solid"
import { For, JSX, Match, Show, Switch } from "solid-js"
// Internal utilities & hooks
import { deleteUserAccount } from "@/api/userContent"
// UI Components
import Modal, { ModalTab } from "@/components/modals/Modal"
import AccountTabContent from "@/components/modals/Settings/AccountTabContent"
import AgentIntegrationsTabContent from "@/components/modals/Settings/AgentIntegrationsTabContent"
import APIKeysTabContent from "@/components/modals/Settings/APIKeysTabContent"
import AppsTabContent from "@/components/modals/Settings/AppsTabContent"
import DevTabContent from "@/components/modals/Settings/DevTabContent"
import MCPKeysTabContent from "@/components/modals/Settings/MCPKeysTabContent"
import MCPServersTabContent from "@/components/modals/Settings/MCPServersTabContent"
import MemoryControlsModal from "@/components/modals/Settings/MemoryControlsModal"
import VoiceSettingsContent from "@/components/modals/Settings/VoiceSettingsContent"
import PersonalitySidebarContent from "@/components/PersonalitySidebarContent"
// Settings Components
import ModelPreferencesModal from "@/components/model-preferences/ModelPreferencesModal"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import {
  setSettingsSurfaceTab,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
import { useSimulatorGate } from "@/simulator/useSimulatorGate"
import { DEV_API_BASE_LOCAL_STORAGE_KEY } from "@/lib/apiBase"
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
  const { createCloseHandler } = useModal()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { gate, isSimulator } = useSimulatorGate()
  const closeModal = createCloseHandler(ModalId.settings)

  const handleLogout = () => {
    // Preserve keys that should survive logout (user prefs and local-only data)
    const keysToPreserve = ["hasSeenTOS", DEV_API_BASE_LOCAL_STORAGE_KEY]
    const preserved: Record<string, string> = {}
    for (const key of keysToPreserve) {
      const value = localStorage.getItem(key)
      if (value !== null) preserved[key] = value
    }
    localStorage.clear()
    for (const [key, value] of Object.entries(preserved)) {
      localStorage.setItem(key, value)
    }
    signOut()
    closeModal()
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
      <AccountTabContent />
    </div>
  )

  const mcpTabContent = (
    <div class="h-full overflow-auto">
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
      case "apps":
        return <AppsTabContent />
      case "agents":
        return <AgentIntegrationsTabContent />
      case "api-keys":
        return <APIKeysTabContent />
      case "models":
        return <ModelPreferencesModal />
      case "memory":
        return <MemoryControlsModal />
      case "voice":
        return <VoiceSettingsContent />
      case "personality":
        return <PersonalitySidebarContent />
      case "mcp":
        return mcpTabContent
      case "dev":
        return <DevTabContent />
      case "danger":
        return dangerTabContent
      default:
        return generalTabContent
    }
  }

  const modalTabs: ModalTab[] = settingsNavItems().map((item) => ({
    id: item.id,
    label: item.label,
    content: tabContent(item.id),
    customClass: item.customClass,
    icon: item.icon,
  }))

  const handleTabChange = (tabId: string) => {
    track("settings", { action: "navigate", context: tabId })
  }

  return {
    modalTabs,
    tabContent,
    handleTabChange,
  }
}

export function SettingsSurfaceContent(props: {
  showDesktopSidebar?: boolean
}) {
  const content = useSettingsContent()

  const selectTab = (
    tabId: ReturnType<typeof settingsNavItems>[number]["id"]
  ) => {
    setSettingsSurfaceTab(tabId)
    content.handleTabChange(tabId)
  }

  return (
    <div class="flex h-full min-h-0 bg-background text-foreground">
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
      <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div class="flex gap-2 overflow-x-auto border-b border-border p-2 md:hidden">
          <For each={settingsNavItems()}>
            {(item) => (
              <button
                type="button"
                onClick={() => selectTab(item.id)}
                class={cn(
                  "inline-flex h-9 shrink-0 items-center gap-2 rounded-md border px-3 text-sm font-medium",
                  settingsSurfaceTab() === item.id
                    ? "border-primary/60 bg-accent text-foreground"
                    : "border-border bg-muted/20 text-muted-foreground"
                )}
              >
                <span class="shrink-0">{item.icon}</span>
                <span>{item.label}</span>
              </button>
            )}
          </For>
        </div>
        <div class="min-h-0 flex-1 overflow-auto">
          <Switch fallback={content.tabContent("general")}>
            <Match when={settingsSurfaceTab() === "general"}>
              {content.tabContent("general")}
            </Match>
            <Match when={settingsSurfaceTab() === "apps"}>
              {content.tabContent("apps")}
            </Match>
            <Match when={settingsSurfaceTab() === "agents"}>
              {content.tabContent("agents")}
            </Match>
            <Match when={settingsSurfaceTab() === "api-keys"}>
              {content.tabContent("api-keys")}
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
            <Match when={settingsSurfaceTab() === "personality"}>
              {content.tabContent("personality")}
            </Match>
            <Match when={settingsSurfaceTab() === "mcp"}>
              {content.tabContent("mcp")}
            </Match>
            <Match when={settingsSurfaceTab() === "dev"}>
              {content.tabContent("dev")}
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

export default function Settings() {
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  const content = useSettingsContent()

  return (
    <Modal
      id={ModalId.settings}
      title="Settings"
      icon={<SettingsIcon class="h-5 w-5 text-primary" />}
      tabs={content.modalTabs}
      defaultTabId="general"
      onTabChange={content.handleTabChange}
      persistTabKey="settings:lastTab"
      fixedCentered={isWidescreen()}
      initialSize={{ width: 1300, height: 850 }}
      sidebarTabs={isWidescreen()}
    />
  )
}
