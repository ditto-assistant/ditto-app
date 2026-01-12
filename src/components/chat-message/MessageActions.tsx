import { Check, Copy, Network, Trash } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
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
  onCopy: () => Promise<boolean>
  onDelete: () => void
  onShowMemories: () => void
}

const MessageActions: Component<MessageActionsProps> = (props) => {
  const [copied, setCopied] = createSignal(false)
  const triggerLightHaptic = () => triggerHaptic(HapticPattern.Light)

  const handleCopy = async () => {
    triggerLightHaptic()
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
        {/* Read Aloud button - for both user and bot messages */}
        <ReadAloudButton
          pairID={props.pairID}
          target={props.isUser ? "prompt" : "response"}
          size="md"
          variant="ghost"
          class="h-8 w-8"
        />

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
            class="h-8 w-8 text-foreground/70 hover:bg-background/20 hover:text-destructive"
            onClick={() => {
              triggerLightHaptic()
              props.onDelete()
            }}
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
