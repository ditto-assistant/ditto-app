import type { Component } from "solid-js"
import ChatMessageSkeleton from "./ChatMessageSkeleton"

/**
 * Skeleton for the full conversation feed during loading states.
 * Uses the same layout classes as real messages (.messages-list, .message-pair)
 * to ensure visual consistency during the loading → loaded transition.
 */
const ConversationSkeleton: Component = () => {
  return (
    <div class="messages-list flex-1">
      {/* Message pair 1 */}
      <div class="message-pair">
        <ChatMessageSkeleton isUser={true} lines={1} />
      </div>
      <div class="message-pair">
        <ChatMessageSkeleton isUser={false} lines={3} />
      </div>

      {/* Message pair 2 */}
      <div class="message-pair">
        <ChatMessageSkeleton isUser={true} lines={2} />
      </div>
      <div class="message-pair">
        <ChatMessageSkeleton isUser={false} lines={4} />
      </div>
    </div>
  )
}

export default ConversationSkeleton
