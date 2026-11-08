import { createSignal, onSettled, Show } from "solid-js"
import { DittoLoader } from "@/components/brand"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { recoverFromStaleChunk } from "@/lib/updateService"

/**
 * Shown when a stale-chunk error is caught: a deploy deleted the hashed file
 * this tab's build needs, so the only fix is the new build. It hard-reloads the
 * SAME URL (so an in-progress OAuth / cursor-mcp flow survives) instead of
 * re-rendering the failed import, which is what left the app blank
 * (DITTO-2242).
 *
 * The reload is guarded: when a fresh load fails the same way inside the guard
 * window, this offers a manual reload instead of looping.
 */
export function AppUpdatingScreen(props: {
  component: "Router" | "AppRoot"
  reason: string
}) {
  const t = useT()
  const [refused, setRefused] = createSignal(false)
  onSettled(() => {
    // A stale-chunk auto-update is a RECOVERY, not a crash, and it is invisible
    // to the user (a flash, then the app works). Counting it separately is what
    // tells deploy churn apart from a real fault.
    track("error", { component: props.component, action: "auto_update" })
    if (!recoverFromStaleChunk(props.reason)) setRefused(true)
  })
  return (
    <div class="min-h-screen flex flex-col items-center justify-center gap-4 p-4 bg-background text-center">
      <Show
        when={refused()}
        fallback={
          <DittoLoader
            size={48}
            label={t(msg("Updating Ditto to the latest version…"))}
            delayedLabel
          />
        }
      >
        <p class="text-foreground">
          <T>Ditto couldn’t load the latest version.</T>
        </p>
        <Button onClick={() => window.location.reload()}>
          <T>Reload</T>
        </Button>
      </Show>
    </div>
  )
}
