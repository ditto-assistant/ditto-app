import { AlertTriangle, Bug, ExternalLink, Home } from "lucide-solid"
import { createSignal, ErrorBoundary, For, JSX, onMount } from "solid-js"
import { DittoLoader } from "@/components/brand"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import {
  applyUpdate,
  isOutdatedChunkError,
  recoverFromBrokenBuild,
} from "@/lib/updateService"
import { cn } from "@/lib/utils"

interface RouterErrorBoundaryProps {
  children: JSX.Element
}

// Guards the auto-update reload against a loop: if a fresh load STILL throws a
// chunk error within this window (a genuinely broken deploy / SW), we show the
// error UI instead of reloading forever.
const CHUNK_RELOAD_GUARD_KEY = "ditto:chunkAutoReloadAt"
const CHUNK_RELOAD_WINDOW_MS = 15_000

function recentlyAutoReloaded(): boolean {
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) || "0")
    return Number.isFinite(last) && Date.now() - last < CHUNK_RELOAD_WINDOW_MS
  } catch {
    return false
  }
}

// Shown briefly when a stale-chunk error is caught: pulls the new version in
// place (clears build caches, activates the new service worker, reloads the
// SAME URL so an in-progress OAuth / cursor-mcp flow survives) instead of
// stranding the user on a dead-end "Something Went Wrong" page.
function AppUpdatingScreen() {
  const t = useT()
  onMount(() => {
    // A stale-chunk auto-update is a RECOVERY, not a crash, and it is invisible
    // to the user (a flash, then the app works). Counting it separately is what
    // tells deploy churn apart from a real fault — without it, a rise in router
    // errors reads as a regression when it is just a rollout.
    track("error", { component: "Router", action: "auto_update" })
    try {
      sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()))
    } catch {
      /* sessionStorage unavailable — the recovery still hard-reloads */
    }
    // A stale-chunk error is PROOF the running build is already broken, so
    // this activates a waiting worker without asking — but through the
    // budgeted recovery path, so a deploy that is broken in the new build too
    // stops reloading and falls through to the error UI.
    recoverFromBrokenBuild("stale chunk import failed")
  })
  return (
    <div class="min-h-screen flex flex-col items-center justify-center p-4 bg-background text-center">
      <DittoLoader
        size={48}
        label={t(msg("Updating Ditto to the latest version…"))}
        delayedLabel
      />
    </div>
  )
}

