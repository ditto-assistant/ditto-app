import { type Component, For } from "solid-js"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Card, CardContent } from "@/components/ui/card"
import { cn } from "@/lib/utils"

interface ChatMessageSkeletonProps {
  isUser: boolean
  /** Number of text lines to show (default: 2 for user, 3 for assistant) */
  lines?: number
}

/**
 * Skeleton version of ChatMessage that mirrors its exact structure.
 * Used during loading states to show placeholder chat bubbles.
 */
const ChatMessageSkeleton: Component<ChatMessageSkeletonProps> = (props) => {
  const lineCount = () => props.lines ?? (props.isUser ? 2 : 3)

  // Generate line widths - last line is always shorter
  const lineWidths = () => {
    const count = lineCount()
    const widths: string[] = []
    for (let i = 0; i < count; i++) {
      if (i === count - 1) {
        // Last line is shorter
        widths.push(props.isUser ? "w-16" : "w-24")
      } else if (i === 0) {
        // First line is longest
        widths.push(props.isUser ? "w-32" : "w-48")
      } else {
        // Middle lines vary
        widths.push(props.isUser ? "w-24" : "w-40")
      }
    }
    return widths
  }

  return (
    // Outer wrapper: matches ChatMessage structure exactly
    <div
      class={cn(
        "flex flex-col w-full",
        props.isUser ? "items-end" : "items-start"
      )}
    >
      {/* Chat bubble */}
      <div class="max-w-[95%] pt-2 overflow-visible relative">
        <Card
          class={cn(
            "py-0",
            props.isUser
              ? "bg-secondary text-secondary-foreground rounded-tl-2xl rounded-tr-2xl rounded-bl-2xl rounded-br-sm"
              : "bg-card text-card-foreground rounded-tl-2xl rounded-tr-2xl rounded-br-2xl rounded-bl-sm"
          )}
        >
          <CardContent class="p-3 sm:p-4 relative">
            {/* Skeleton text lines */}
            <div class="flex flex-col gap-2 animate-pulse min-w-[120px]">
              <For each={lineWidths()}>
                {(width, index) => (
                  <div
                    class={cn("h-3 bg-muted-foreground/20 rounded-full", width)}
                    style={{ "animation-delay": `${index() * 75}ms` }}
                  />
                )}
              </For>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Gutter area with Avatar - matches ChatMessage structure */}
      <div
        class={cn(
          "mt-1.5 mb-1.5 flex items-center gap-2 w-full",
          props.isUser ? "flex-row-reverse" : "flex-row"
        )}
      >
        {/* Avatar skeleton */}
        <div class="shrink-0">
          <Avatar class="h-7 w-7 ring-1 ring-muted/50">
            <AvatarFallback class="bg-muted/50 animate-pulse">
              {props.isUser ? "U" : "D"}
            </AvatarFallback>
          </Avatar>
        </div>

        {/* Timestamp and actions area skeleton */}
        <div
          class={cn(
            "flex items-center gap-1.5 flex-1",
            props.isUser ? "flex-row-reverse" : "flex-row"
          )}
        >
          {/* Timestamp skeleton */}
          <div class="h-3 w-12 bg-muted-foreground/15 rounded animate-pulse" />
        </div>
      </div>
    </div>
  )
}

export default ChatMessageSkeleton
