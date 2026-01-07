import { Show } from "solid-js"
import { toast } from "sonner-solid"
import { ContentV2 } from "@/api/getMemories"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Card, CardContent } from "@/components/ui/card"
import { DEFAULT_USER_AVATAR, DITTO_AVATAR } from "@/constants"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useFontSize } from "@/hooks/useFontSize"
import { useMemoryDeletion } from "@/hooks/useMemoryDeletion"
import { useUserAvatar } from "@/hooks/useUserAvatar"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { formatChatTimestamp } from "@/lib/time"
import { cn } from "@/lib/utils"
import MarkdownRenderer from "../MarkdownRenderer"
import MessageActions from "./MessageActions"
import MessagePartsRenderer from "./MessagePartsRenderer"
import SyncIndicator from "./SyncIndicator"
import TypingIndicator from "./TypingIndicator"

interface ChatMessageProps {
  content?: string
  timestamp: number | Date
  isUser: boolean
  isOptimistic?: boolean
  // Sync indicator props
  showSyncIndicator?: boolean
  syncStage?: number
  // Action visibility control
  hideActions?: {
    delete?: boolean
    memories?: boolean
  }
  menuProps: {
    id: string
    onShowMemories: () => void
  }
  // Progressive image rendering (only for partial images during streaming)
  imagePartial?: string
  // v2 content arrays (already presigned by backend)
  inputParts?: ContentV2[]
  outputParts?: ContentV2[]
}

export default function ChatMessage({
  content,
  timestamp,
  isUser,
  isOptimistic = false,
  menuProps,
  showSyncIndicator = false,
  syncStage = 1,
  hideActions = {},
  imagePartial,
  inputParts,
  outputParts,
}: ChatMessageProps) {
  const userAvatar = useUserAvatar()
  const avatar = isUser ? (userAvatar ?? DEFAULT_USER_AVATAR) : DITTO_AVATAR
  const { fontSize } = useFontSize()
  const { confirmMemoryDeletion } = useMemoryDeletion()
  const { refetch } = useConversationHistory()

  const onDelete = () => {
    triggerHaptic(HapticPattern.Light)
    if (isOptimistic) return
    confirmMemoryDeletion(menuProps.id, {
      onSuccess: () => {
        refetch()
      },
    })
  }

  // Check if we have content to render
  const hasContent =
    content ||
    (outputParts && outputParts.length > 0) ||
    (inputParts && inputParts.length > 0)

  return (
    // Outer wrapper: stack messages vertically, align left/right
    <div
      class={cn(
        "flex flex-col w-full", // stack each message
        isUser ? "items-end" : "items-start" // shift row right/left via flex-col cross-axis
      )}
    >
      {/* Chat bubble - only render if there's content or it's not an empty optimistic message */}
      <Show when={hasContent}>
        <div class="max-w-[95%] pt-2 overflow-visible relative">
          <Card
            class={cn(
              "py-0",
              isUser
                ? "bg-secondary text-secondary-foreground rounded-tl-2xl rounded-tr-2xl rounded-bl-2xl rounded-br-sm"
                : "bg-card text-card-foreground rounded-tl-2xl rounded-tr-2xl rounded-br-2xl rounded-bl-sm",
              isOptimistic && "border border-dashed border-opacity-20"
            )}
          >
            <CardContent class="p-3 sm:p-4 relative">
              {/* Message content with markdown rendering */}
              <div
                class={cn(
                  "prose dark:prose-invert max-w-none",
                  fontSize() === "small" && "text-sm",
                  fontSize() === "medium" && "text-base",
                  fontSize() === "large" && "text-lg"
                )}
              >
                {/* Render v2 parts if provided (images/files already presigned) */}
                <Show when={inputParts && isUser}>
                  <MessagePartsRenderer parts={inputParts!} keyPrefix="in" />
                </Show>
                <Show when={outputParts && !isUser}>
                  <MessagePartsRenderer parts={outputParts!} keyPrefix="out" />
                </Show>

                <MarkdownRenderer>{content}</MarkdownRenderer>
              </div>
              {/* Sync Indicator - keep inside bubble when syncing */}
              <Show when={!isUser && showSyncIndicator}>
                <div class="flex items-center mt-2">
                  <div class="text-xs opacity-70">
                    <SyncIndicator isVisible={true} currentStage={syncStage} />
                  </div>
                </div>
              </Show>
            </CardContent>
          </Card>
        </div>
      </Show>

      {/* Gutter area with Avatar, Action Buttons, and Timestamp */}
      <div
        class={cn(
          "mt-1.5 mb-1.5 flex items-center gap-2 w-full",
          isUser ? "flex-row-reverse" : "flex-row"
        )}
      >
        {/* Avatar */}
        <div
          class="shrink-0"
          role="img"
          aria-label={isUser ? "User message" : "Ditto assistant message"}
        >
          <Avatar class="h-7 w-7 ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50">
            <AvatarImage
              src={avatar}
              alt={isUser ? "User Avatar" : "Ditto Avatar"}
              class="object-cover"
              draggable={false}
            />
            <AvatarFallback aria-hidden="true">
              {isUser ? "U" : "D"}
            </AvatarFallback>
          </Avatar>
        </div>

        <Show
          when={!isOptimistic}
          fallback={
            <Show when={isUser} fallback={<TypingIndicator />}>
              <div class="text-xs opacity-70 shrink-0">
                {formatChatTimestamp(timestamp)}
              </div>
            </Show>
          }
        >
          <div
            class={cn(
              "flex items-center gap-1.5 flex-1",
              isUser ? "flex-row-reverse" : "flex-row"
            )}
          >
            <div class="text-xs opacity-70 shrink-0">
              {formatChatTimestamp(timestamp)}
            </div>

            <MessageActions
              isUser={isUser}
              pairID={menuProps.id}
              showSyncIndicator={showSyncIndicator}
              hideActions={hideActions}
              onCopy={() => {
                triggerHaptic(HapticPattern.Light)

                // Collect all text content first
                let textToCopy = ""

                if (inputParts) {
                  for (let i = 0; i < inputParts.length; i++) {
                    if (inputParts[i].type === "text") {
                      textToCopy += inputParts[i].content
                    }
                  }
                } else if (outputParts) {
                  for (let i = 0; i < outputParts.length; i++) {
                    if (outputParts[i].type === "text") {
                      textToCopy += outputParts[i].content
                    }
                  }
                } else if (content) {
                  // legacy support, todo remove this once we've migrated all messages
                  textToCopy = content
                }

                // Copy once with single toast
                if (textToCopy) {
                  navigator.clipboard
                    .writeText(textToCopy)
                    .then(() => {
                      toast.success("Copied to clipboard")
                    })
                    .catch((e) => {
                      console.error("Failed to copy to clipboard", e)
                      toast.error("Failed to copy to clipboard")
                    })
                }
              }}
              onDelete={onDelete}
              onShowMemories={menuProps.onShowMemories}
            />
          </div>
        </Show>
      </div>
    </div>
  )
}
