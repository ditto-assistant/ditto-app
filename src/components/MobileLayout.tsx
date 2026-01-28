import { JSX } from "solid-js"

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
  return (
    <div class="app fixed inset-0 touch-pan-y flex flex-col">
      {/* TopBar - fixed height */}
      <div class="shrink-0">{props.topBar}</div>
      {/* ChatFeed fills remaining space with its own scroll */}
      {/* SendMessage is now sticky inside ChatFeed for proper scroll anchoring */}
      {/* overflow-hidden is CRITICAL to constrain child height for scrolling */}
      <main class="flex-1 min-h-0 overflow-hidden">{props.chatFeed}</main>
    </div>
  )
}
