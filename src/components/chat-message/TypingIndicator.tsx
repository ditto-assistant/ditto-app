import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"

const TypingIndicator: Component = () => (
  <div className="flex items-center gap-1">
    <div className="bg-card rounded-full px-4 py-2.5 flex items-center gap-1">
      <div className="flex space-x-1">
        <div className="w-1.5 h-1.5 bg-muted-foreground/70 rounded-full animate-bounce [animation-delay:0ms]"></div>
        <div className="w-1.5 h-1.5 bg-muted-foreground/70 rounded-full animate-bounce [animation-delay:150ms]"></div>
        <div className="w-1.5 h-1.5 bg-muted-foreground/70 rounded-full animate-bounce [animation-delay:300ms]"></div>
      </div>
    </div>
  </div>
)

export default TypingIndicator
