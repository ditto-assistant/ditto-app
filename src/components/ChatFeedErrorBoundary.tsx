import { AlertCircle, RefreshCw } from "lucide-solid"
import { type Component, Errored } from "solid-js"
import { T } from "@/i18n"
import { track } from "@/lib/analytics"
import { analyticsErrorType } from "@/lib/analyticsLabels"
import { Button } from "./ui/button"
import type { JSX } from "@solidjs/web"

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

interface ChatFeedErrorBoundaryProps {
  children: JSX.Element
}

const ChatFeedFallback: Component<{ error: Error; reset: () => void }> = (
  props
) => {
  // Log error for debugging
  console.error("[ChatFeedErrorBoundary]", props.error)
  track("error", {
    component: "ChatFeed",
    error_type: analyticsErrorType(props.error),
  })

  return (
    <div class="flex flex-col items-center justify-center h-full p-8 text-center">
      <AlertCircle class="h-16 w-16 text-red-500 mb-4" />
      <h2 class="text-xl font-semibold mb-2">
        <T>Something went wrong</T>
      </h2>
      <p class="text-muted-foreground mb-6 max-w-md">
        <T>
          We encountered an error while loading your conversation. Your messages
          are safe - try reloading to continue.
        </T>
      </p>
      <Button
        onClick={() => {
          track("error", { action: "reload_chat" })
          props.reset()
        }}
        class="flex items-center gap-2"
      >
        <RefreshCw class="h-4 w-4" />
        <T>Reload Chat</T>
      </Button>
      {(import.meta.env.DEV || import.meta.env.MODE === "staging") && (
        <details class="mt-4 text-left text-sm text-muted-foreground">
          <summary class="cursor-pointer">Error details (dev only)</summary>
          <pre class="mt-2 p-2 bg-muted rounded text-xs overflow-auto max-w-md">
            {props.error.message}
            {"\n\n"}
            {props.error.stack}
          </pre>
        </details>
      )}
    </div>
  )
}

export const ChatFeedErrorBoundary: Component<ChatFeedErrorBoundaryProps> = (
  props
) => {
  return (
    <Errored
      fallback={(error, reset) => (
        <ChatFeedFallback error={normalizeError(error())} reset={reset} />
      )}
    >
      {props.children}
    </Errored>
  )
}
