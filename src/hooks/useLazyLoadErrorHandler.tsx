import {
  createContext,
  createSignal,
  ErrorBoundary,
  JSX,
  useContext,
} from "solid-js"
import { handleLazyLoadError } from "@/lib/updateService"
import { attemptPersistedCacheRecovery } from "@/lib/queryClient"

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

  const fallback = (error: Error, reset: () => void) => {
    // Check if error is related to outdated app version
    const outdated = handleLazyLoadError(error)
    setHasError(true)
    setIsOutdated(outdated)
    props.onError(error, outdated)

    // A non-outdated crash on startup is very often a poisoned persisted query
    // cache (a query key/shape changed without a CACHE_BUSTER bump), which the
    // plain refresh path can't fix because it rehydrates the same bad data.
    // Self-heal once per session: clear the persisted cache and reload. The
    // guard inside prevents a reload loop for genuine (non-cache) crashes, which
    // then fall through to the error UI below. (Outdated/chunk errors have their
    // own reload path via handleLazyLoadError, so skip them here.)
    if (!outdated && attemptPersistedCacheRecovery()) {
      // Reload scheduled — render nothing meaningful in the meantime.
      return null
    }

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

    return (
      <ErrorBoundaryContext.Provider value={contextValue}>
        {props.children}
      </ErrorBoundaryContext.Provider>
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
    <ErrorBoundaryContext.Provider value={contextValue}>
      <ErrorBoundary fallback={fallback}>{props.children}</ErrorBoundary>
    </ErrorBoundaryContext.Provider>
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
