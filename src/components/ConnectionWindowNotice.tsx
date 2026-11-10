import { onSettled, Show } from "solid-js"
import { Portal } from "@solidjs/web"
import { Button } from "@/components/ui/button"
import { T } from "@/i18n"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import {
  closeConnectionWindow,
  connectionWindowNoticeVisible,
  dismissConnectionWindowNotice,
} from "@/lib/connectionWindow"

/**
 * Covers the app in a sign-in window that finished but could not close itself
 * (see `closeConnectionWindow`), so the person knows they are done here and
 * where to go next.
 */
export default function ConnectionWindowNotice() {
  return (
    <Show when={connectionWindowNoticeVisible()}>
      <Portal mount={getInteractiveOverlayRoot()}>
        <NoticeDialog />
      </Portal>
    </Show>
  )
}

function NoticeDialog() {
  let dialog: HTMLDivElement | undefined
  let closeButton: HTMLButtonElement | undefined
  // A modal in every sense: focus stays inside and the app behind it is inert
  // until the person closes the window or chooses to stay.
  onSettled(() => {
    if (!dialog) return
    return activateModalFocusTrap({
      modalElement: dialog,
      initialFocusTarget: closeButton,
      onClose: dismissConnectionWindowNotice,
    })
  })
  return (
    <div
      ref={(element: HTMLDivElement) => (dialog = element)}
      class="fixed inset-0 z-[2147483000] flex items-center justify-center bg-background p-6 text-foreground"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connection-window-notice-title"
      tabindex={-1}
      data-modal-root="true"
      data-modal-z-index="2147483000"
      data-testid="connection-window-notice"
    >
      <div class="w-full max-w-sm space-y-3 text-center">
        <h1 id="connection-window-notice-title" class="text-lg font-semibold">
          <T>Sign-in finished</T>
        </h1>
        <p class="text-sm leading-6 text-muted-foreground">
          <T>You can close this window and go back to Ditto.</T>
        </p>
        <div class="flex flex-col gap-2 pt-2 sm:flex-row sm:justify-center">
          <Button
            ref={(element: HTMLButtonElement) => (closeButton = element)}
            class="min-h-11"
            onClick={() => closeConnectionWindow()}
          >
            <T>Close window</T>
          </Button>
          <Button
            variant="outline"
            class="min-h-11"
            onClick={dismissConnectionWindowNotice}
          >
            <T>Stay here</T>
          </Button>
        </div>
      </div>
    </div>
  )
}
