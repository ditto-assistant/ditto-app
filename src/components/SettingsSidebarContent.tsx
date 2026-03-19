import { FirebaseError } from "firebase/app"
import {
  GithubAuthProvider,
  GoogleAuthProvider,
  linkWithPopup,
  unlink,
} from "firebase/auth"
import {
  Briefcase,
  ChevronDown,
  CreditCard,
  Crown,
  ExternalLink,
  KeyRound,
  LayoutGrid,
  Link,
  LogOut,
  MemoryStick,
  Moon,
  Palette,
  Server,
  Settings,
  Sparkles,
  Sun,
  Unlink,
  Zap,
} from "lucide-solid"
import { Component, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import { EnterKeyBehaviorSelector } from "@/components/EnterKeyBehaviorSelector"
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
import { SiGithub, SiGoogle } from "@/lib/brand-icons"
import { APP_VERSION } from "@/lib/deviceId"
import { formatLargeNumber } from "@/lib/formatNumber"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import { cn } from "@/lib/utils"

const FONT_SIZE_OPTIONS = ["small", "medium", "large"] as const

const SIDEBAR_AUTH_PROVIDERS = [
  {
    id: "google.com",
    name: "Google",
    icon: SiGoogle,
    provider: () => new GoogleAuthProvider(),
  },
  {
    id: "github.com",
    name: "GitHub",
    icon: SiGithub,
    provider: () => new GithubAuthProvider(),
  },
] as const

/**
 * Settings sidebar content optimized for narrow sidebar layout.
 * Uses collapsible sections for inline controls, with Settings button
 * for access to full settings modal.
 */
interface SettingsSidebarContentProps {
  onModalOpen?: () => void
  hideProfile?: boolean
}

const SettingsSidebarContent: Component<SettingsSidebarContentProps> = (
  props
) => {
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
  const [linkedAccountsOpen, setLinkedAccountsOpen] = createSignal(false)
  const [memoryOpen, setMemoryOpen] = createSignal(false)
  const [mcpOpen, setMcpOpen] = createSignal(false)
  const [linkingProvider, setLinkingProvider] = createSignal<string | null>(
    null
  )
  // Firebase mutates User in place on link/unlink but doesn't fire onAuthStateChanged.
  // Bump this to force SolidJS to re-evaluate derived provider signals.
  const [providerVersion, setProviderVersion] = createSignal(0)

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
    props.onModalOpen?.()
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
        {/* Profile Section - Display only (hidden when shown in toggle tab) */}
        <Show when={!props.hideProfile}>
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
        </Show>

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
            props.onModalOpen?.()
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
            props.onModalOpen?.()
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

        {/* Connected Apps */}
        <button
          class="w-full p-4 border-b border-border hover:bg-muted/50 transition-colors text-left"
          onClick={() => {
            props.onModalOpen?.()
            track("apps", { action: "view", entry: "sidebar" })
            openSettingsModal("apps")
          }}
        >
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-3">
              <div class="h-8 w-8 rounded-full bg-green-500/10 flex items-center justify-center">
                <LayoutGrid class="h-4 w-4 text-green-500" />
              </div>
              <div class="text-sm font-medium">Apps</div>
            </div>
            <Show
              when={isSubscribed()}
              fallback={
                <Badge class="bg-primary text-primary-foreground text-xs">
                  <Sparkles class="h-3 w-3 mr-1" />
                  Pro
                </Badge>
              }
            >
              <Badge variant="outline" class="text-xs">
                Manage
              </Badge>
            </Show>
          </div>
        </button>

        {/* Linked Accounts Section - Collapsible */}
        <div class="border-b border-border">
          <button
            class="w-full p-4 hover:bg-muted/50 transition-colors text-left flex items-center justify-between"
            onClick={() => {
              triggerHaptic(HapticPattern.Light)
              withScrollPreservation(() =>
                setLinkedAccountsOpen(!linkedAccountsOpen())
              )
            }}
          >
            <div class="flex items-center gap-3">
              <div class="h-8 w-8 rounded-full bg-emerald-500/10 flex items-center justify-center">
                <Link class="h-4 w-4 text-emerald-500" />
              </div>
              <div class="text-sm font-medium">Linked Accounts</div>
            </div>
            <ChevronDown
              class={cn(
                "h-4 w-4 text-muted-foreground transition-transform",
                linkedAccountsOpen() && "rotate-180"
              )}
            />
          </button>
          <Show when={linkedAccountsOpen()}>
            <div class="px-4 pb-4 space-y-3">
              <For each={SIDEBAR_AUTH_PROVIDERS}>
                {(authProvider) => {
                  const Icon = authProvider.icon
                  const linked = () => {
                    providerVersion() // subscribe to version changes
                    return (
                      user()
                        ?.providerData.map((p) => p.providerId)
                        .includes(authProvider.id) ?? false
                    )
                  }
                  const totalLinked = () => {
                    providerVersion()
                    return user()?.providerData.length ?? 0
                  }

                  const handleLink = async () => {
                    const currentUser = user()
                    if (!currentUser) return
                    setLinkingProvider(authProvider.id)
                    try {
                      await linkWithPopup(currentUser, authProvider.provider())
                      setProviderVersion((v) => v + 1)
                      toast.success(`${authProvider.name} linked!`)
                    } catch (error) {
                      if (
                        error instanceof FirebaseError &&
                        error.code === "auth/provider-already-linked"
                      ) {
                        toast.info("Already linked.")
                        return
                      }
                      console.error("Error linking provider:", error)
                      toast.error("Failed to link account.")
                    } finally {
                      setLinkingProvider(null)
                    }
                  }

                  const handleUnlink = async () => {
                    const currentUser = user()
                    if (!currentUser) return
                    if (totalLinked() <= 1) {
                      toast.error("You must have at least one sign-in method.")
                      return
                    }
                    try {
                      await unlink(currentUser, authProvider.id)
                      setProviderVersion((v) => v + 1)
                      toast.success(`${authProvider.name} unlinked!`)
                    } catch (error) {
                      console.error("Error unlinking provider:", error)
                      toast.error("Failed to unlink account.")
                    }
                  }

                  return (
                    <div class="flex items-center justify-between">
                      <div class="flex items-center gap-2">
                        <Icon class="h-4 w-4" />
                        <span class="text-sm">{authProvider.name}</span>
                      </div>
                      <Show
                        when={linked()}
                        fallback={
                          <Button
                            variant="outline"
                            size="sm"
                            class="h-6 px-2 text-xs"
                            disabled={linkingProvider() !== null}
                            onClick={handleLink}
                          >
                            <Link class="h-3 w-3 mr-1" />
                            {linkingProvider() === authProvider.id
                              ? "..."
                              : "Link"}
                          </Button>
                        }
                      >
                        <Button
                          variant="ghost"
                          size="sm"
                          class="h-6 px-2 text-xs"
                          disabled={totalLinked() <= 1}
                          onClick={handleUnlink}
                          title={
                            totalLinked() <= 1
                              ? "Cannot unlink your only sign-in method"
                              : `Unlink ${authProvider.name}`
                          }
                        >
                          <Unlink class="h-3 w-3 mr-1" />
                          Unlink
                        </Button>
                      </Show>
                    </div>
                  )
                }}
              </For>
            </div>
          </Show>
        </div>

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
                    aria-label="Light mode"
                    aria-pressed={effectiveTheme() === "light"}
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
                    aria-label="Dark mode"
                    aria-pressed={effectiveTheme() === "dark"}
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

              <EnterKeyBehaviorSelector />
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
        <button
          type="button"
          class="w-full text-center text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          onClick={() => modal.createOpenHandler(ModalId.whatsNew)()}
        >
          Version {APP_VERSION}
        </button>
      </div>
    </div>
  )
}

export default SettingsSidebarContent
