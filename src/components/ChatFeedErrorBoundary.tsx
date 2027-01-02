import { AlertCircle, RefreshCw } from "lucide-solid"
import {
  type Component,
  createEffect,
  createSignal,
  Errored,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import {
  AppUpdatingScreen,
  recentlyAutoReloaded,
  reloadLatestBuild,
} from "@/components/RouterErrorBoundary"
import { T } from "@/i18n"
import { track } from "@/lib/analytics"
import { analyticsErrorType } from "@/lib/analyticsLabels"
import { handleLazyLoadError, isOutdatedChunkError } from "@/lib/updateService"
import { Button } from "./ui/button"
import type { JSX } from "@solidjs/web"

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

interface ChatFeedErrorBoundaryProps {
  children: JSX.Element
  /**
   * When this changes (e.g. switching agents, threads, or surfaces), an active
   * error screen resets automatically so one crashed view does not strand the
   * user after they navigate elsewhere.
   */
  resetKey?: string
  personalPR?: boolean
  /** The view inside is not a conversation (Settings, Library, …). */
  outsideChat?: boolean
}

function OptionalLazyFallback(props: {
  name: string
  error: Error
  reset: () => void
  fallback?: JSX.Element | ((retry: () => void) => JSX.Element)
}) {
  const error = untrack(() => props.error)
  const name = untrack(() => props.name)
  const outdated = isOutdatedChunkError(error)

  // Mark stale chunks synchronously so the update prompt still surfaces even
  // if a parent <Show> unmounts this fallback before onSettled runs.
  // The surrounding conversation and composer remain mounted and usable, so
  // avoid an unconsented reload (recoverFromBrokenBuild skips draft flush and
  // is reserved for unrendered views).
  if (outdated) {
    handleLazyLoadError(error)
  }

  onSettled(() => {
    if (!outdated) {
      console.warn(`[${name}] unavailable`, error)
    }
    track("error", {
      component: "ChatFeed",
      context: name,
      error_type: analyticsErrorType(error),
      outdated,
    })

    // Recover automatically from transient non-chunk network failures once
    // connectivity returns (Solid 2's lazy() clears its rejected promise so
    // reset() re-runs the dynamic import). Skip stale chunks, whose hashed URL
    // is gone and needs the build update surfaced above.
    if (outdated) return
    const retryOnOnline = () => props.reset()
    window.addEventListener("online", retryOnOnline, { once: true })
    return () => window.removeEventListener("online", retryOnOnline)
  })

  const fallback = untrack(() => props.fallback)
  return typeof fallback === "function"
    ? fallback(() => props.reset())
    : (fallback ?? null)
}

/**
 * Isolates an optional lazy widget inside the chat feed so a missing chunk or
 * render failure drops only that widget instead of tearing down the whole chat.
 * Stale-chunk errors still notify updateService so the update prompt surfaces.
 */
export function OptionalLazyBoundary(props: {
  name: string
  /** What stands in for the failed widget; a function also gets a retry. */
  fallback?: JSX.Element | ((retry: () => void) => JSX.Element)
  children: JSX.Element
}) {
  return (
    <Errored
      fallback={(error, reset) => (
        <OptionalLazyFallback
          name={props.name}
          error={normalizeError(error())}
          reset={reset}
          fallback={props.fallback}
        />
      )}
    >
      {props.children}
    </Errored>
  )
}

/**
 * Solid throws "Stale read from <Show>." when a branch's narrowed value is read
 * after its condition already turned false: a query or effect inside a closing
 * branch noticing late. The branch is gone by the time the error lands, so
 * drawing the conversation again is the whole fix. Following a link to a
 * missing chat did this to Main Ditto, which then stayed on "Something went
 * wrong" until a reload (DITTO-3828).
 */
export function isStaleBranchRead(error: Error): boolean {
  return /^Stale read from <\w+>\.$/.test(error.message)
}

// One silent retry per boundary per window: a stale read that keeps coming
// back is a real fault, and gets the error screen instead of a render loop.
// Each boundary keeps its own window, so a redraw in one feed never uses up
// another's retry.
const STALE_READ_RETRY_WINDOW_MS = 5_000

interface StaleReadRetry {
  prKey?: string
  lastAt: number
}

const ChatFeedFallback: Component<{
  error: Error
  reset: () => void
  resetKey?: string
  personalPR?: boolean
  outsideChat?: boolean
  /** Set once a silent redraw has already been tried for this error. */
  redrawn?: boolean
  /** The owning boundary's retry window. */
  staleRetry: StaleReadRetry
}> = (props) => {
  const error = untrack(() => props.error)
  const outdated = isOutdatedChunkError(error)
  const staleRetry = untrack(() => props.staleRetry)
  const route = untrack(() => props.resetKey)
  // Retry the render only. No network replay, draft clearing or auto-send.
  // A second failure on this route remains visible and manually recoverable.
  const prRetry =
    untrack(() => props.personalPR) && !!route && staleRetry.prKey !== route
  if (
    !untrack(() => props.redrawn) &&
    !outdated &&
    (prRetry ||
      (!props.personalPR &&
        isStaleBranchRead(error) &&
        Date.now() - staleRetry.lastAt > STALE_READ_RETRY_WINDOW_MS))
  ) {
    if (prRetry) staleRetry.prKey = route
    staleRetry.lastAt = Date.now()
    console.warn("[ChatFeedErrorBoundary] retrying a failed render", error)
    track("error", {
      component: "ChatFeed",
      context: prRetry ? "pr_thread_render_retry" : "stale_read_retry",
      error_type: analyticsErrorType(error),
    })
    // A redraw that works unmounts this fallback. One that throws the same
    // error again leaves it mounted (the boundary's error value is unchanged),
    // so still being here after the redraw means it is time for the screen.
    const [recurred, setRecurred] = createSignal(false)
    let disposed = false
    let check: ReturnType<typeof setTimeout> | undefined
    onCleanup(() => {
      disposed = true
      clearTimeout(check)
    })
    const redraw = () => {
      if (disposed) return
      props.reset()
      if (!disposed)
        check = setTimeout(() => {
          if (!disposed) setRecurred(true)
        }, 0)
    }
    onSettled(() => {
      // On history hydration a stale branch can remain in the same flush.
      // Wait for the old card subtree to leave before the single redraw.
      if (prRetry && isStaleBranchRead(error)) {
        check = setTimeout(redraw, 250)
      } else {
        redraw()
      }
    })
    createEffect(
      () => props.resetKey,
      (nextKey) => {
        if (nextKey !== route && !disposed) {
          clearTimeout(check)
          props.reset()
        }
      }
    )
    return (
      <Show when={recurred()}>
        <ChatFeedFallback
          error={error}
          reset={props.reset}
          resetKey={props.resetKey}
          outsideChat={props.outsideChat}
          staleRetry={staleRetry}
          redrawn
        />
      </Show>
    )
  }
  // Mark the build outdated synchronously before AppUpdatingScreen mounts so
  // recoverFromBrokenBuild and UpdateNotification see the outdated state.
  if (outdated) handleLazyLoadError(error)
  const autoRecovering = outdated && !recentlyAutoReloaded()
  const initialResetKey = untrack(() => props.resetKey)

  const reportChatFeedError = () => {
    console.error("[ChatFeedErrorBoundary]", error)
    track("error", {
      component: "ChatFeed",
      error_type: analyticsErrorType(error),
      outdated,
    })
  }

  onSettled(() => {
    if (autoRecovering) return
    reportChatFeedError()
  })

  createEffect(
    () => props.resetKey,
    (nextKey) => {
      if (!autoRecovering && nextKey !== initialResetKey) {
        props.reset()
      }
    }
  )

  if (autoRecovering) {
    return (
      <AppUpdatingScreen
        component="ChatFeed"
        class="h-full min-h-[240px]"
        onStuck={reportChatFeedError}
      />
    )
  }

  if (outdated) {
    return (
      <div
        class="flex flex-col items-center justify-center h-full p-8 text-center"
        data-testid="chat-feed-outdated-fallback"
      >
        <AlertCircle class="h-16 w-16 text-red-500 mb-4" />
        <h2 class="text-xl font-semibold mb-2">
          <T>Update required</T>
        </h2>
        <p class="text-muted-foreground mb-6 max-w-md">
          <T>Reload to get the latest version. Ditto kept your drafts.</T>
        </p>
        <Button
          onClick={() => {
            track("error", {
              component: "ChatFeed",
              action: "reload_outdated_chat",
            })
            reloadLatestBuild()
          }}
          class="flex items-center gap-2"
        >
          <RefreshCw class="h-4 w-4" />
          <T>Reload Ditto</T>
        </Button>
      </div>
    )
  }

  return (
    <div class="flex flex-col items-center justify-center h-full p-8 text-center">
      <AlertCircle class="h-16 w-16 text-red-500 mb-4" />
      <h2 class="text-xl font-semibold mb-2">
        <T>Something went wrong</T>
      </h2>
      <p class="text-muted-foreground mb-6 max-w-md">
        <Show
          when={props.outsideChat}
          fallback={
            <T>
              We encountered an error while loading your conversation. Your
              messages are safe - try reloading to continue.
            </T>
          }
        >
          <T>
            Check your connection and try again. If the problem continues,
            reload Ditto.
          </T>
        </Show>
      </p>
      <Button
        onClick={() => {
          track("error", { action: "reload_chat" })
          props.reset()
        }}
        class="flex items-center gap-2"
      >
        <RefreshCw class="h-4 w-4" />
        <Show when={props.outsideChat} fallback={<T>Reload chat</T>}>
          <T>Try again</T>
        </Show>
      </Button>
      {(import.meta.env.DEV || import.meta.env.MODE === "staging") && (
        <details class="mt-4 text-left text-sm text-muted-foreground">
          <summary class="cursor-pointer">Error details (dev only)</summary>
          <pre class="mt-2 p-2 bg-muted rounded text-xs overflow-auto max-w-md">
            {error.message}
            {"\n\n"}
            {error.stack}
          </pre>
        </details>
      )}
    </div>
  )
}

export const ChatFeedErrorBoundary: Component<ChatFeedErrorBoundaryProps> = (
  props
) => {
  const staleRetry: StaleReadRetry = { lastAt: Number.NEGATIVE_INFINITY }
  return (
    <Errored
      fallback={(error, reset) => {
        // Read the boundary while this branch is valid. The retry fallback
        // may outlive the original accessor during a route transition.
        const caught = normalizeError(untrack(error))
        return (
          <ChatFeedFallback
            error={caught}
            reset={reset}
            resetKey={props.resetKey}
            personalPR={props.personalPR}
            outsideChat={props.outsideChat}
            staleRetry={staleRetry}
          />
        )
      }}
    >
      {props.children}
    </Errored>
  )
}
