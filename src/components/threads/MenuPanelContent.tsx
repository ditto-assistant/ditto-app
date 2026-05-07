import { Keyboard, LogOut, Search, Settings, X } from "lucide-solid"
import { createMemo, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { ThreadSidebarContent } from "./ThreadSidebarContent"

interface MenuPanelContentProps {
  onClose: () => void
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

      {/* Footer: Profile + Settings + Logout */}
      <div class="border-t border-border px-3 py-2.5 shrink-0">
        <div class="flex items-center gap-2.5">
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
          <Button
            variant="ghost"
            size="icon"
            onClick={handleSettings}
            class="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
            aria-label="Settings"
          >
            <Settings class="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={handleKeyboardShortcuts}
            class="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
            aria-label="Keyboard shortcuts"
          >
            <Keyboard class="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={handleLogout}
            class="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
            aria-label="Log out"
          >
            <LogOut class="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}
