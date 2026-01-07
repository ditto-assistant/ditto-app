import { ChevronDown, ChevronUp } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { ReadTarget } from "@/api/readAloud"
import { Button } from "@/components/ui/button"
import { useReadAloud } from "@/hooks/useReadAloud"
import { cn } from "@/lib/utils"
import ReadAloudPlayer from "./ReadAloudPlayer"

interface ReadAloudPlayerSectionProps {
  pairID: string
  target?: ReadTarget
  class?: string
}

const ReadAloudPlayerSection: Component<ReadAloudPlayerSectionProps> = (
  props
) => {
  const { isSupported, isMessagePlaying } = useReadAloud()
  const [isExpanded, setIsExpanded] = createSignal(false)

  const target = () => props.target ?? "response"

  // Check if this player represents the currently playing audio
  const isThisAudioActive = () => isMessagePlaying(props.pairID, target())

  if (!isSupported()) return null

  return (
    <div class={cn("flex flex-col gap-0", props.class)}>
      {/* Collapsed Button View */}
      <Show when={!isExpanded() && !isThisAudioActive()}>
        <Button
          variant="ghost"
          size="sm"
          class="h-8 px-2 text-xs text-foreground/70 hover:bg-background/20 justify-start gap-2"
          onClick={() => setIsExpanded(true)}
          title="Expand read-aloud player"
        >
          <span class="flex-1">Read Aloud</span>
          <ChevronDown class="h-3 w-3" />
        </Button>
      </Show>

      {/* Expanded Player View */}
      <Show when={isExpanded() || isThisAudioActive()}>
        <div class="space-y-1">
          <Button
            variant="ghost"
            size="sm"
            class="h-8 px-2 text-xs text-foreground/70 hover:bg-background/20 justify-start gap-2 w-full"
            onClick={() => {
              if (!isThisAudioActive()) {
                setIsExpanded(false)
              }
            }}
            title={isThisAudioActive() ? "Player active" : "Collapse player"}
            disabled={isThisAudioActive()}
          >
            <span class="flex-1">Read Aloud</span>
            <ChevronUp class="h-3 w-3" />
          </Button>

          <ReadAloudPlayer
            pairID={props.pairID}
            target={target()}
            class="mt-1"
          />
        </div>
      </Show>
    </div>
  )
}

export default ReadAloudPlayerSection
