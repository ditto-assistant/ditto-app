import { AlertTriangle, Copy, Home } from "lucide-solid"
import { createSignal, Errored, For, onSettled, Show } from "solid-js"
import { DittoLoader } from "@/components/brand"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { analyticsErrorType } from "@/lib/analyticsLabels"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  handleLazyLoadError,
  isOutdatedChunkError,
  recoverFromBrokenBuild,
} from "@/lib/updateService"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

interface RouterErrorBoundaryProps {
  children: JSX.Element
  /**
   * Called once the routes inside this boundary have rendered and settled
   * WITHOUT reaching it. Never called for a render this boundary caught, so it
   * is the app's evidence that the running build works (DITTO-1788).
   */
  onRendered?: () => void
}

// Lives INSIDE the boundary: a child that throws while rendering or settling
// replaces this subtree with the fallback, which disposes it before its
// onSettled can run. A sibling outside the boundary would report success for
// a crash.
function RenderedSignal(props: {
  onRendered?: () => void
  children: JSX.Element
}) {
  onSettled(() => props.onRendered?.())
  return props.children
}

// Guards the auto-update reload against a loop: if a fresh load STILL throws a
// chunk error within this window (a genuinely broken deploy / SW), we show the
// error UI instead of reloading forever.
const CHUNK_RELOAD_GUARD_KEY = "ditto:chunkAutoReloadAt"
const CHUNK_RELOAD_WINDOW_MS = 15_000

export function recentlyAutoReloaded(): boolean {
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) || "0")
    return Number.isFinite(last) && Date.now() - last < CHUNK_RELOAD_WINDOW_MS
  } catch {
    return false
  }
}

// How long "Updating Ditto…" may stay up before it admits it is stuck. The
// recovery normally navigates within a couple of seconds; a spinner with no
// way out was the other half of the white-screen report (DITTO-2475).
const UPDATING_STUCK_AFTER_MS = 12_000

/** The strongest repair a person can ask for from a broken page. */
export function reloadLatestBuild() {
  // index.html's guard drops the cached build first, so a reload cannot be
  // answered with the same stale shell again. Drafts are not in Cache Storage.
  if (typeof window.__dittoResetCachedBuild === "function") {
    window.__dittoResetCachedBuild()
    return
  }
  window.location.reload()
}

// Shown briefly when a stale-chunk error is caught: pulls the new version in
// place (activates the new service worker, or reloads onto the current deploy,
// keeping the SAME URL so an in-progress OAuth / cursor-mcp flow survives)
// instead of stranding the user on a dead-end "Something Went Wrong" page.
export function AppUpdatingScreen(props: {
  component?: string
  class?: string
  onStuck?: () => void
}) {
  const t = useT()
  // Which boundary recovered, so router and app-root recoveries are counted
  // apart (the app root catches a missing app-shell chunk).
  const component = props.component ?? "Router"
  const [stuck, setStuck] = createSignal(false)
  const markStuck = () => {
    setStuck(true)
    props.onStuck?.()
  }
  onSettled(() => {
    // A stale-chunk auto-update is a RECOVERY, not a crash, and it is invisible
    // to the user (a flash, then the app works). Counting it separately is what
    // tells deploy churn apart from a real fault — without it, a rise in router
    // errors reads as a regression when it is just a rollout.
    track("error", { component, action: "auto_update" })
    try {
      sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()))
    } catch {
      /* sessionStorage unavailable — the recovery still hard-reloads */
    }
    // A stale-chunk error is PROOF the running build is already broken, so
    // this activates a waiting worker without asking — but through the
    // budgeted recovery path, so a deploy that is broken in the new build too
    // stops reloading and falls through to the error UI.
    if (!recoverFromBrokenBuild("stale chunk import failed")) {
      // Out of automatic attempts: say so and offer the button, instead of a
      // spinner that waits for a reload that is never coming.
      markStuck()
      return
    }
    const timer = setTimeout(markStuck, UPDATING_STUCK_AFTER_MS)
    return () => clearTimeout(timer)
  })
  return (
    <div
      class={cn(
        "min-h-screen flex flex-col items-center justify-center gap-4 p-4 bg-background text-center",
        props.class
      )}
      data-testid="app-updating-screen"
    >
      <Show
        when={stuck()}
        fallback={
          <DittoLoader
            size={48}
            label={t(msg("Updating Ditto to the latest version…"))}
            delayedLabel
          />
        }
      >
        <h1 class="text-xl font-semibold text-foreground">
          <T>Ditto couldn’t finish updating</T>
        </h1>
        <p class="max-w-sm text-muted-foreground">
          <T>Reload to get the latest version. Ditto kept your drafts.</T>
        </p>
        <Button
          onClick={() => {
            track("error", { component, action: "updating_reload" })
            reloadLatestBuild()
          }}
          class="min-h-11 cursor-pointer"
        >
          <T>Reload Ditto</T>
        </Button>
      </Show>
    </div>
  )
}

