import React, {
  Component,
  createContext,
  createSignal,
  useContext,
} from "solid-js"
import { handleLazyLoadError } from "@/lib/updateService"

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

// Standalone hook for accessing error boundary context
export const useErrorBoundaryContext = () => useContext(ErrorBoundaryContext)

// Error boundary for catching lazy loading errors
class LazyLoadErrorBoundary extends Component<
  {
    children: JSX.Element
    onError: (error: Error, isOutdated: boolean) => void
  },
  { hasError: boolean; isOutdated: boolean }
> {
  state = {
    hasError: false,
    isOutdated: false,
  }

  static getDerivedStateFromError(_: Error) {
    return { hasError: true }
  }

  componentDidCatch(error: Error) {
    // Check if error is related to outdated app version
    const isOutdated = handleLazyLoadError(error)
    this.setState({ isOutdated })
    this.props.onError(error, isOutdated)
  }

  resetError = () => {
    this.setState({ hasError: false, isOutdated: false })
  }

  render() {
    if (this.state.hasError) {
      return (
        <ErrorBoundaryContext.Provider
          value={{
            hasError: this.state.hasError,
            isOutdated: this.state.isOutdated,
            resetError: this.resetError,
          }}
        >
          {this.props.children}
        </ErrorBoundaryContext.Provider>
      )
    }

    return (
      <ErrorBoundaryContext.Provider
        value={{
          hasError: this.state.hasError,
          isOutdated: this.state.isOutdated,
          resetError: this.resetError,
        }}
      >
        {this.props.children}
      </ErrorBoundaryContext.Provider>
    )
  }
}

// Hook for component errors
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

  const ErrorBoundaryWrapper = ({ children }: { children: JSX.Element }) => (
    <LazyLoadErrorBoundary onError={handleError}>
      {children}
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
