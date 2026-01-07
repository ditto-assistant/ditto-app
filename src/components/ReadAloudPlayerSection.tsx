import { ChevronDown, ChevronUp } from "lucide-solid"
import React, { createSignal } from "solid-js"
import { ReadTarget } from "@/api/readAloud"
import { Button } from "@/components/ui/button"
import { useReadAloud } from "@/hooks/useReadAloud"
import { cn } from "@/lib/utils"
import ReadAloudPlayer from "./ReadAloudPlayer"

interface ReadAloudPlayerSectionProps {
  pairID: string
  target?: ReadTarget
  className?: string
}

const ReadAloudPlayerSection: Component<ReadAloudPlayerSectionProps> = ({
  pairID,
  target = "response",
  className,
}) => {
  const { isSupported, isMessagePlaying } = useReadAloud()
  const [isExpanded, setIsExpanded] = createSignal(false)

  // Check if this player represents the currently playing audio
  const isThisAudioActive = isMessagePlaying(pairID, target)

  if (!isSupported) return null

  return (
    <div className={cn("flex flex-col gap-0", className)}>
      {/* Collapsed Button View */}
      {!isExpanded && !isThisAudioActive && (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 px-2 text-xs text-foreground/70 hover:bg-background/20 justify-start gap-2"
          onClick={() => setIsExpanded(true)}
          title="Expand read-aloud player"
        >
          <span className="flex-1">🔊 Read Aloud</span>
          <ChevronDown className="h-3 w-3" />
        </Button>
      )}

      {/* Expanded Player View */}
      {(isExpanded || isThisAudioActive) && (
        <div className="space-y-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-xs text-foreground/70 hover:bg-background/20 justify-start gap-2 w-full"
            onClick={() => {
              if (!isThisAudioActive) {
                setIsExpanded(false)
              }
            }}
            title={isThisAudioActive ? "Player active" : "Collapse player"}
            disabled={isThisAudioActive}
          >
            <span className="flex-1">🔊 Read Aloud</span>
            <ChevronUp className="h-3 w-3" />
          </Button>

          <ReadAloudPlayer pairID={pairID} target={target} className="mt-1" />
        </div>
      )}
    </div>
  )
}

export default ReadAloudPlayerSection