/**
 * What a crashed app shows, for the router boundary and the app-root boundary
 * alike. It renders on its own: it never re-renders the subtree that threw.
 */
export function AppErrorFallback(props: {
  error: unknown
  /**
   * The analytics `component` for this boundary's crash, recovery and action
   * events (`auto_update`, `updating_reload`, `go_home`, `retry`,
   * `copy_details`).
   */
  component?: string
  /**
   * Whether this fallback reports the crash itself. The app-root boundary
   * passes false because it tracks its own crash event.
   */
  reportCrash?: boolean
}) {
  const error = props.error
  const component = props.component ?? "Router"
  // A deploy rotates content-hashed chunk filenames, so a browser still on the
  // old shell can't fetch a lazy route chunk ("Failed to fetch dynamically
  // imported module"). There is nothing to retry — the chunk is gone — so pull
  // the new version in place instead of showing a dead-end error. Guarded so a
  // genuinely broken deploy falls through to the error UI, not a reload loop.
  const outdated = isOutdatedChunkError(error)
  // Marks the running build outdated, so every later path (Retry below, the
  // update prompt) knows "nothing waiting" still means "leave this build".
  if (outdated) handleLazyLoadError(error)
  if (outdated && !recentlyAutoReloaded()) {
    return <AppUpdatingScreen component={component} />
  }
  return (
    <AppCrashScreen
      error={error}
      outdated={outdated}
      component={component}
      reportCrash={props.reportCrash ?? true}
    />
  )
}

