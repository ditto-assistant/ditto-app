import { CircleAlert, RotateCcw } from "lucide-solid"
import { Component, ErrorBoundary, JSX } from "solid-js"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"

interface ModelPickerErrorBoundaryProps {
  /** Which surface mounted the picker, for the analytics breadcrumb. */
  surface: string
  children: JSX.Element
}

const Fallback: Component<{
  error: Error
  reset: () => void
  surface: string
}> = (props) => {
  const t = useT()
  // The picker renders a large, data-driven tree (catalog + index + quotes).
  // Log the whole stack: a minified frame is the only lead we get from a
  // deployed preview, and the surface tells us which mount it came from.
  console.error(
    "[ModelPickerErrorBoundary]",
    props.surface,
    props.error?.message || "(no message)",
    props.error?.stack || props.error
  )
  track("error", {
    component: "ModelPicker",
    surface: props.surface,
    error: props.error?.message ?? "",
    stack: props.error?.stack ? props.error.stack.substring(0, 800) : "",
  })

  return (
    <div
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
      role="alert"
      data-model-picker-error="true"
    >
      <CircleAlert class="h-8 w-8 text-destructive" aria-hidden="true" />
      <div class="space-y-1">
        <p class="text-sm font-medium">
          <T>The model list ran into a problem</T>
        </p>
        <p class="max-w-xs text-xs text-muted-foreground">
          <T>
            Your model setup is unchanged. Try again, or close and reopen this
            panel.
          </T>
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        data-model-picker-error-retry="true"
        aria-label={t(msg("Retry loading the model list"))}
        onClick={() => {
          track("error", { action: "retry_model_picker" })
          props.reset()
        }}
      >
        <RotateCcw class="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
        <T>Try again</T>
      </Button>
    </div>
  )
}

/**
 * Keeps a picker render error inside the picker.
 *
 * The picker is portalled into `#modal-root` from the composer, but a Portal's
 * children stay in the owner tree, so without this an error propagated to
 * ChatFeed's boundary and replaced the whole conversation with "Something went
 * wrong". Every mount (quick picker, Settings, endpoint editor, Ditto Code,
 * agent editor) gets this boundary from inside `ModelPicker` itself.
 */
export const ModelPickerErrorBoundary: Component<
  ModelPickerErrorBoundaryProps
> = (props) => (
  <ErrorBoundary
    fallback={(error, reset) => (
      <Fallback error={error} reset={reset} surface={props.surface} />
    )}
  >
    {props.children}
  </ErrorBoundary>
)
