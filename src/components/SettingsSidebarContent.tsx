import {
  Briefcase,
  ChevronDown,
  CreditCard,
  Crown,
  ExternalLink,
  KeyRound,
  LogOut,
  MemoryStick,
  Moon,
  Palette,
  Server,
  Settings,
  Sparkles,
  Sun,
  Zap,
} from "lucide-solid"
import { Component, createSignal, For, Show } from "solid-js"
import MemoryControlsModal from "@/components/modals/Settings/MemoryControlsModal"
import ManageSubscriptionForm from "@/components/subscription/ManageSubscriptionForm"
import { useTheme } from "@/components/theme-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useAuth } from "@/hooks/useAuth"
import { useFontSize } from "@/hooks/useFontSize"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useSubscriptionTiers } from "@/hooks/useSubscriptionTiers"
import { useUser } from "@/hooks/useUser"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import { track } from "@/lib/analytics"
import { APP_VERSION } from "@/lib/deviceId"
import { formatLargeNumber } from "@/lib/formatNumber"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import { cn } from "@/lib/utils"

const FONT_SIZE_OPTIONS = ["small", "medium", "large"] as const

/**
 * Settings sidebar content optimized for narrow sidebar layout.
 * Uses collapsible sections for inline controls, with Settings button
 * for access to full settings modal.
 */
const SettingsSidebarContent: Component = () => {
  const { signOut, user } = useAuth()
  const { setLeftSidebarOpen } = useSettingsSidebar()
  const { effectiveTheme, setTheme } = useTheme()
  const { fontSize, setFontSize } = useFontSize()
  const userQuery = useUser()
  const subscriptionQuery = useSubscriptionTiers()
  const userAvatar = useUserAvatar()
  const modal = useModal()

  // Collapsible section states
  const [displayOpen, setDisplayOpen] = createSignal(false)
  const [memoryOpen, setMemoryOpen] = createSignal(false)
  const [mcpOpen, setMcpOpen] = createSignal(false)

  const handleLogout = () => {
    const hasSeenTOS = localStorage.getItem("hasSeenTOS")
    localStorage.clear()
    if (hasSeenTOS) {
      localStorage.setItem("hasSeenTOS", hasSeenTOS)
    }
    signOut()
    setLeftSidebarOpen(false)
  }

  const openSettingsModal = (tabId?: string) => {
    modal.createOpenHandler(ModalId.settings, tabId)()
  }

  // Get current plan name
  const currentPlanName = () => {
    if (subscriptionQuery.isLoading || userQuery.isLoading) return "Free"
    const tier = subscriptionQuery.data?.tiers.find(
      (t) => t.planTier === (userQuery.data?.planTier || 0)
    )
    return tier?.name || "Free"
  }

  const isSubscribed = () => {
    if (userQuery.isLoading) return false
    const u = userQuery.data
    return (
      u &&
      u.subscriptionStatus !== "free" &&
      u.subscriptionStatus !== "canceled"
    )
  }

  return (
    <div class="flex flex-col h-full overflow-hidden bg-background">
      {/* Scrollable Content */}
      <div class="flex-1 overflow-y-auto">
        {/* Profile Section - Display only */}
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
          </div>
        </div>

        {/* Subscription Status - Static display with optional upgrade badge */}
        <div class="p-4 border-b border-border">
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
            <Show
              when={isSubscribed()}
              fallback={
                <Badge
                  class="bg-primary text-primary-foreground text-xs cursor-pointer hover:bg-primary/90"
                  onClick={() => openSettingsModal("general")}
                >
                  <Sparkles class="h-3 w-3 mr-1" />
                  Upgrade
                </Badge>
              }
            >
              <ManageSubscriptionForm>
                <Button
                  type="submit"
                  variant="outline"
                  size="sm"
                  class="h-6 px-2 text-xs"
                >
                  <ExternalLink class="h-3 w-3 mr-1" />
                  Manage
                </Button>
              </ManageSubscriptionForm>
            </Show>
          </div>
        </div>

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

        {/* Artifacts Hub */}
        <button
          class="w-full p-4 border-b border-border hover:bg-muted/50 transition-colors text-left"
          onClick={() => {
            track("artifacts", { action: "view", entry: "sidebar" })
            modal.createOpenHandler(ModalId.artifacts)()
          }}
        >
          <div class="flex items-center gap-3">
            <div class="h-8 w-8 rounded-full bg-blue-500/10 flex items-center justify-center">
              <Briefcase class="h-4 w-4 text-blue-500" />
            </div>
            <div class="text-sm font-medium">Artifacts</div>
          </div>
        </button>

        {/* Display Section - Collapsible */}
        <div class="border-b border-border">
          <button
            class="w-full p-4 hover:bg-muted/50 transition-colors text-left flex items-center justify-between"
            onClick={() => {
              triggerHaptic(HapticPattern.Light)
              withScrollPreservation(() => setDisplayOpen(!displayOpen()))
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
        <div class="border-b border-border">
          <button
            class="w-full p-4 hover:bg-muted/50 transition-colors text-left flex items-center justify-between"
            onClick={() => {
              triggerHaptic(HapticPattern.Light)
              withScrollPreservation(() => setMemoryOpen(!memoryOpen()))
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
              <MemoryControlsModal />
            </div>
          </Show>
        </div>

        {/* MCP Section - Collapsible */}
        <div class="border-b border-border">
          <button
            class="w-full p-4 hover:bg-muted/50 transition-colors text-left flex items-center justify-between"
            onClick={() => {
              triggerHaptic(HapticPattern.Light)
              withScrollPreservation(() => setMcpOpen(!mcpOpen()))
            }}
          >
            <div class="flex items-center gap-3">
              <div class="h-8 w-8 rounded-full bg-blue-500/10 flex items-center justify-center">
                <KeyRound class="h-4 w-4 text-blue-500" />
              </div>
              <div class="text-sm font-medium">MCP</div>
            </div>
            <ChevronDown
              class={cn(
                "h-4 w-4 text-muted-foreground transition-transform",
                mcpOpen() && "rotate-180"
              )}
            />
          </button>
          <Show when={mcpOpen()}>
            <div class="px-4 pb-4 space-y-3">
              <p class="text-xs text-muted-foreground">
                Connect AI tools like Cursor, Claude Code, and Claude Desktop to
                your Ditto memories.
              </p>
              <Button
                onClick={() => openSettingsModal("mcp")}
                size="sm"
                class="w-full"
              >
                <KeyRound class="h-4 w-4" />
                Manage API Keys
              </Button>
              <Button
                onClick={() => openSettingsModal("mcp-servers")}
                size="sm"
                variant="outline"
                class="w-full"
              >
                <Server class="h-4 w-4" />
                Manage MCP Servers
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
