import { Component } from "solid-js"

const TypingIndicator: Component = () => (
  <div class="flex items-center gap-1">
    <div
      class="bg-card rounded-full px-4 h-8 flex items-center gap-1"
      data-chat-inline-card
    >
      <div class="flex space-x-1">
        <div class="w-1.5 h-1.5 bg-muted-foreground/70 rounded-full animate-bounce [animation-delay:0ms]"></div>
        <div class="w-1.5 h-1.5 bg-muted-foreground/70 rounded-full animate-bounce [animation-delay:150ms]"></div>
        <div class="w-1.5 h-1.5 bg-muted-foreground/70 rounded-full animate-bounce [animation-delay:300ms]"></div>
      </div>
    </div>
  </div>
)

export default TypingIndicator
