import { Component } from "solid-js"

const LoadingIndicator: Component = () => (
  <div class="flex justify-center items-center py-2">
    <div class="flex space-x-1">
      <div class="w-2 h-2 bg-foreground/50 rounded-full animate-bounce [animation-delay:0ms]"></div>
      <div class="w-2 h-2 bg-foreground/50 rounded-full animate-bounce [animation-delay:150ms]"></div>
      <div class="w-2 h-2 bg-foreground/50 rounded-full animate-bounce [animation-delay:300ms]"></div>
    </div>
  </div>
)

export default LoadingIndicator
