import { JSX } from "solid-js"

interface MobileLayoutProps {
  topBar: JSX.Element
  chatFeed: JSX.Element
  sendMessage: JSX.Element
}

/**
 * Mobile/tablet layout - simple flex column.
 * TopBar has fixed height, ChatFeed fills remaining space, SendMessage at bottom.
 */
export default function MobileLayout(props: MobileLayoutProps) {
  return (
    <div class="app fixed inset-0 touch-pan-y flex flex-col">
      {/* TopBar - fixed height */}
      <div class="shrink-0">{props.topBar}</div>
      {/* ChatFeed fills remaining space with its own scroll */}
      {/* overflow-hidden is CRITICAL to constrain child height for scrolling */}
      <main class="flex-1 min-h-0 overflow-hidden">{props.chatFeed}</main>
      {/* SendMessage at bottom */}
      <footer class="shrink-0">{props.sendMessage}</footer>
    </div>
  )
}
