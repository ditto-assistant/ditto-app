import { Check, Copy, Network, Trash } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { trackAction } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
import ReadAloudButton from "../ReadAloudButton"

interface MessageActionsProps {
  isUser: boolean
  pairID: string
  hideActions: {
    delete?: boolean
    memories?: boolean
  }
  isOptimistic?: boolean
  onCopy: () => Promise<boolean>
  onDelete: () => void
  onShowMemories: () => void
}

const MessageActions: Component<MessageActionsProps> = (props) => {
  const [copied, setCopied] = createSignal(false)
  const triggerLightHaptic = () => triggerHaptic(HapticPattern.Light)

  const handleCopy = async () => {
    triggerLightHaptic()
    trackAction("copy_message")
    const success = await props.onCopy()
    if (success) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <div class={cn("flex flex-col gap-2 w-full", props.isUser && "items-end")}>
      <div
        class={cn(
          "flex items-center gap-1.5",
          props.isUser && "flex-row-reverse"
        )}
      >
        {/* Read Aloud button - disabled when optimistic */}
        <ReadAloudButton
          pairID={props.pairID}
          target={props.isUser ? "prompt" : "response"}
          size="md"
          variant="ghost"
          class="h-8 w-8"
          disabled={props.isOptimistic}
        />

        {/* Copy button - always enabled, even when optimistic */}
        <Button
          variant="ghost"
          size="icon"
          class="h-8 w-8 text-foreground/70 hover:bg-background/20"
          onClick={handleCopy}
          aria-label={copied() ? "Copied!" : "Copy message"}
        >
          <Show when={copied()} fallback={<Copy class="h-5 w-5" />}>
            <Check class="h-5 w-5 text-green-500" />
          </Show>
        </Button>

        {/* Memories button - invisible when hidden, disabled when optimistic */}
        <Button
          variant="ghost"
          size="icon"
          class={cn(
            "h-8 w-8 text-foreground/70 hover:bg-background/20",
            props.hideActions.memories && "invisible",
            props.isOptimistic && "opacity-40 pointer-events-none"
          )}
          onClick={() => {
            triggerLightHaptic()
            trackAction("show_memory_graph")
            props.onShowMemories()
          }}
          disabled={props.hideActions.memories || props.isOptimistic}
          aria-label="Show memory graph"
        >
          <Network class="h-5 w-5" />
        </Button>

        {/* Delete button - invisible when hidden, disabled when optimistic */}
        <Button
          variant="ghost"
          size="icon"
          class={cn(
            "h-8 w-8 text-foreground/70 hover:bg-background/20 hover:text-destructive",
            props.hideActions.delete && "invisible",
            props.isOptimistic && "opacity-40 pointer-events-none"
          )}
          onClick={() => {
            triggerLightHaptic()
            trackAction("delete_message")
            props.onDelete()
          }}
          disabled={props.hideActions.delete || props.isOptimistic}
          aria-label="Delete message"
        >
          <Trash class="h-5 w-5" />
        </Button>
      </div>
    </div>
  )
}

export default MessageActions
