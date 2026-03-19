// External dependencies
import { deleteUser, getAuth } from "firebase/auth"
import {
  Crown,
  KeyRound,
  LayoutGrid,
  MemoryStick,
  MessageSquareMore,
  Server,
  Settings as SettingsIcon,
  Skull,
  SlidersHorizontal,
  Volume2,
} from "lucide-solid"
import { toast } from "sonner-solid"
// Internal utilities & hooks
import { deleteUserAccount } from "@/api/userContent"
// UI Components
import Modal, { ModalTab } from "@/components/modals/Modal"
import AppsTabContent from "@/components/modals/Settings/AppsTabContent"
import { ChatCustomizationSettings } from "@/components/ChatCustomizationSettings"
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
import { clearStorage } from "@/lib/deviceId"

export default function Settings() {
  const { signOut, user } = useAuth()
  const auth = getAuth()
  const { createCloseHandler } = useModal()
  const { showConfirmationDialog } = useConfirmationDialog()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  const closeModal = createCloseHandler(ModalId.settings)

  const handleLogout = () => {
    // Preserve keys that should survive logout (user prefs and local-only data)
    const keysToPreserve = ["hasSeenTOS"]
    const preserved: Record<string, string> = {}
    for (const key of keysToPreserve) {
      const value = localStorage.getItem(key)
      if (value !== null) preserved[key] = value
    }
    clearStorage()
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

    const openReauthenticationDialog = () =>
      showConfirmationDialog({
        title: "Re-authentication Required",
        content:
          "For security reasons, you need to sign in again before deleting your account. Would you like to sign out now?",
        confirmLabel: "Sign Out",
        cancelLabel: "Cancel",
        onConfirm: handleLogout,
        variant: "default",
      })

    try {
      const currentUser = auth.currentUser
      if (!currentUser) {
        throw new Error("Firebase auth user not found")
      }

      const metadata = currentUser.metadata
      // Handle case where lastSignInTime might be undefined
      const lastSignInTime = metadata.lastSignInTime
        ? new Date(metadata.lastSignInTime).getTime()
        : 0
      const now = new Date().getTime()
      const fiveMinutes = 5 * 60 * 1000

      if (now - lastSignInTime > fiveMinutes) {
        openReauthenticationDialog()
        return
      }

      // Delete user data from backend first (while still authenticated)
      const result = await deleteUserAccount()
      if (result instanceof Error) {
        console.error("Error deleting user data:", result)
        toast.error("Failed to delete user data")
        return
      }

      // Then delete the Firebase user account
      await deleteUser(currentUser)
      clearStorage()
      closeModal()
    } catch (error: unknown) {
      if (error instanceof Error) {
        console.error("Error deleting account: ", error)
        if (error.message === "auth/requires-recent-login") {
          openReauthenticationDialog()
        } else {
          toast.error(`Error deleting account: ${error.message}`)
        }
      } else {
        console.error("Error deleting account: ", error)
      }
    }
  }

  const openDeleteDialog = () => {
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

  // Create the combined general and subscription tab content
  const generalTabContent = (
    <div class="h-full">
      <SubscriptionTabContent />
    </div>
  )

  const chatTabContent = (
    <div class="p-4">
      <ChatCustomizationSettings />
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
      content: generalTabContent,
      icon: <Crown size={16} />,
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
      id: "voice",
      label: "Voice",
      content: <VoiceSettingsContent />,
      icon: <Volume2 size={16} />,
    },
    {
      id: "chat",
      label: "Chat",
      content: chatTabContent,
      icon: <MessageSquareMore size={16} />,
    },
    {
      id: "mcp",
      label: "MCP Keys",
      content: <MCPKeysTabContent />,
      icon: <KeyRound size={16} />,
    },
    {
      id: "mcp-servers",
      label: "MCP Servers",
      content: <MCPServersTabContent />,
      icon: <Server size={16} />,
    },
    {
      id: "apps",
      label: "Apps",
      content: <AppsTabContent />,
      icon: <LayoutGrid size={16} />,
    },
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
    />
  )
}
