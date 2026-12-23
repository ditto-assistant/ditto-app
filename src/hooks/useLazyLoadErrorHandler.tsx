import {
  createContext,
  createSignal,
  Errored,
  onSettled,
  Show,
  useContext,
} from "solid-js"
import { AppErrorFallback } from "@/components/RouterErrorBoundary"
import PageLoader from "@/components/ui/loading/PageLoader"
import { handleLazyLoadError } from "@/lib/updateService"
import { attemptPersistedCacheRecovery } from "@/lib/queryClient"
import { track } from "@/lib/analytics"
import { analyticsErrorType } from "@/lib/analyticsLabels"
import type { JSX } from "@solidjs/web"

// Error boundary context
interface ErrorBoundaryContextType {
  hasError: boolean
  isOutdated: boolean
  resetError: () => void
}

const ErrorBoundaryContext = createContext<ErrorBoundaryContextType>({
  hasError: false,
  isOutdated: false,
  resetError: () => {},
})

// Standalone hook for accessing error boundary context (internal use)
const _useErrorBoundaryContext = () => useContext(ErrorBoundaryContext)

// Error boundary for catching lazy loading errors
function LazyLoadErrorBoundary(props: {
  children: JSX.Element
  onError: (error: Error, isOutdated: boolean) => void
}) {
  const [hasError, setHasError] = createSignal(false)
  const [isOutdated, setIsOutdated] = createSignal(false)

  const resetError = () => {
    setHasError(false)
    setIsOutdated(false)
  }

  const fallback = (readError: () => unknown, reset: () => void) => {
    const caught = readError()
    const error = caught instanceof Error ? caught : new Error(String(caught))
    const outdated = handleLazyLoadError(error)
    const [reloading, setReloading] = createSignal(false)
    onSettled(() => {
      // Check if error is related to outdated app version
      setHasError(true)
      setIsOutdated(outdated)
      props.onError(error, outdated)

      // The app-ROOT boundary. A crash here has escaped every inner boundary, so
      // it is the most severe thing that can happen to the app — and it reported
      // nothing, same hole as the router boundary below it and the connector
      // callback (#2343). `outdated` separates a stale deploy chunk from a fault.
      track("error", {
        component: "AppRoot",
        error_type: analyticsErrorType(error),
        outdated,
      })

      // A non-outdated crash on startup is very often a poisoned persisted query
      // cache (a query key/shape changed without a CACHE_BUSTER bump), which the
      // plain refresh path can't fix because it rehydrates the same bad data.
      // Self-heal once per session: clear the persisted cache and reload. The
      // guard inside prevents a reload loop for genuine (non-cache) crashes, which
      // then fall through to the error UI below. (Outdated/chunk errors have their
      // own reload path via handleLazyLoadError, so skip them here.)
      if (!outdated && attemptPersistedCacheRecovery()) {
        // Worth its own event: this path RELOADS THE PAGE on its own. The user
        // sees a flash and the app apparently fixes itself, so without this the
        // most disruptive recovery in the app is also the most invisible one —
        // there is no way to tell a healthy boot from one that silently crashed
        // and reloaded. Tracked before the reload, since nothing after it runs.
        track("error", {
          component: "AppRoot",
          action: "cache_recovery_reload",
        })
        // Reload scheduled — show a loader, not the crash card, meanwhile.
        setReloading(true)
        return
      }
    })

    // Use getters to maintain SolidJS reactivity
    const contextValue = {
      get hasError() {
        return true
      },
      get isOutdated() {
        return outdated
      },
      resetError: () => {
        reset()
        resetError()
      },
    }

    // Never `props.children` here. Re-rendering the subtree that just threw
    // re-runs the same failed import — a lazy() holds on to its rejected
    // promise — and this is the OUTERMOST boundary, so the second throw has
    // nowhere to go: the whole app unmounted to a blank page. That was the
    // white screen when FullApp's own chunk was missing after a deploy
    // (DITTO-2475). The fallback renders on its own and recovers from there.
    return (
      <ErrorBoundaryContext value={contextValue}>
        <Show when={!reloading()} fallback={<PageLoader />}>
          <AppErrorFallback
            error={error}
            component="AppRoot"
            reportCrash={false}
          />
        </Show>
      </ErrorBoundaryContext>
    )
  }

  // Use getters to maintain SolidJS reactivity
  const contextValue = {
    get hasError() {
      return hasError()
    },
    get isOutdated() {
      return isOutdated()
    },
    resetError,
  }

  return (
    <ErrorBoundaryContext value={contextValue}>
      <Errored fallback={fallback}>{props.children}</Errored>
    </ErrorBoundaryContext>
  )
}

/** @public - Used by App.tsx for lazy load error handling */
export const useLazyLoadErrorHandler = () => {
  const [error, setError] = createSignal<Error | null>(null)
  const [isOutdated, setIsOutdated] = createSignal(false)

  const handleError = (err: Error, outdated: boolean) => {
    console.error("Lazy loading error:", err)
    setError(err)
    setIsOutdated(outdated)
  }

  const resetError = () => {
    setError(null)
    setIsOutdated(false)
  }

  const ErrorBoundaryWrapper = (props: { children: JSX.Element }) => (
    <LazyLoadErrorBoundary onError={handleError}>
      {props.children}
    </LazyLoadErrorBoundary>
  )

  return {
    error,
    isOutdated,
    resetError,
    ErrorBoundaryWrapper,
  }
}

export default useLazyLoadErrorHandler