export function RouterErrorBoundary(props: RouterErrorBoundaryProps) {
  const t = useT()
  const fallback = (error: Error) => {
    // A deploy rotates content-hashed chunk filenames, so a browser still on the
    // old shell can't fetch a lazy route chunk ("Failed to fetch dynamically
    // imported module"). There is nothing to retry — the chunk is gone — so pull
    // the new version in place instead of showing a dead-end error. Guarded so a
    // genuinely broken deploy falls through to the error UI, not a reload loop.
    if (isOutdatedChunkError(error) && !recentlyAutoReloaded()) {
      return <AppUpdatingScreen />
    }

    const getErrorMessage = (): string => {
      if (error instanceof Error) {
        return error.message
      }
      if (typeof error === "string") {
        return error
      }
      return t(msg("Unknown routing error"))
    }

    const getErrorDetails = () => {
      if (error instanceof Error) {
        return {
          type: "Navigation Error",
          message: error.message,
          stack: error.stack,
        }
      }
      return {
        type: "Unknown Error",
        details: String(error),
      }
    }

    const handleGoHome = () => {
      track("error", { component: "Router", action: "go_home" })
      // Hard navigation so a stale shell fetches fresh assets for "/".
      window.location.href = "/"
    }

    const handleReload = () => {
      track("error", { component: "Router", action: "retry" })
      // A soft reset() just re-runs the same failed import. For a stale-chunk
      // error pull the new version; otherwise hard-reload the SAME URL (which
      // preserves query params like an in-progress OAuth flow).
      if (isOutdatedChunkError(error)) {
        applyUpdate()
        return
      }
      window.location.reload()
    }

    const handleReportIssue = () => {
      track("error", { component: "Router", action: "report_issue" })
      const issueTitle = encodeURIComponent(
        `Routing Error: ${getErrorMessage()}`
      )

      let errorInfo = ""
      if (error instanceof Error) {
        errorInfo = `**Error Message:**
\`${error.message}\`

**Stack Trace:**
\`\`\`
${error.stack || "No stack trace available"}
\`\`\``
      } else {
        errorInfo = `**Error Details:**
\`${String(error)}\``
      }

      const issueBody = encodeURIComponent(
        `## Routing Error Report

${errorInfo}

**Browser Information:**
- User Agent: ${navigator.userAgent}
- URL: ${window.location.href}
- Timestamp: ${new Date().toISOString()}

**Steps to Reproduce:**
1. [Please describe the navigation or routing action that led to this error]

**Expected Behavior:**
[Please describe what you expected to happen during navigation]

**Actual Behavior:**
The routing failed with the error shown above.`
      )

      const issueURL = `https://github.com/ditto-assistant/ditto-app/issues/new?title=${issueTitle}&body=${issueBody}&labels=bug,routing`
      window.open(issueURL, "_blank", "noopener,noreferrer")
    }

    console.error("Router error caught:", error)

    const [errorId] = createSignal(Date.now().toString(36).toUpperCase())

    // This screen used to be the app's one totally silent dead end: it is the
    // outermost route boundary, so a crash that reaches it takes the WHOLE app,
    // and it reported nothing at all. The connector OAuth callback had the same
    // shape of hole (#2343) and it hid a bug from every dashboard for a month
    // until a user reported it by hand.
    //
    // `errorId` is the code printed at the bottom of this screen, so a user's
    // screenshot ties straight back to the event. `outdated` separates a stale
    // deploy chunk that got past the auto-update guard from a real fault.
    track("error", {
      component: "Router",
      error: getErrorMessage(),
      stack:
        error instanceof Error ? (error.stack ?? "").substring(0, 500) : "",
      outdated: isOutdatedChunkError(error),
      errorId: errorId(),
    })

    return (
      <div class="min-h-screen flex items-center justify-center p-4 bg-background">
        <Card class="w-full max-w-2xl p-8 border-destructive/20 bg-linear-to-b from-background to-muted/20">
          <div class="flex flex-col items-center text-center space-y-6">
            {/* Error Icon */}
            <div class="relative">
              <div class="absolute inset-0 bg-destructive/20 rounded-full blur-xl scale-150" />
              <div class="relative bg-destructive/10 p-4 rounded-full border border-destructive/30">
                <AlertTriangle class="h-12 w-12 text-destructive" />
              </div>
            </div>

            {/* Error Title */}
            <div class="space-y-2">
              <h1 class="text-3xl font-bold text-foreground">
                <T>Something Went Wrong</T>
              </h1>
              <p class="text-lg text-muted-foreground max-w-md">
                <T>
                  We encountered a navigation error. Let's get you back on
                  track.
                </T>
              </p>
            </div>

            {/* Error Message */}
            <div class="bg-muted/50 px-4 py-2 rounded-md border">
              <p class="text-sm font-medium text-foreground">
                {getErrorMessage()}
              </p>
            </div>

            {/* Error Details (Collapsible) */}
            <details class="w-full max-w-lg">
              <summary class="cursor-pointer text-sm text-muted-foreground hover:text-foreground transition-colors">
                <T>View technical details</T>
              </summary>
              <div class="mt-3 p-4 bg-muted/50 rounded-md border text-left">
                <div class="space-y-2 text-sm font-mono">
                  <For each={Object.entries(getErrorDetails())}>
                    {([key, value]) => (
                      <div>
                        <span class="font-semibold text-destructive capitalize">
                          {key}:
                        </span>
                        <p class="text-muted-foreground break-all">
                          {typeof value === "object"
                            ? JSON.stringify(value, null, 2)
                            : String(value)}
                        </p>
                      </div>
                    )}
                  </For>
                </div>
              </div>
            </details>

            <Separator class="bg-border/50" />

            {/* Action Buttons */}
            <div class="flex flex-col sm:flex-row gap-3 w-full max-w-md">
              <Button
                onClick={handleGoHome}
                class={cn(
                  "flex-1 gap-2 bg-primary/90 hover:bg-primary text-primary-foreground",
                  "transition-all duration-200 hover:shadow-[0_0_15px_rgba(29,78,216,0.3)]",
                  "active:scale-[0.98] cursor-pointer"
                )}
              >
                <Home class="h-4 w-4" />
                <T>Go Home</T>
              </Button>

              <Button
                onClick={handleReload}
                variant="outline"
                class={cn(
                  "flex-1 gap-2 border-border/60 hover:bg-muted/60",
                  "transition-all duration-200 active:scale-[0.98] cursor-pointer"
                )}
              >
                <AlertTriangle class="h-4 w-4" />
                <T>Retry</T>
              </Button>
            </div>

            <Separator class="bg-border/30" />

            {/* Report Issue Section */}
            <div class="flex flex-col items-center space-y-3">
              <p class="text-sm text-muted-foreground">
                <T>Help us improve Ditto by reporting this routing error</T>
              </p>
              <Button
                onClick={handleReportIssue}
                variant="outline"
                size="sm"
                class={cn(
                  "gap-2 bg-secondary/40 hover:bg-secondary/60 border-secondary/50",
                  "text-secondary-foreground transition-all duration-200",
                  "hover:shadow-[0_0_15px_rgba(148,163,184,0.2)] active:scale-95 cursor-pointer"
                )}
              >
                <Bug class="h-4 w-4" />
                <T>Report Issue</T>
                <ExternalLink class="h-3 w-3 ml-1 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:translate-y-[-0.5px]" />
              </Button>
            </div>

            {/* Footer */}
            <div class="text-xs text-muted-foreground/60 pt-4">
              <T>
                Error ID: <Var>{errorId()}</Var>
              </T>
            </div>
          </div>
        </Card>
      </div>
    )
  }

  return <ErrorBoundary fallback={fallback}>{props.children}</ErrorBoundary>
}

/** @public - Used by App.tsx router */
export default RouterErrorBoundary
