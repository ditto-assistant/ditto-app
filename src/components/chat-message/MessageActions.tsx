import { Copy, Network, Trash } from "lucide-solid"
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
import { Button } from "@/components/ui/button"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import ReadAloudButton from "../ReadAloudButton"

interface MessageActionsProps {
  isUser: boolean
  pairID: string
  showSyncIndicator: boolean
  hideActions: {
    delete?: boolean
    memories?: boolean
  }
  onCopy: () => void
  onDelete: () => void
  onShowMemories: () => void
}

const MessageActions: Component<MessageActionsProps> = ({
  isUser,
  pairID,
  showSyncIndicator,
  hideActions,
  onCopy,
  onDelete,
  onShowMemories,
}) => {
  const triggerLightHaptic = () => triggerHaptic(HapticPattern.Light)

  return (
    <div className={cn("flex flex-col gap-2 w-full", isUser && "items-end")}>
      <div
        className={cn(
          "flex items-center gap-1.5",
          isUser && "flex-row-reverse"
        )}
      >
        {/* Read Aloud button - for both user and bot messages */}
        <ReadAloudButton
          pairID={pairID}
          target={isUser ? "prompt" : "response"}
          size="md"
          variant="ghost"
          className="h-8 w-8"
        />

        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-foreground/70 hover:bg-background/20"
          onClick={() => {
            triggerLightHaptic()
            onCopy()
          }}
          aria-label="Copy message"
        >
          <Copy className="h-5 w-5" />
        </Button>

        {!hideActions.memories && (
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-foreground/70 hover:bg-background/20"
            onClick={() => {
              triggerLightHaptic()
              onShowMemories()
            }}
            aria-label="Show memory graph"
          >
            <Network className="h-5 w-5" />
          </Button>
        )}

        {!hideActions.delete && (
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              "h-8 w-8 text-foreground/70 hover:bg-background/20",
              showSyncIndicator
                ? "opacity-50 cursor-not-allowed"
                : "hover:text-destructive"
            )}
            onClick={() => {
              if (!showSyncIndicator) {
                triggerLightHaptic()
                onDelete()
              }
            }}
            disabled={showSyncIndicator}
            aria-label="Delete message"
          >
            <Trash className="h-5 w-5" />
          </Button>
        )}
      </div>
    </div>
  )
}

export default MessageActions
