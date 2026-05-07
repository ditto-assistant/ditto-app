// External dependencies
import {
  CreditCard,
  Crown,
  FlaskConical,
  KeyRound,
  LayoutGrid,
  MemoryStick,
  Palette,
  Settings as SettingsIcon,
  Skull,
  SlidersHorizontal,
} from "lucide-solid"
import { toast } from "sonner-solid"
// Internal utilities & hooks
import { deleteUserAccount } from "@/api/userContent"
// UI Components
import Modal, { ModalTab } from "@/components/modals/Modal"
import AppsTabContent from "@/components/modals/Settings/AppsTabContent"
import DevTabContent from "@/components/modals/Settings/DevTabContent"
import MCPKeysTabContent from "@/components/modals/Settings/MCPKeysTabContent"
import MCPServersTabContent from "@/components/modals/Settings/MCPServersTabContent"
import MemoryControlsModal from "@/components/modals/Settings/MemoryControlsModal"
import SubscriptionTabContent from "@/components/modals/Settings/SubscriptionTabContent"
import VoiceSettingsContent from "@/components/modals/Settings/VoiceSettingsContent"
// Settings Components
import ModelPreferencesModal from "@/components/model-preferences/ModelPreferencesModal"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
import { useSimulatorGate } from "@/simulator/useSimulatorGate"
import {
  DEV_API_BASE_LOCAL_STORAGE_KEY,
  isDevAPIBaseSelectionEnabled,
} from "@/lib/apiBase"

export default function Settings() {
  const { signOut, user } = useAuth()
  const { createCloseHandler } = useModal()
  const { showConfirmationDialog } = useConfirmationDialog()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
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

  const accountTabContent = (
    <div class="h-full">
      <SubscriptionTabContent section="account" />
    </div>
  )
  const personalizationTabContent = (
    <div class="h-full overflow-auto">
      <SubscriptionTabContent section="appearance" />
      <div class="mx-4 border-t" />
      <VoiceSettingsContent />
    </div>
  )
  const billingTabContent = (
    <div class="h-full">
      <SubscriptionTabContent section="billing" />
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

  // Define the tabs with icons
  const modalTabs: ModalTab[] = [
    {
      id: "general",
      label: "Account",
      content: accountTabContent,
      icon: <Crown size={16} />,
    },
    {
      id: "appearance",
      label: "Personalization",
      content: personalizationTabContent,
      icon: <Palette size={16} />,
    },
    {
      id: "billing",
      label: "Billing",
      content: billingTabContent,
      icon: <CreditCard size={16} />,
    },
    {
      id: "apps",
      label: "Apps",
      content: <AppsTabContent />,
      icon: <LayoutGrid size={16} />,
    },
    {
      id: "models",
      label: "Models",
      content: <ModelPreferencesModal />,
      icon: <SlidersHorizontal size={16} />,
    },
    {
      id: "memory",
      label: "Memory",
      content: <MemoryControlsModal />,
      icon: <MemoryStick size={16} />,
    },
    {
      id: "mcp",
      label: "MCP",
      content: mcpTabContent,
      icon: <KeyRound size={16} />,
    },
    ...(isDevAPIBaseSelectionEnabled()
      ? [
          {
            id: "dev",
            label: "Dev",
            content: <DevTabContent />,
            icon: <FlaskConical size={16} />,
          },
        ]
      : []),
    {
      id: "danger",
      label: "Danger Zone",
      content: dangerTabContent,
      customClass: "danger",
      icon: <Skull size={16} />,
    },
  ]

  const handleTabChange = (tabId: string) => {
    track("settings", { action: "navigate", context: tabId })
  }

  return (
    <Modal
      id={ModalId.settings}
      title="Settings"
      icon={<SettingsIcon class="h-5 w-5 text-green-500" />}
      tabs={modalTabs}
      defaultTabId="general"
      onTabChange={handleTabChange}
      persistTabKey="settings:lastTab"
      fixedCentered={isWidescreen()}
      initialSize={{ width: 1300, height: 850 }}
      sidebarTabs={isWidescreen()}
    />
  )
}
