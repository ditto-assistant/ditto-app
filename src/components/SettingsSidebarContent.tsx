import { deleteUser, getAuth } from "firebase/auth"
import {
  ChevronDown,
  ChevronRight,
  CreditCard,
  Crown,
  Edit3,
  LogOut,
  MemoryStick,
  Moon,
  Palette,
  Settings,
  Skull,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Zap,
} from "lucide-solid"
import { Component, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import { deleteUserAccount } from "@/api/userContent"
import MemoryControlsModal from "@/components/modals/Settings/MemoryControlsModal"
import { useTheme } from "@/components/theme-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useFontSize } from "@/hooks/useFontSize"
import { ModalId, useModal } from "@/hooks/useModal"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useSubscriptionTiers } from "@/hooks/useSubscriptionTiers"
import { useUser } from "@/hooks/useUser"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import { APP_VERSION, clearStorage } from "@/lib/deviceId"
import { formatLargeNumber } from "@/lib/formatNumber"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"

const FONT_SIZE_OPTIONS = ["small", "medium", "large"] as const

/**
 * Settings sidebar content optimized for narrow sidebar layout.
 * Uses collapsible sections instead of tabs for better UX in vertical space.
 */
const SettingsSidebarContent: Component = () => {
  const { signOut, user } = useAuth()
  const auth = getAuth()
  const { showConfirmationDialog } = useConfirmationDialog()
  const { setLeftSidebarOpen } = useSettingsSidebar()
  const { effectiveTheme, setTheme } = useTheme()
  const { fontSize, setFontSize } = useFontSize()
  const userQuery = useUser()
  const subscriptionQuery = useSubscriptionTiers()
  const userAvatar = useUserAvatar()
  const modelPrefs = useModelPreferences()
  const modal = useModal()

  // Collapsible section states
  const [displayOpen, setDisplayOpen] = createSignal(false)
  const [memoryOpen, setMemoryOpen] = createSignal(false)
  const [dangerOpen, setDangerOpen] = createSignal(false)

  const handleLogout = () => {
    const hasSeenTOS = localStorage.getItem("hasSeenTOS")
    localStorage.clear()
    if (hasSeenTOS) {
      localStorage.setItem("hasSeenTOS", hasSeenTOS)
    }
    signOut()
    setLeftSidebarOpen(false)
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
      const lastSignInTime = metadata.lastSignInTime
        ? new Date(metadata.lastSignInTime).getTime()
        : 0
      const now = new Date().getTime()
      const fiveMinutes = 5 * 60 * 1000

      if (now - lastSignInTime > fiveMinutes) {
        openReauthenticationDialog()
        return
      }

      const result = await deleteUserAccount()
      if (result instanceof Error) {
        console.error("Error deleting user data:", result)
        toast.error("Failed to delete user data")
        return
      }

      await deleteUser(currentUser)
      clearStorage()
      setLeftSidebarOpen(false)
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

  const openSettingsModal = (tabId?: string) => {
    modal.createOpenHandler(ModalId.settings, tabId)()
  }

  // Get current plan name
  const currentPlanName = () => {
    const tier = subscriptionQuery.data?.tiers.find(
      (t) => t.planTier === (userQuery.data?.planTier || 0)
    )
    return tier?.name || "Free"
  }

  const isSubscribed = () => {
    const u = userQuery.data
    return (
      u &&
      u.subscriptionStatus !== "free" &&
      u.subscriptionStatus !== "canceled"
    )
  }

  // Get current model name
  const currentModelName = () => {
    return modelPrefs.preferences?.modelID || "Default"
  }

  return (
    <div class="flex flex-col h-full overflow-hidden bg-background">
      {/* Scrollable Content */}
      <div class="flex-1 overflow-y-auto">
        {/* Profile Section - Always visible */}
        <div class="p-4 border-b border-border">
          <div class="flex items-center gap-3">
            <img
              src={userAvatar || undefined}
              alt="User Avatar"
              class="h-10 w-10 rounded-full flex-shrink-0"
            />
            <div class="flex-1 min-w-0">
              <div class="font-medium truncate">
                {userQuery.data?.firstName && userQuery.data?.lastName
                  ? `${userQuery.data.firstName} ${userQuery.data.lastName}`
                  : user()?.displayName || "User"}
              </div>
              <div class="text-xs text-muted-foreground truncate">
                {user()?.email}
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              class="h-8 w-8 p-0 flex-shrink-0"
              onClick={() => openSettingsModal("general")}
              title="Edit Profile"
            >
              <Edit3 class="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Subscription Status */}
        <button
          class="w-full p-4 border-b border-border hover:bg-muted/50 transition-colors text-left"
          onClick={() => openSettingsModal("general")}
        >
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-3">
              <div class="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center">
                <Crown class="h-4 w-4 text-primary" />
              </div>
              <div>
                <div class="text-sm font-medium">Plan</div>
                <div class="text-xs text-muted-foreground">
                  {subscriptionQuery.isLoading ? (
                    <Skeleton class="h-3 w-16" />
                  ) : (
                    currentPlanName()
                  )}
                </div>
              </div>
            </div>
            <Show when={!isSubscribed()}>
              <Badge class="bg-primary text-primary-foreground text-xs">
                <Sparkles class="h-3 w-3 mr-1" />
                Upgrade
              </Badge>
            </Show>
            <Show when={isSubscribed()}>
              <ChevronRight class="h-4 w-4 text-muted-foreground" />
            </Show>
          </div>
        </button>

        {/* Token Balance */}
        <button
          class="w-full p-4 border-b border-border hover:bg-muted/50 transition-colors text-left"
          onClick={() => {
            modal.createOpenHandler(ModalId.tokenCheckout)()
          }}
        >
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-3">
              <div class="h-8 w-8 rounded-full bg-amber-500/10 flex items-center justify-center">
                <CreditCard class="h-4 w-4 text-amber-500" />
              </div>
              <div>
                <div class="text-sm font-medium">Balance</div>
                <div class="text-xs text-muted-foreground">
                  {userQuery.isLoading ? (
                    <Skeleton class="h-3 w-20" />
                  ) : (
                    `${formatLargeNumber(userQuery.data?.balance ?? 0)} tokens`
                  )}
                </div>
              </div>
            </div>
            <Badge variant="outline" class="text-xs">
              <Zap class="h-3 w-3 mr-1" />
              Buy
            </Badge>
          </div>
        </button>

        {/* Current Model */}
        <button
          class="w-full p-4 border-b border-border hover:bg-muted/50 transition-colors text-left"
          onClick={() => openSettingsModal("models")}
        >
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-3">
              <div class="h-8 w-8 rounded-full bg-blue-500/10 flex items-center justify-center">
                <SlidersHorizontal class="h-4 w-4 text-blue-500" />
              </div>
              <div>
                <div class="text-sm font-medium">AI Model</div>
                <div class="text-xs text-muted-foreground truncate max-w-[150px]">
                  {modelPrefs.isLoading ? (
                    <Skeleton class="h-3 w-24" />
                  ) : (
                    currentModelName()
                  )}
                </div>
              </div>
            </div>
            <ChevronRight class="h-4 w-4 text-muted-foreground" />
          </div>
        </button>

        {/* Display Section - Collapsible */}
        <div class="border-b border-border">
          <button
            class="w-full p-4 hover:bg-muted/50 transition-colors text-left flex items-center justify-between"
            onClick={() => {
              triggerHaptic(HapticPattern.Light)
              setDisplayOpen(!displayOpen())
            }}
          >
            <div class="flex items-center gap-3">
              <div class="h-8 w-8 rounded-full bg-purple-500/10 flex items-center justify-center">
                <Palette class="h-4 w-4 text-purple-500" />
              </div>
              <div class="text-sm font-medium">Display</div>
            </div>
            <ChevronDown
              class={cn(
                "h-4 w-4 text-muted-foreground transition-transform",
                displayOpen() && "rotate-180"
              )}
            />
          </button>
          <Show when={displayOpen()}>
            <div class="px-4 pb-4 space-y-4">
              {/* Theme Toggle */}
              <div class="flex items-center justify-between">
                <span class="text-sm">Theme</span>
                <div class="flex gap-1 bg-muted rounded-lg p-1">
                  <button
                    onClick={() => setTheme("light")}
                    class={cn(
                      "p-1.5 rounded-md transition-colors",
                      effectiveTheme() === "light"
                        ? "bg-background shadow-sm"
                        : "hover:bg-background/50"
                    )}
                    title="Light mode"
                  >
                    <Sun class="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => setTheme("dark")}
                    class={cn(
                      "p-1.5 rounded-md transition-colors",
                      effectiveTheme() === "dark"
                        ? "bg-background shadow-sm"
                        : "hover:bg-background/50"
                    )}
                    title="Dark mode"
                  >
                    <Moon class="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Font Size */}
              <div class="space-y-2">
                <span class="text-sm">Font Size</span>
                <div class="flex gap-1">
                  <For each={FONT_SIZE_OPTIONS}>
                    {(size) => (
                      <button
                        onClick={() =>
                          setFontSize(size as "small" | "medium" | "large")
                        }
                        class={cn(
                          "flex-1 px-2 py-1.5 rounded-md text-xs font-medium transition-colors",
                          fontSize() === size
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted hover:bg-muted/80"
                        )}
                      >
                        {size.charAt(0).toUpperCase() + size.slice(1)}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </div>
          </Show>
        </div>

        {/* Memory Section - Collapsible */}
        <Show when={(userQuery.data?.planTier || 0) >= 1}>
          <div class="border-b border-border">
            <button
              class="w-full p-4 hover:bg-muted/50 transition-colors text-left flex items-center justify-between"
              onClick={() => {
                triggerHaptic(HapticPattern.Light)
                setMemoryOpen(!memoryOpen())
              }}
            >
              <div class="flex items-center gap-3">
                <div class="h-8 w-8 rounded-full bg-green-500/10 flex items-center justify-center">
                  <MemoryStick class="h-4 w-4 text-green-500" />
                </div>
                <div class="text-sm font-medium">Memory Settings</div>
              </div>
              <ChevronDown
                class={cn(
                  "h-4 w-4 text-muted-foreground transition-transform",
                  memoryOpen() && "rotate-180"
                )}
              />
            </button>
            <Show when={memoryOpen()}>
              <div class="px-4 pb-4">
                <MemoryControlsModal minimumTier={1} />
              </div>
            </Show>
          </div>
        </Show>

        {/* Danger Zone - Collapsible */}
        <div class="border-b border-border">
          <button
            class="w-full p-4 hover:bg-muted/50 transition-colors text-left flex items-center justify-between"
            onClick={() => {
              triggerHaptic(HapticPattern.Light)
              setDangerOpen(!dangerOpen())
            }}
          >
            <div class="flex items-center gap-3">
              <div class="h-8 w-8 rounded-full bg-destructive/10 flex items-center justify-center">
                <Skull class="h-4 w-4 text-destructive" />
              </div>
              <div class="text-sm font-medium text-destructive">
                Danger Zone
              </div>
            </div>
            <ChevronDown
              class={cn(
                "h-4 w-4 text-muted-foreground transition-transform",
                dangerOpen() && "rotate-180"
              )}
            />
          </button>
          <Show when={dangerOpen()}>
            <div class="px-4 pb-4 space-y-3">
              <div class="bg-destructive/10 p-3 rounded-md text-xs text-destructive">
                Actions here cannot be undone.
              </div>
              <Button
                variant="destructive"
                onClick={openDeleteDialog}
                class="w-full"
                size="sm"
              >
                Delete Account
              </Button>
            </div>
          </Show>
        </div>

        {/* Spacer */}
        <div class="flex-1 min-h-8" />
      </div>

      {/* Footer - Settings button, Logout and Version */}
      <div class="border-t border-border p-4 space-y-3 bg-muted/30">
        <Button
          variant="ghost"
          onClick={() => openSettingsModal()}
          class="w-full justify-start px-2 h-auto py-2"
          size="sm"
        >
          <Settings class="h-5 w-5 mr-2 text-muted-foreground" />
          <span class="font-semibold">Settings</span>
        </Button>
        <Button
          variant="outline"
          onClick={handleLogout}
          class="w-full"
          size="sm"
        >
          <LogOut class="h-4 w-4 mr-2" />
          Log Out
        </Button>
        <div class="text-center text-xs text-muted-foreground">
          Version {APP_VERSION}
        </div>
      </div>
    </div>
  )
}

export default SettingsSidebarContent
