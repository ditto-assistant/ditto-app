import { Copy, Network, Trash } from "lucide-solid"
import { Component, Show } from "solid-js"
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

const MessageActions: Component<MessageActionsProps> = (props) => {
  const triggerLightHaptic = () => triggerHaptic(HapticPattern.Light)

  return (
    <div class={cn("flex flex-col gap-2 w-full", props.isUser && "items-end")}>
      <div
        class={cn(
          "flex items-center gap-1.5",
          props.isUser && "flex-row-reverse"
        )}
      >
        {/* Read Aloud button - for both user and bot messages */}
        <ReadAloudButton
          pairID={props.pairID}
          target={props.isUser ? "prompt" : "response"}
          size="md"
          variant="ghost"
          className="h-8 w-8"
        />

        <Button
          variant="ghost"
          size="icon"
          class="h-8 w-8 text-foreground/70 hover:bg-background/20"
          onClick={() => {
            triggerLightHaptic()
            props.onCopy()
          }}
          aria-label="Copy message"
        >
          <Copy class="h-5 w-5" />
        </Button>

        <Show when={!props.hideActions.memories}>
          <Button
            variant="ghost"
            size="icon"
            class="h-8 w-8 text-foreground/70 hover:bg-background/20"
            onClick={() => {
              triggerLightHaptic()
              props.onShowMemories()
            }}
            aria-label="Show memory graph"
          >
            <Network class="h-5 w-5" />
          </Button>
        </Show>

        <Show when={!props.hideActions.delete}>
          <Button
            variant="ghost"
            size="icon"
            class={cn(
              "h-8 w-8 text-foreground/70 hover:bg-background/20",
              props.showSyncIndicator
                ? "opacity-50 cursor-not-allowed"
                : "hover:text-destructive"
            )}
            onClick={() => {
              if (!props.showSyncIndicator) {
                triggerLightHaptic()
                props.onDelete()
              }
            }}
            disabled={props.showSyncIndicator}
            aria-label="Delete message"
          >
            <Trash class="h-5 w-5" />
          </Button>
        </Show>
      </div>
    </div>
  )
}

export default MessageActions
