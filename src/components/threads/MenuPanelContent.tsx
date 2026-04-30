import {
  Brain,
  Briefcase,
  Keyboard,
  LayoutGrid,
  LogOut,
  Search,
  Settings,
  UserCheck,
  X,
} from "lucide-solid"
import { createMemo, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { setRequestedDashboardView } from "@/hooks/useHomeScreen"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { ThreadSidebarContent } from "./ThreadSidebarContent"

interface MenuPanelContentProps {
  onClose: () => void
  /** Optional override for the personality button (desktop opens right sidebar tab) */
  onPersonality?: () => void
}

/**
 * Shared content for the left menu panel — used by both
 * the mobile ThreadDrawer and the desktop left sidebar.
 */
export function MenuPanelContent(props: MenuPanelContentProps) {
  const modal = useModal()
  const { user, signOut } = useAuth()
  const userQuery = useUser()
  const { setLeftSidebarOpen } = useSettingsSidebar()
  const { sidebarOpen } = useMemoryNetwork()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  const [searchTerm, setSearchTerm] = createSignal("")

  const focusMenuTrigger = () => {
    document
      .querySelector<HTMLElement>("[data-modal-return-focus-default='true']")
      ?.focus()
  }

  // Prefer backend firstName/lastName (editable in Settings) over Firebase
  // displayName, which doesn't update when the user edits their name or
  // when their linked Google account profile name changes.
  const displayName = createMemo(() => {
    if (!userQuery.isLoading) {
      const firstName = userQuery.data?.firstName
      const lastName = userQuery.data?.lastName
      if (firstName && lastName) return `${firstName} ${lastName}`
      if (firstName) return firstName
    }
    return user()?.displayName || "User"
  })

  const handleMemories = () => {
    // On widescreen, if the right sidebar is already open, do nothing
    if (isWidescreen() && sidebarOpen()) {
      props.onClose()
      return
    }
    track("memory_graph", { action: "view", entry: "drawer" })
    setRequestedDashboardView("home")
    focusMenuTrigger()
    modal.createOpenHandler(ModalId.memories)()
    props.onClose()
  }

  const handleApps = () => {
    track("apps", { action: "view", entry: "drawer" })
    focusMenuTrigger()
    modal.createOpenHandler(ModalId.settings, "apps")()
    props.onClose()
  }

  const handleArtifacts = () => {
    track("artifacts", { action: "view", entry: "drawer" })
    focusMenuTrigger()
    modal.createOpenHandler(ModalId.artifacts, "artifacts")()
    props.onClose()
  }

  const handlePersonality = () => {
    if (props.onPersonality) {
      props.onPersonality()
    } else {
      track("personality_dashboard", { action: "view", entry: "drawer" })
      focusMenuTrigger()
      modal.createOpenHandler(ModalId.personalityAssessments)()
      props.onClose()
    }
  }

  const handleSettings = () => {
    track("settings", { action: "view", entry: "drawer" })
    focusMenuTrigger()
    modal.createOpenHandler(ModalId.settings)()
    props.onClose()
  }

  const handleKeyboardShortcuts = () => {
    track("keyboard_shortcuts", { action: "view", entry: "drawer" })
    focusMenuTrigger()
    modal.createOpenHandler(ModalId.keyboardShortcuts)()
    props.onClose()
  }

  const handleLogout = () => {
    const hasSeenTOS = localStorage.getItem("hasSeenTOS")
    localStorage.clear()
    if (hasSeenTOS) {
      localStorage.setItem("hasSeenTOS", hasSeenTOS)
    }
    signOut()
    setLeftSidebarOpen(false)
  }

  return (
    <div class="flex flex-col h-full" data-menu-panel>
      {/* Header - Aligned with TopBar height (72px) */}
      <div class="flex items-center justify-between px-4 h-[72px] border-b border-border/50 shrink-0">
        <div class="flex items-center gap-3">
          <img
            src="/assets/originals/paperditto.svg"
            alt=""
            class="h-14 w-14"
          />
          <span class="font-bold text-3xl font-serif tracking-tight">
            Ditto
          </span>
        </div>
        <button
          onClick={props.onClose}
          class="p-1 hover:bg-muted rounded-md transition-colors"
          aria-label="Close menu"
        >
          <X class="h-5 w-5" />
        </button>
      </div>

      {/* Search */}
      <div class="px-3 py-2 border-b border-border shrink-0 relative">
        <Search class="absolute left-6 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <input
          type="text"
          placeholder="Search agents..."
          value={searchTerm()}
          onInput={(e) => setSearchTerm(e.currentTarget.value)}
          class={cn(
            "w-full pl-9 pr-3 py-2 rounded-lg text-sm text-foreground font-medium",
            "bg-muted border border-border shadow-inner",
            "placeholder:text-muted-foreground",
            "focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary",
            "transition-all"
          )}
          aria-label="Search agents"
        />
      </div>

      {/* Agents section — takes all remaining space */}
      <div class="flex-1 min-h-0 overflow-hidden">
        <ThreadSidebarContent
          onClose={props.onClose}
          searchFilter={searchTerm()}
        />
      </div>

      {/* Quick Access */}
      <div class="border-t border-border px-3 py-2.5 shrink-0">
        <div class="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide mb-2 px-1">
          Quick Access
        </div>
        <div class="grid grid-cols-4 gap-1">
          <QuickAccessButton
            icon={Brain}
            label="Memories"
            onClick={handleMemories}
            color="text-primary"
          />
          <QuickAccessButton
            icon={Briefcase}
            label="Artifacts"
            onClick={handleArtifacts}
            color="text-primary"
          />
          <QuickAccessButton
            icon={LayoutGrid}
            label="Apps"
            onClick={handleApps}
            color="text-primary"
          />
          <QuickAccessButton
            icon={UserCheck}
            label="Personality"
            onClick={handlePersonality}
            color="text-primary"
          />
        </div>
      </div>

      {/* Footer: Profile + Settings + Logout */}
      <div class="border-t border-border px-3 py-2.5 shrink-0">
        <div class="flex items-center gap-2.5 mb-2.5">
          <Show
            when={user()?.photoURL}
            fallback={
              <div class="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                <span class="text-xs font-medium text-muted-foreground">
                  {displayName().charAt(0).toUpperCase()}
                </span>
              </div>
            }
          >
            <img
              src={user()!.photoURL!}
              alt=""
              class="h-8 w-8 rounded-full shrink-0"
            />
          </Show>
          <div class="flex-1 min-w-0">
            <div class="text-sm font-medium truncate">{displayName()}</div>
            <div class="text-xs text-muted-foreground truncate">
              {user()?.email}
            </div>
          </div>
        </div>
        <div class="grid grid-cols-[1fr_1fr_auto] gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleSettings}
            class="flex-1 justify-start h-8"
          >
            <Settings class="h-4 w-4 mr-1.5 text-muted-foreground" />
            Settings
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleKeyboardShortcuts}
            class="justify-start h-8"
          >
            <Keyboard class="h-4 w-4 mr-1.5 text-muted-foreground" />
            Shortcuts
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleLogout}
            class="h-8 px-2.5 text-muted-foreground hover:text-destructive"
            aria-label="Log out"
          >
            <LogOut class="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}

// --- Subcomponents ---

interface QuickAccessButtonProps {
  icon: typeof Brain
  label: string
  onClick: () => void
  color: string
}

function QuickAccessButton(props: QuickAccessButtonProps) {
  const Icon = props.icon
  return (
    <button
      onClick={props.onClick}
      class={cn(
        "flex flex-col items-center gap-1 p-2 rounded-lg",
        "hover:bg-muted/60 transition-colors cursor-pointer"
      )}
      aria-label={props.label}
    >
      <Icon class={cn("h-4 w-4", props.color)} />
      <span class="text-[10px] text-muted-foreground leading-none">
        {props.label}
      </span>
    </button>
  )
}
