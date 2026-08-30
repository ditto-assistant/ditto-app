import { createSignal, Show } from "solid-js"
import { ExternalLink, Loader2, Monitor } from "lucide-solid"
import { z } from "zod"
import { browserViewURL, createBrowserSession } from "@/api/browserSessions"
import { Button } from "@/components/ui/button"
import { openBrowserSessionOverlay } from "./BrowserSessionOverlay"

const BrowserToolResultSchema = z.object({
  id: z.string(),
  viewUrl: z.string(),
  page: z.object({ title: z.string(), url: z.string() }),
})

export function parseBrowserToolResult(value: unknown) {
  const result = BrowserToolResultSchema.safeParse(value)
  return result.success ? result.data : null
}

export function BrowserSessionCard(props: {
  session: z.infer<typeof BrowserToolResultSchema>
}) {
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal("")

  const openView = async () => {
    setLoading(true)
    setError("")
    try {
      const session = await createBrowserSession()
      openBrowserSessionOverlay(browserViewURL(session.viewUrl))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Browser unavailable")
    } finally {
      setLoading(false)
    }
  }

  return (
    <div class="rounded-xl border border-border/70 bg-card p-4 shadow-sm">
      <div class="flex items-start gap-3">
        <div class="rounded-lg bg-primary/10 p-2 text-primary">
          <Monitor size={18} />
        </div>
        <div class="min-w-0 flex-1">
          <div class="font-medium">Remote browser ready</div>
          <div class="mt-0.5 truncate text-sm text-muted-foreground">
            {props.session.page.title ||
              props.session.page.url ||
              "Sign in securely, then hand control back to Ditto."}
          </div>
          <Show when={error()}>
            <div class="mt-2 text-xs text-destructive">{error()}</div>
          </Show>
        </div>
        <Button size="sm" onClick={openView} disabled={loading()}>
          <Show
            when={!loading()}
            fallback={<Loader2 size={15} class="animate-spin" />}
          >
            Open <ExternalLink size={14} class="ml-1.5" />
          </Show>
        </Button>
      </div>
    </div>
  )
}
