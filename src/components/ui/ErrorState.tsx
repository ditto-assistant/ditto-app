import { AlertCircle } from "lucide-solid"
import type { Component } from "solid-js"
import { Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { T } from "@/i18n"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

export interface ErrorStateProps {
  icon?: JSX.Element
  iconBgClass?: string
  title: string
  message: string
  onRetry?: (event: MouseEvent & { currentTarget: HTMLButtonElement }) => void
  retryRef?: (button: HTMLButtonElement) => void
  retryLabel?: string
  class?: string
}

const ErrorState: Component<ErrorStateProps> = (props) => (
  <div
    class={cn(
      "flex flex-col items-center justify-center text-center p-8",
      props.class
    )}
  >
    <div
      class={cn(
        "w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4",
        props.iconBgClass || "bg-destructive/20"
      )}
    >
      {props.icon || <AlertCircle class="h-8 w-8 text-destructive" />}
    </div>
    <h3 class="text-lg font-semibold text-foreground mb-2">{props.title}</h3>
    <p class="text-muted-foreground mb-4">{props.message}</p>
    <Show when={props.onRetry}>
      <Button ref={props.retryRef} onClick={props.onRetry} variant="outline">
        {props.retryLabel || <T>Try again</T>}
      </Button>
    </Show>
  </div>
)

export default ErrorState
