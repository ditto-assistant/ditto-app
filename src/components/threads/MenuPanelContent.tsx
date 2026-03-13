import {
  Briefcase,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  UserCheck,
  X,
} from "lucide-solid"
import { createSignal, Show } from "solid-js"
import SettingsSidebarContent from "@/components/SettingsSidebarContent"
import { useAuth } from "@/hooks/useAuth"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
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
  const { user } = useAuth()
  const [settingsExpanded, setSettingsExpanded] = createSignal(false)

  const toggleSettings = () => setSettingsExpanded((prev) => !prev)

  const handleApps = () => {
    track("apps", { action: "view", entry: "drawer" })
    modal.createOpenHandler(ModalId.settings, "apps")()
    props.onClose()
  }

  const handleArtifacts = () => {
    track("artifacts", { action: "view", entry: "drawer" })
    modal.createOpenHandler(ModalId.artifacts)()
    props.onClose()
  }

  const handlePersonality = () => {
    if (props.onPersonality) {
      props.onPersonality()
    } else {
      track("personality_dashboard", { action: "view", entry: "drawer" })
      modal.createOpenHandler(ModalId.personalityAssessments)()
      props.onClose()
    }
  }

  return (
    <div class="flex flex-col h-full" data-menu-panel>
      {/* Header: Menu label + Artifacts + Personality + Close */}
      <div class="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
        <span class="font-semibold text-sm">Menu</span>
        <div class="flex items-center gap-2">
          <button
            onClick={handleApps}
            class="p-1.5 hover:bg-muted rounded-md transition-colors"
            aria-label="Open Apps"
            title="Apps"
          >
            <LayoutGrid class="h-4 w-4 text-green-400" />
          </button>
          <button
            onClick={handleArtifacts}
            class="p-1.5 hover:bg-muted rounded-md transition-colors"
            aria-label="Open Artifacts"
            title="Artifacts"
          >
            <Briefcase class="h-4 w-4 text-blue-400" />
          </button>
          <button
            onClick={handlePersonality}
            class="p-1.5 hover:bg-muted rounded-md transition-colors"
            aria-label="Open Personality"
            title="My Personality"
          >
            <UserCheck class="h-4 w-4 text-purple-400" />
          </button>
          <button
            onClick={props.onClose}
            class="p-1 hover:bg-muted rounded-md transition-colors"
            aria-label="Close menu"
          >
            <X class="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Threads section — takes all remaining space */}
      <div class="flex-1 min-h-0 overflow-hidden border-b border-border">
        <ThreadSidebarContent onClose={props.onClose} />
      </div>

      {/* Profile tab — always visible, toggles settings */}
      <button
        onClick={toggleSettings}
        class="flex items-center gap-3 px-4 py-3 border-t border-border shrink-0 hover:bg-muted/50 transition-colors w-full text-left"
        aria-expanded={settingsExpanded()}
        aria-label={settingsExpanded() ? "Hide settings" : "Show settings"}
      >
        <Show
          when={user()?.photoURL}
          fallback={
            <div class="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
              <span class="text-xs font-medium text-muted-foreground">
                {(user()?.displayName || "U").charAt(0).toUpperCase()}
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
          <div class="text-sm font-medium truncate">
            {user()?.displayName || "User"}
          </div>
          <div class="text-xs text-muted-foreground truncate">
            {user()?.email}
          </div>
        </div>
        <Show
          when={settingsExpanded()}
          fallback={
            <ChevronUp class="h-4 w-4 text-muted-foreground shrink-0" />
          }
        >
          <ChevronDown class="h-4 w-4 text-muted-foreground shrink-0" />
        </Show>
      </button>

      {/* Settings panel — animated slide up/down */}
      <div
        style={{
          "max-height": settingsExpanded() ? "60vh" : "0px",
        }}
        class="overflow-y-auto overflow-x-hidden transition-all duration-300 ease-in-out shrink-0"
      >
        <SettingsSidebarContent onModalOpen={props.onClose} hideProfile />
      </div>
    </div>
  )
}
