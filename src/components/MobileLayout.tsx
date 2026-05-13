import { createEffect, JSX, onCleanup, Show } from "solid-js"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { MenuPanelContent } from "@/components/threads/MenuPanelContent"
import "./MobileLayout.css"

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
  let sidebarOverlayRef: HTMLDivElement | undefined

  createEffect(() => {
    document.body.style.overflow = mobileDrawerOpen() ? "hidden" : ""
    onCleanup(() => {
      document.body.style.overflow = ""
    })
  })

  createEffect(() => {
    if (!mobileDrawerOpen() || !sidebarOverlayRef) return

    const releaseFocusTrap = activateModalFocusTrap({
      modalElement: sidebarOverlayRef,
      onClose: () => setMobileDrawerOpen(false),
      returnFocusTo: document.querySelector<HTMLElement>(
        "[data-mobile-sidebar-expand='true']"
      ),
    })

    onCleanup(() => {
      releaseFocusTrap()
    })
  })

  return (
    <div class="app mobile-layout-unified fixed inset-0 touch-pan-y flex">
      {/* Skip to main content link for keyboard navigation */}
      <a
        href="#main-content"
        class="absolute left-0 top-0 z-[9999] -translate-y-full bg-primary text-primary-foreground px-4 py-2 rounded-md focus:translate-y-0 focus:m-2 transition-transform"
      >
        Skip to main content
      </a>

      <aside class="narrow-left-sidebar" aria-label="Ditto navigation">
        <MenuPanelContent
          onClose={() => setMobileDrawerOpen(false)}
          persistent
          compact
          onToggleCompact={() => setMobileDrawerOpen(true)}
        />
      </aside>

      <Show when={mobileDrawerOpen()}>
        <div
          class="narrow-sidebar-backdrop"
          onClick={() => setMobileDrawerOpen(false)}
          aria-hidden="true"
        />
        <div
          ref={(el) => {
            sidebarOverlayRef = el
          }}
          class="narrow-sidebar-overlay"
          data-modal-root="true"
          data-modal-z-index="101"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
        >
          <MenuPanelContent
            onClose={() => setMobileDrawerOpen(false)}
            persistent
            overlay
            onToggleCompact={() => setMobileDrawerOpen(false)}
          />
        </div>
      </Show>

      <div class="flex min-w-0 flex-1 flex-col">
        {/* TopBar - fixed height */}
        <div class="shrink-0">{props.topBar}</div>
        {/* ChatFeed fills remaining space with its own scroll */}
        {/* SendMessage is now sticky inside ChatFeed for proper scroll anchoring */}
        {/* overflow-hidden is CRITICAL to constrain child height for scrolling */}
        <main id="main-content" class="flex-1 min-h-0 overflow-hidden">
          {props.chatFeed}
        </main>
      </div>
    </div>
  )
}
