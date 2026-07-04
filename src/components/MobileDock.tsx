import { Briefcase, MessageSquare, Sparkles } from "lucide-solid"
import { For } from "solid-js"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import {
  mainSurface,
  requestFiles,
  requestMainAgent,
  requestMemories,
  requestNewChat,
  returnFromFiles,
} from "@/hooks/useHomeScreen"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useThreads } from "@/hooks/useThreads"
import { cn } from "@/lib/utils"

/**
 * V2 mobile dock: the three canonical destinations (Chats, Files, For You).
 * Chats opens the conversation list drawer; Files and For You open their
 * surfaces full-screen over the central Ditto workspace.
 */
export default function MobileDock() {
  const { mobileDrawerOpen, setMobileDrawerOpen } = useSettingsSidebar()
  const { streamingAssistant } = useConversationHistory()
  const { activeThreadId } = useThreads()

  const surfaceLocked = (surface: ReturnType<typeof mainSurface>) =>
    !!streamingAssistant() && mainSurface() !== surface
  const chatIsSelected = () =>
    mainSurface() === "chat" || mainSurface() === "new-chat"
  const selectChats = () => {
    if (mainSurface() === "files") {
      setMobileDrawerOpen(false)
      returnFromFiles()
      return
    }

    if (!chatIsSelected()) {
      setMobileDrawerOpen(false)
      if (activeThreadId()) requestMainAgent()
      else requestNewChat()
      return
    }

    setMobileDrawerOpen(!mobileDrawerOpen())
  }

  const items = [
    {
      id: "chats",
      label: "Chats",
      icon: MessageSquare,
      selected: () => chatIsSelected(),
      disabled: () => false,
      onSelect: selectChats,
    },
    {
      id: "files",
      label: "Files",
      icon: Briefcase,
      selected: () => mainSurface() === "files",
      disabled: () => surfaceLocked("files"),
      onSelect: () => {
        if (surfaceLocked("files")) return
        setMobileDrawerOpen(false)
        requestFiles()
      },
    },
    {
      id: "for-you",
      label: "For You",
      icon: Sparkles,
      selected: () => mainSurface() === "memories",
      disabled: () => surfaceLocked("memories"),
      onSelect: () => {
        if (surfaceLocked("memories")) return
        setMobileDrawerOpen(false)
        requestMemories()
      },
    },
  ]

  return (
    <nav
      aria-label="Primary"
      class="glass-chrome shrink-0 border-t pb-[env(safe-area-inset-bottom)]"
    >
      <div class="flex h-14 items-stretch">
        <For each={items}>
          {(item) => (
            <button
              type="button"
              onClick={item.onSelect}
              disabled={item.disabled()}
              aria-label={item.label}
              aria-current={item.selected() ? "page" : undefined}
              class={cn(
                "flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium",
                "transition-colors disabled:opacity-50",
                item.selected()
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <span
                class={cn(
                  "flex h-7 w-12 items-center justify-center rounded-full transition-colors",
                  item.selected() && "bg-primary/12"
                )}
              >
                <item.icon class="h-4.5 w-4.5" />
              </span>
              <span>{item.label}</span>
            </button>
          )}
        </For>
      </div>
    </nav>
  )
}
