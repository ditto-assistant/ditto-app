import { Monitor } from "lucide-solid"
import {
  type BrowserSession,
  isDesktopBrowserSession,
} from "@/api/browserSessions"
import { requestBrowser } from "@/hooks/useHomeScreen"
import { Button } from "@/components/ui/button"

export function BrowserSessionCard(props: { session: BrowserSession }) {
  const isDesktop = () => isDesktopBrowserSession(props.session)
  return (
    <div class="rounded-xl border border-border/70 bg-card p-4 shadow-sm">
      <div class="flex items-start gap-3">
        <div class="rounded-lg bg-primary/10 p-2 text-primary">
          <Monitor size={18} />
        </div>
        <div class="min-w-0 flex-1">
          <div class="font-medium">
            {isDesktop() ? "Remote computer ready" : "Remote browser ready"}
          </div>
          <div class="mt-0.5 truncate text-sm text-muted-foreground">
            {props.session.page.title ||
              props.session.page.url ||
              (isDesktop()
                ? "Watch live or take control, then hand back to Ditto."
                : "Sign in securely, then hand control back to Ditto.")}
          </div>
        </div>
        <Button
          size="sm"
          onClick={() =>
            requestBrowser(isDesktop() ? props.session : undefined)
          }
        >
          {isDesktop() ? "Take control" : "Open browser"}
        </Button>
      </div>
    </div>
  )
}
