import { Monitor } from "lucide-solid"
import { z } from "zod"
import { requestBrowser } from "@/hooks/useHomeScreen"
import { Button } from "@/components/ui/button"

const BrowserToolResultSchema = z.object({
  id: z.string(),
  viewUrl: z.string(),
  page: z.object({ title: z.string(), url: z.string() }),
})

export const isBrowserToolName = (name: string | undefined) =>
  name?.startsWith("browser_") ?? false

export function parseBrowserToolResult(value: unknown) {
  if (typeof value === "string") {
    try {
      return parseBrowserToolResult(JSON.parse(value))
    } catch {
      return null
    }
  }
  const result = BrowserToolResultSchema.safeParse(value)
  return result.success ? result.data : null
}

export function BrowserSessionCard(props: {
  session: z.infer<typeof BrowserToolResultSchema>
}) {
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
        </div>
        <Button size="sm" onClick={requestBrowser}>
          Open browser
        </Button>
      </div>
    </div>
  )
}
