import { JSX, Show } from "solid-js"
import { Menu } from "lucide-solid"
import ActionButton from "@/components/ActionButton"
import MobileDock from "@/components/MobileDock"
import { ThreadDrawer } from "@/components/threads/ThreadDrawer"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"

interface MobileLayoutProps {
  topBar: JSX.Element
  chatFeed: JSX.Element // Now includes SendMessage inside (sticky at bottom of scroll)
}

/**
 * Mobile/tablet layout — V2 shell: TopBar, central Ditto workspace, bottom
 * dock (Chats / Files / For You) and the floating action button.
 * SendMessage is inside ChatFeed as a sticky element (ChatGPT architecture).
 */
export default function MobileLayout(props: MobileLayoutProps) {
  const { mobileDrawerOpen, setMobileDrawerOpen } = useSettingsSidebar()

  return (
    <div class="app fixed inset-0 touch-pan-y flex flex-col">
      {/* Skip to main content link for keyboard navigation */}
      <a
        href="#main-content"
        class="absolute left-0 top-0 z-[9999] -translate-y-full bg-primary text-primary-foreground px-4 py-2 rounded-md focus:translate-y-0 focus:m-2 transition-transform"
      >
        Skip to main content
      </a>

      {/* Mobile thread/settings drawer */}
      <ThreadDrawer
        open={mobileDrawerOpen()}
        onClose={() => setMobileDrawerOpen(false)}
      />

      <Show
        when={
          mainSurface() === "chat" ||
          mainSurface() === "new-chat" ||
          mainSurface() === "settings"
        }
      >
        <button
          type="button"
          class="absolute left-3 top-[calc(env(safe-area-inset-top,0px)+0.75rem)] z-30 inline-flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card/90 text-foreground shadow-paper backdrop-blur transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Open sidebar"
          onClick={() => setMobileDrawerOpen(true)}
        >
          <Menu class="h-5 w-5" aria-hidden="true" />
        </button>
      </Show>

      {/* ChatFeed fills remaining space with its own scroll */}
      {/* SendMessage is now sticky inside ChatFeed for proper scroll anchoring */}
      {/* overflow-hidden is CRITICAL to constrain child height for scrolling */}
      <main id="main-content" class="flex-1 min-h-0 overflow-hidden">
        {props.chatFeed}
      </main>

      {/* V2 dock + action button (the FAB self-gates: it only renders on
          surfaces without the composer). */}
      <MobileDock />
      <ActionButton class="bottom-[calc(4.5rem+env(safe-area-inset-bottom))]" />
    </div>
  )
}
