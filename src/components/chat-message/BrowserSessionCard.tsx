import { onSettled, Show } from "solid-js"
import { Monitor } from "lucide-solid"
import {
  type BrowserSession,
  isDesktopBrowserSession,
} from "@/api/browserSessions"
import { requestBrowser } from "@/hooks/useHomeScreen"
import { Button } from "@/components/ui/button"
import { msg, useT } from "@/i18n"
import {
  registerBrowserSessionCard,
  scheduleBrowserSessionCardReconcile,
} from "@/lib/browserSessionCardDedupe"
import { isAboutBlankBrowserSession } from "@/lib/browserToolResult"

export function BrowserSessionCard(props: { session: BrowserSession }) {
  const t = useT()
  const isDesktop = () => isDesktopBrowserSession(props.session)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let rootRef!: HTMLDivElement
  // A later card for the same session supersedes this one (FB-112).
  onSettled(() => {
    if (!rootRef) return
    return registerBrowserSessionCard(
      rootRef,
      () => props.session.id,
      () => isAboutBlankBrowserSession(props.session)
    )
  })
  onSettled(() => {
    void props.session.id
    void props.session.page.url
    void props.session.page.title
    scheduleBrowserSessionCardReconcile()
  })
  return (
    <div
      ref={rootRef}
      data-browser-session-card={props.session.id}
      class="rounded-xl border border-border/70 bg-card p-4 shadow-sm"
    >
      <div class="flex flex-wrap items-start gap-3">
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
        <div class="flex shrink-0 items-center gap-2">
          <Show when={isDesktop()}>
            <Button
              size="sm"
              variant="outline"
              onClick={() => requestBrowser(props.session)}
            >
              {t(msg("Watch live"))}
            </Button>
          </Show>
          <Button
            size="sm"
            onClick={() =>
              requestBrowser(isDesktop() ? props.session : undefined, {
                control: true,
              })
            }
          >
            {isDesktop() ? "Take control" : "Open browser"}
          </Button>
        </div>
      </div>
    </div>
  )
}
