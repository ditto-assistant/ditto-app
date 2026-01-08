import { FileText } from "lucide-solid"
import { Component } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"

interface TranscriptPopoverProps {
  transcript: string
}

const TranscriptPopover: Component<TranscriptPopoverProps> = (props) => {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          class="h-8 w-8 p-0"
          aria-label="Show transcript"
          title="Show transcript"
        >
          <FileText class="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent class="w-96 p-0">
          <div class="p-4 border-b">
            <h3 class="font-semibold text-sm">Transcript</h3>
          </div>
          <ScrollArea class="h-96 p-4">
            <div class="text-sm text-foreground/90 whitespace-pre-wrap">
              {props.transcript}
            </div>
          </ScrollArea>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

export default TranscriptPopover
