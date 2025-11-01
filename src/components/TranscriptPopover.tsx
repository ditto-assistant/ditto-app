import React from "react"
import { FileText } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"

interface TranscriptPopoverProps {
  transcript: string
}

const TranscriptPopover: React.FC<TranscriptPopoverProps> = ({
  transcript,
}) => {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 p-0"
          aria-label="Show transcript"
          title="Show transcript"
        >
          <FileText className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-96 p-0" align="end">
        <div className="p-4 border-b">
          <h3 className="font-semibold text-sm">Transcript</h3>
        </div>
        <ScrollArea className="h-96 p-4">
          <div className="text-sm text-foreground/90 whitespace-pre-wrap">
            {transcript}
          </div>
        </ScrollArea>
      </PopoverContent>
    </Popover>
  )
}

export default TranscriptPopover
