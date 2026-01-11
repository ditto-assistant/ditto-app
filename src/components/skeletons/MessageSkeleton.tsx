import type { Component } from "solid-js"

/**
 * Skeleton component for message bubbles during loading states.
 * Mimics the ChatMessage bubble structure with alternating user/assistant messages.
 * Used in ChatFeed when conversation history is loading.
 */
const MessageSkeleton: Component = () => {
  return (
    <div class="flex flex-col gap-4 p-4 max-w-3xl mx-auto w-full">
      {/* User message skeleton - right aligned */}
      <div class="flex justify-end">
        <div class="max-w-[70%]">
          <div class="h-12 w-48 rounded-2xl bg-muted/40 animate-pulse" />
        </div>
      </div>

      {/* Assistant message skeleton - left aligned, larger */}
      <div class="flex justify-start">
        <div class="max-w-[70%]">
          <div class="h-24 w-64 rounded-2xl bg-muted/40 animate-pulse" />
        </div>
      </div>

      {/* Another user message - shorter */}
      <div class="flex justify-end">
        <div class="max-w-[70%]">
          <div class="h-10 w-36 rounded-2xl bg-muted/40 animate-pulse" />
        </div>
      </div>

      {/* Another assistant message */}
      <div class="flex justify-start">
        <div class="max-w-[70%]">
          <div class="h-16 w-56 rounded-2xl bg-muted/40 animate-pulse" />
        </div>
      </div>
    </div>
  )
}

export default MessageSkeleton
