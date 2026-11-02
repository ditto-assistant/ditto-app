import { Show } from "solid-js"
import { Portal } from "@solidjs/web"
import { Button } from "@/components/ui/button"
import { T } from "@/i18n"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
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
        <div
          class="fixed inset-0 z-[2147483000] flex items-center justify-center bg-background p-6 text-foreground"
          role="dialog"
          aria-modal="true"
          aria-labelledby="connection-window-notice-title"
          data-testid="connection-window-notice"
        >
          <div class="w-full max-w-sm space-y-3 text-center">
            <h1
              id="connection-window-notice-title"
              class="text-lg font-semibold"
            >
              <T>Sign-in finished</T>
            </h1>
            <p class="text-sm leading-6 text-muted-foreground">
              <T>You can close this window and go back to Ditto.</T>
            </p>
            <div class="flex flex-col gap-2 pt-2 sm:flex-row sm:justify-center">
              <Button
                ref={(button: HTMLButtonElement) =>
                  queueMicrotask(() => button.focus())
                }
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
      </Portal>
    </Show>
  )
}
