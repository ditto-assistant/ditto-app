import { JSX } from "solid-js"
import NativeEdgeGestures from "@/components/NativeEdgeGestures"
import { T } from "@/i18n"
import { ThreadDrawer } from "@/components/threads/ThreadDrawer"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"

interface MobileLayoutProps {
  topBar: JSX.Element
  chatFeed: JSX.Element // Now includes SendMessage inside (sticky at bottom of scroll)
}

/**
 * Mobile/tablet layout - simple flex column.
 * TopBar has fixed height, ChatFeed fills remaining space.
 * SendMessage is now inside ChatFeed as sticky element (ChatGPT architecture).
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
        <T>Skip to main content</T>
      </a>

      {/* Mobile thread/settings drawer */}
      <ThreadDrawer
        open={mobileDrawerOpen()}
        onClose={() => setMobileDrawerOpen(false)}
      />
      <NativeEdgeGestures />

      {/* TopBar - fixed height */}
      <div class="shrink-0">{props.topBar}</div>
      {/* ChatFeed fills remaining space with its own scroll */}
      {/* SendMessage is now sticky inside ChatFeed for proper scroll anchoring */}
      {/* overflow-hidden is CRITICAL to constrain child height for scrolling */}
      <main id="main-content" class="flex-1 min-h-0 overflow-hidden">
        {props.chatFeed}
      </main>
    </div>
  )
}
