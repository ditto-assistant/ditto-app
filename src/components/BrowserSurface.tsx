import {
  createResource,
  createSignal,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { KeyRound, Monitor, RefreshCw } from "lucide-solid"
import {
  type BrowserSession,
  browserViewURL,
  createBrowserSession,
} from "@/api/browserSessions"
import { Button } from "@/components/ui/button"

export default function BrowserSurface() {
  const [generation, setGeneration] = createSignal(1)
  const [disconnected, setDisconnected] = createSignal(false)
  const [session] = createResource(generation, async () => {
    setDisconnected(false)
    return createBrowserSession()
  })

  const retry = () => {
    setGeneration((value) => value + 1)
  }

  const handleMessage = (event: MessageEvent) => {
    if (event.data === "browserbase-disconnected") setDisconnected(true)
  }

  onMount(() => window.addEventListener("message", handleMessage))
  onCleanup(() => window.removeEventListener("message", handleMessage))

  const viewURL = (value: BrowserSession) => browserViewURL(value.viewUrl)

  return (
    <section
      class="main-surface-shell"
      data-main-surface="browser"
      aria-label="Remote browser"
    >
      <div class="main-surface-header flex min-h-14 items-center gap-3">
        <Monitor size={18} class="shrink-0 text-primary" />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <h1 class="text-sm font-medium">Browser</h1>
            <Show when={session() && !disconnected()}>
              <span class="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <span class="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Live
              </span>
            </Show>
          </div>
          <div class="truncate text-xs text-muted-foreground">
            Watch Ditto navigate, or take control at any time.
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          class="gap-2"
          onClick={retry}
          disabled={session.loading}
        >
          <RefreshCw size={15} class={session.loading ? "animate-spin" : ""} />
          Reconnect
        </Button>
      </div>

      <Show when={disconnected()}>
        <div class="flex items-center justify-between gap-3 border-b bg-destructive/5 px-4 py-2 text-sm">
          <span>
            The live view disconnected. The browser session is still saved.
          </span>
          <Button variant="outline" size="sm" onClick={retry}>
            Reconnect
          </Button>
        </div>
      </Show>

      <Show when={session.error}>
        <div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <Monitor size={28} class="text-muted-foreground" />
          <div>
            <div class="font-medium">Couldn’t open the remote browser</div>
            <div class="mt-1 text-sm text-muted-foreground">
              Your saved session is safe. Try reconnecting.
            </div>
          </div>
          <Button onClick={retry}>Try again</Button>
        </div>
      </Show>

      <Show when={session()} keyed>
        {(value) => (
          <iframe
            class="min-h-0 flex-1 border-0 bg-black"
            src={viewURL(value)}
            title="Remote browser control"
            allow="autoplay; clipboard-read; clipboard-write; fullscreen"
          />
        )}
      </Show>

      <div class="flex items-center gap-2 border-t bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
        <KeyRound size={14} class="shrink-0" />
        Sign-ins stay inside your isolated browser profile, even when you leave
        this view.
      </div>
    </section>
  )
}