function AppCrashScreen(props: {
  error: unknown
  outdated: boolean
  component: string
  reportCrash: boolean
}) {
  const t = useT()
  // A fallback instance renders one caught error; it never changes.
  const error = props.error
  const outdated = props.outdated
  const component = props.component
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
    track("error", { component, action: "go_home" })
    // Hard navigation so a stale shell fetches fresh assets for "/".
    window.location.href = "/"
  }

  const handleReload = () => {
    track("error", { component, action: "retry" })
    // A repeated chunk failure already exhausted the ordinary update path.
    // Repair the cached shell on explicit retry, preserving the signup URL.
    if (outdated) return reloadLatestBuild()
    window.location.reload()
  }

  // No composer is mounted behind a full-screen crash, so "Send feedback"
  // cannot reach the agent from here. Copy a short report instead — the
  // Error ID ties it to the analytics event — for the user to paste into any
  // chat once they are back. (This used to open a PUBLIC GitHub issue
  // prefilled with the stack trace.)
  const [copied, setCopied] = createSignal(false)
  const handleCopyDetails = async () => {
    track("error", { component, action: "copy_details" })
    const ok = await copyTextToClipboard(
      [
        `Reference: ${errorId()}`,
        `Error: ${getErrorMessage()}`,
        `Where: ${window.location.pathname}`,
        `When: ${new Date().toISOString()}`,
      ].join("\n")
    )
    setCopied(ok)
  }

  console.error("Router error caught:", error)

  const [errorId] = createSignal(Date.now().toString(36).toUpperCase())

  // This screen used to be the app's one totally silent dead end: it is the
  // outermost route boundary, so a crash that reaches it takes the WHOLE app,
  // and it reported nothing at all. The connector OAuth callback had the same
  // shape of hole (#2343) and it hid a bug from every dashboard for a month
  // until a user reported it by hand.
  //
  // Only the error's class goes to analytics (DITTO-2772): the message and
  // stack can quote user content, URLs and ids, and the on-screen `errorId`
  // would tie a user's screenshot to their event. `outdated` separates a stale
  // deploy chunk that got past the auto-update guard from a real fault.
  if (props.reportCrash) {
    track("error", {
      component,
      error_type: analyticsErrorType(error),
      outdated,
    })
  }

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
              <Show when={outdated} fallback={<T>Something Went Wrong</T>}>
                <T>Ditto couldn’t finish updating</T>
              </Show>
            </h1>
            <p class="text-lg text-muted-foreground max-w-md">
              <Show
                when={outdated}
                fallback={
                  <T>
                    We encountered a navigation error. Let's get you back on
                    track.
                  </T>
                }
              >
                <T>Reload to get the latest version. Ditto kept your drafts.</T>
              </Show>
            </p>
          </div>

          {/* Technical details are for developers: dev builds only. */}
          <Show when={import.meta.env.DEV}>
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
          </Show>

          <Separator class="bg-border/50" />

          {/* Action Buttons */}
          <div class="flex flex-col sm:flex-row gap-3 w-full max-w-md">
            <Button
              onClick={handleGoHome}
              variant={outdated ? "outline" : "default"}
              class={cn(
                "flex-1 gap-2",
                !outdated &&
                  "bg-primary/90 hover:bg-primary text-primary-foreground",
                "transition-all duration-200 hover:shadow-[0_0_15px_rgba(29,78,216,0.3)]",
                "active:scale-[0.98] cursor-pointer"
              )}
            >
              <Home class="h-4 w-4" />
              <T>Go Home</T>
            </Button>

            <Button
              onClick={handleReload}
              variant={outdated ? "default" : "outline"}
              class={cn(
                "flex-1 gap-2",
                outdated ? "order-first" : "border-border/60 hover:bg-muted/60",
                "transition-all duration-200 active:scale-[0.98] cursor-pointer"
              )}
            >
              <AlertTriangle class="h-4 w-4" />
              <Show when={outdated} fallback={<T>Retry</T>}>
                <T>Reload Ditto</T>
              </Show>
            </Button>
          </div>

          <Separator class="bg-border/30" />

          {/* Report Issue Section */}
          <div class="flex flex-col items-center space-y-3">
            <p class="text-sm text-muted-foreground">
              <T>
                If this keeps happening, copy the details and send them to Ditto
                from any chat.
              </T>
            </p>
            <Button
              onClick={() => void handleCopyDetails()}
              variant="outline"
              size="sm"
              class={cn(
                "gap-2 bg-secondary/40 hover:bg-secondary/60 border-secondary/50",
                "text-secondary-foreground transition-all duration-200",
                "hover:shadow-[0_0_15px_rgba(148,163,184,0.2)] active:scale-95 cursor-pointer"
              )}
            >
              <Copy class="h-4 w-4" />
              {copied() ? t(msg("Details copied")) : t(msg("Copy details"))}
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

export function RouterErrorBoundary(props: RouterErrorBoundaryProps) {
  return (
    <Errored fallback={(error) => <AppErrorFallback error={error()} />}>
      <RenderedSignal onRendered={props.onRendered}>
        {props.children}
      </RenderedSignal>
    </Errored>
  )
}

/** @public - Used by App.tsx router */
export default RouterErrorBoundary
