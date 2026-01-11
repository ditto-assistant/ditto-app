import { Brain, Loader2 } from "lucide-solid"
import { Component, Match, mergeProps, Switch } from "solid-js"

type LoadingType = "typing" | "thinking" | "processing"

interface LoadingIndicatorProps {
  type?: LoadingType
}

const LoadingIndicator: Component<LoadingIndicatorProps> = (rawProps) => {
  const props = mergeProps({ type: "typing" as LoadingType }, rawProps)

  return (
    <div class="flex justify-center items-center py-2">
      <Switch fallback={<TypingDots />}>
        <Match when={props.type === "typing"}>
          <TypingDots />
        </Match>
        <Match when={props.type === "thinking"}>
          <ThinkingIndicator />
        </Match>
        <Match when={props.type === "processing"}>
          <ProcessingIndicator />
        </Match>
      </Switch>
    </div>
  )
}

// Bouncing dots for typing animation
const TypingDots: Component = () => (
  <div class="flex space-x-1">
    <div class="w-2 h-2 bg-foreground/50 rounded-full animate-bounce [animation-delay:0ms]"></div>
    <div class="w-2 h-2 bg-foreground/50 rounded-full animate-bounce [animation-delay:150ms]"></div>
    <div class="w-2 h-2 bg-foreground/50 rounded-full animate-bounce [animation-delay:300ms]"></div>
  </div>
)

// Brain icon with pulse for thinking
const ThinkingIndicator: Component = () => (
  <div class="flex items-center gap-2">
    <Brain size={18} class="text-blue-500 animate-pulse" />
    <span class="text-sm text-muted-foreground">Thinking...</span>
  </div>
)

// Spinning cog/loader for processing
const ProcessingIndicator: Component = () => (
  <div class="flex items-center gap-2">
    <Loader2 size={18} class="text-foreground/50 animate-spin" />
    <span class="text-sm text-muted-foreground">Processing...</span>
  </div>
)

export default LoadingIndicator
