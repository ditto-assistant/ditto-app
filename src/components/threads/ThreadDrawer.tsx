import { createEffect, onCleanup, Suspense } from "solid-js"
import { Portal } from "solid-js/web"
import { msg, useT } from "@/i18n"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { cn } from "@/lib/utils"
import { MenuPanelContent } from "./MenuPanelContent"

interface ThreadDrawerProps {
  open: boolean
  onClose: () => void
}

export function ThreadDrawer(props: ThreadDrawerProps) {
  const t = useT()
  let drawerRef: HTMLDivElement | undefined

  const getDefaultReturnFocusTarget = () =>
    document.querySelector<HTMLElement>(
      "[data-modal-return-focus-default='true']"
    )

  // Prevent body scroll when open
  createEffect(() => {
    document.body.style.overflow = props.open ? "hidden" : ""
    onCleanup(() => {
      document.body.style.overflow = ""
    })
  })

  createEffect(() => {
    if (!props.open || !drawerRef) return

    const activeElement = document.activeElement
    const returnFocusTo =
      activeElement instanceof HTMLElement &&
      activeElement !== document.body &&
      activeElement !== document.documentElement
        ? activeElement
        : getDefaultReturnFocusTarget()

    const releaseFocusTrap = activateModalFocusTrap({
      modalElement: drawerRef,
      onClose: props.onClose,
      returnFocusTo,
    })

    onCleanup(() => {
      releaseFocusTrap()
    })
  })

  return (
    <Portal>
      {/* Backdrop */}
      <div
        class={cn(
          "fixed inset-0 z-[100] bg-background/80 transition-opacity duration-300",
          props.open
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none"
        )}
        onClick={props.onClose}
        aria-hidden="true"
      />

      {/* Drawer panel */}
      <div
        ref={(drawer) => {
          drawerRef = drawer
        }}
        data-modal-root={props.open ? "true" : undefined}
        data-modal-z-index={props.open ? "101" : undefined}
        data-thread-drawer-panel={props.open ? "true" : undefined}
        class={cn(
          "fixed left-0 top-0 bottom-0 z-[101] w-[85vw] max-w-[360px]",
          "bg-background border-r border-border flex flex-col",
          "transition-transform duration-300 ease-in-out",
          !props.open && "pointer-events-none"
        )}
        style={{
          transform: props.open ? "translateX(0)" : "translateX(-100%)",
          "padding-top": "env(safe-area-inset-top, 0px)",
        }}
        role={props.open ? "dialog" : undefined}
        aria-modal={props.open ? "true" : undefined}
        aria-label={props.open ? t(msg("Agents and settings")) : undefined}
        aria-hidden={!props.open}
        inert={!props.open}
      >
        {/* Own the drawer's Suspense boundary so a cold query read inside the
            always-mounted sidebar subtree (GraphSwitcher, ThreadSidebarContent,
            job badge) can only blank the drawer — never the app-wide
            AppSkeleton boundary, which would remount #main-content and lose
            scroll + focus everywhere. Mirrors DesktopLayout's left-sidebar
            boundary (#1965); the mobile path never got the equivalent. */}
        <Suspense fallback={<DrawerSidebarFallback />}>
          <MenuPanelContent onClose={props.onClose} />
        </Suspense>
      </div>
    </Portal>
  )
}

function DrawerSidebarFallback() {
  const t = useT()
  return (
    <div class="h-full p-3" aria-label={t(msg("Loading navigation"))}>
      <div class="flex h-full flex-col gap-3">
        <div class="h-8 w-8 rounded-md bg-muted/70" />
        <div class="space-y-2">
          <div class="h-9 rounded-md bg-muted/60" />
          <div class="h-9 rounded-md bg-muted/45" />
          <div class="h-9 rounded-md bg-muted/45" />
        </div>
        <div class="mt-auto space-y-2">
          <div class="h-8 rounded-md bg-muted/35" />
          <div class="h-8 rounded-md bg-muted/35" />
        </div>
      </div>
    </div>
  )
}
