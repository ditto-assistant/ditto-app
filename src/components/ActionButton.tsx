import { Plus } from "lucide-solid"
import { Show } from "solid-js"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { mainSurface, requestNewChat } from "@/hooks/useHomeScreen"
import { workspacePanel } from "@/hooks/useWorkspaceMode"
import { cn } from "@/lib/utils"

interface ActionButtonProps {
  /** Extra classes for placement tweaks (e.g. lifting above the mobile dock). */
  class?: string
  /**
   * Desktop (IDE shell) drives the center via workspacePanel; mobile renders
   * surfaces via mainSurface and must ignore the persisted panel value.
   */
  desktop?: boolean
}

/**
 * V2 persistent action button: a circular "+" pinned bottom-right for surfaces
 * without the central Ditto composer. The desktop shell keeps chat mounted for
 * Chats, Files, and For You, so the button stays out of those modes.
 */
export default function ActionButton(props: ActionButtonProps) {
  const { streamingAssistant } = useConversationHistory()
  const locked = () => !!streamingAssistant() && mainSurface() !== "new-chat"
  const chatSurface = () =>
    mainSurface() === "new-chat" || mainSurface() === "chat"
  const desktopComposerVisible = () =>
    mainSurface() !== "settings" &&
    (workspacePanel() === "chat" ||
      workspacePanel() === "files" ||
      workspacePanel() === "memories")
  const composerVisible = () =>
    props.desktop ? desktopComposerVisible() : chatSurface()

  return (
    <Show when={!composerVisible()}>
      <button
        type="button"
        onClick={() => {
          if (locked()) return
          requestNewChat()
        }}
        disabled={locked()}
        aria-label="Ask Ditto"
        title={
          locked() ? "Wait for the current response to finish" : "Ask Ditto"
        }
        class={cn(
          "fixed right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full",
          "bg-primary text-primary-foreground shadow-lg",
          "transition-transform hover:scale-105 active:scale-95",
          "disabled:opacity-60 disabled:hover:scale-100",
          "bottom-[calc(1.25rem+env(safe-area-inset-bottom))]",
          props.class
        )}
      >
        <Plus class="h-6 w-6" />
      </button>
    </Show>
  )
}
