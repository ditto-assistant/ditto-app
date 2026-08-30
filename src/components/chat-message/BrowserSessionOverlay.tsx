import { createSignal, Show } from "solid-js"
import { KeyRound, Monitor, X } from "lucide-solid"
import { Portal } from "solid-js/web"
import { Button } from "@/components/ui/button"

const [browserViewURL, setBrowserViewURL] = createSignal("")

export function openBrowserSessionOverlay(url: string) {
  setBrowserViewURL(url)
}

export function BrowserSessionOverlayHost() {
  return (
    <Show when={browserViewURL()}>
      <Portal mount={document.getElementById("modal-root") ?? document.body}>
        <div
          class="fixed inset-0 z-[100] flex flex-col bg-background"
          role="dialog"
          aria-modal="true"
          aria-label="Remote browser"
        >
          <div class="flex h-14 items-center gap-3 border-b px-4">
            <Monitor size={18} class="text-primary" />
            <div class="min-w-0 flex-1">
              <div class="text-sm font-medium">Remote browser</div>
              <div class="truncate text-xs text-muted-foreground">
                Sign in here. Credentials stay inside your isolated browser
                profile.
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setBrowserViewURL("")}
              aria-label="Close remote browser"
            >
              <X size={18} />
            </Button>
          </div>
          <div class="flex items-start gap-3 border-b bg-muted/45 px-4 py-3 text-sm">
            <KeyRound size={17} class="mt-0.5 shrink-0 text-primary" />
            <div>
              <div class="font-medium">Use a passkey from your device</div>
              <div class="mt-0.5 text-xs text-muted-foreground">
                In the remote browser, choose “Use a phone or tablet,” then scan
                the QR code and approve nearby. Your passkey and private key
                never leave your device. Closing this view does not end the
                isolated browser session, so tabs and sign-in state remain when
                you return.
              </div>
            </div>
          </div>
          <iframe
            class="min-h-0 flex-1 border-0 bg-black"
            src={browserViewURL()}
            title="Remote browser control"
            allow="autoplay; clipboard-read; clipboard-write; fullscreen"
          />
        </div>
      </Portal>
    </Show>
  )
}
