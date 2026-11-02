import { Monitor } from "lucide-solid"
import type { BrowserSession } from "@/api/browserSessions"
import { requestBrowser } from "@/hooks/useHomeScreen"
import { Button } from "@/components/ui/button"

export function BrowserSessionCard(props: { session: BrowserSession }) {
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
