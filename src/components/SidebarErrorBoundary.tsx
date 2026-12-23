import { AlertCircle, RefreshCw } from "lucide-solid"
import { type Component, Errored } from "solid-js"
import { T } from "@/i18n"
import { track } from "@/lib/analytics"
import { analyticsErrorType } from "@/lib/analyticsLabels"
import { Button } from "./ui/button"
import type { JSX } from "@solidjs/web"

interface SidebarErrorBoundaryProps {
  children: JSX.Element
  /** Label for analytics tracking (e.g. "memories_dashboard", "personality") */
  context?: string
}

const SidebarFallback: Component<{
  error: Error
  reset: () => void
  context?: string
}> = (props) => {
  // Log sidebar error to analytics
  track("error", {
    component: "Sidebar",
    context: props.context ?? "unknown",
    error_type: analyticsErrorType(props.error),
  })

  return (
    <div class="flex flex-col items-center justify-center h-full p-6 text-center gap-3">
      <AlertCircle class="h-10 w-10 text-muted-foreground/60" />
      <p class="text-sm text-muted-foreground">
        <T>Something went wrong loading this panel.</T>
      </p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          track("error", {
            action: "retry_sidebar",
            context: props.context ?? "unknown",
          })
          props.reset()
        }}
        class="gap-1.5"
      >
        <RefreshCw class="h-3.5 w-3.5" />
        <T>Retry</T>
      </Button>
      {import.meta.env.DEV && (
        <details class="mt-2 text-left text-xs text-muted-foreground w-full">
          <summary class="cursor-pointer">Error details (dev only)</summary>
          <pre class="mt-1 p-2 bg-muted rounded text-xs overflow-auto">
            {props.error.message}
            {"\n\n"}
            {props.error.stack}
          </pre>
        </details>
      )}
    </div>
  )
}

/**
 * Lightweight error boundary for sidebar panels (memories, graph, personality).
 * Catches render errors so the rest of the desktop layout stays functional.
 */
export const SidebarErrorBoundary: Component<SidebarErrorBoundaryProps> = (
  props
) => {
  return (
    <Errored
      fallback={(error, reset) => (
        <SidebarFallback
          error={
            error() instanceof Error
              ? (error() as Error)
              : new Error(String(error()))
          }
          reset={reset}
          context={props.context}
        />
      )}
    >
      {props.children}
    </Errored>
  )
}
