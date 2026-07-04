import { Flag } from "lucide-solid"
import { Component, createSignal, For } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FeedbackFlagReason } from "@/hooks/usePairFeedback"
import { cn } from "@/lib/utils"

interface FeedbackFlagDialogProps {
  open: boolean
  onSubmit: (reason: FeedbackFlagReason, details?: string) => Promise<boolean>
  onClose: () => void
}

const FLAG_REASON_OPTIONS: { value: FeedbackFlagReason; label: string }[] = [
  { value: "inappropriate", label: "Inappropriate" },
  { value: "harmful", label: "Harmful" },
  { value: "offensive", label: "Offensive" },
  { value: "other", label: "Other" },
]

const FeedbackFlagDialog: Component<FeedbackFlagDialogProps> = (props) => {
  const [selectedReason, setSelectedReason] =
    createSignal<FeedbackFlagReason>("inappropriate")
  const [details, setDetails] = createSignal("")
  const [isSubmitting, setIsSubmitting] = createSignal(false)

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      props.onClose()
      setDetails("")
      setSelectedReason("inappropriate")
    }
  }

  const handleSubmit = async () => {
    setIsSubmitting(true)
    try {
      const success = await props.onSubmit(selectedReason(), details())
      if (success) {
        setDetails("")
        setSelectedReason("inappropriate")
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={handleOpenChange}>
      <DialogContent class="max-w-sm sm:max-w-md">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2">
            <Flag class="h-5 w-5 text-(--status-warning)" />
            Report response
          </DialogTitle>
          <DialogDescription>
            Report content that may be inappropriate, harmful, or offensive.
          </DialogDescription>
        </DialogHeader>

        <div class="space-y-3 py-2">
          <div class="grid grid-cols-2 gap-2">
            <For each={FLAG_REASON_OPTIONS}>
              {(option) => (
                <Button
                  type="button"
                  variant={
                    selectedReason() === option.value ? "default" : "outline"
                  }
                  class={cn(
                    "justify-start",
                    selectedReason() === option.value &&
                      "bg-(--status-warning) text-(--status-warning-foreground) hover:bg-(--status-warning)/85"
                  )}
                  onClick={() => setSelectedReason(option.value)}
                  disabled={isSubmitting()}
                >
                  {option.label}
                </Button>
              )}
            </For>
          </div>

          <textarea
            class={cn(
              "w-full min-h-[100px] rounded-md border bg-background px-3 py-2 text-sm",
              "placeholder:text-muted-foreground focus:outline-none focus:ring-2",
              "focus:ring-ring focus:ring-offset-2 disabled:opacity-50",
              "resize-none"
            )}
            placeholder="Optional details"
            value={details()}
            onInput={(event) => setDetails(event.currentTarget.value)}
            disabled={isSubmitting()}
          />
        </div>

        <DialogFooter class="flex-row gap-2 sm:flex-row">
          <Button
            variant="outline"
            onClick={() => props.onClose()}
            disabled={isSubmitting()}
            class="flex-1"
          >
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={isSubmitting()}
            class="flex-1 bg-(--status-warning) text-(--status-warning-foreground) hover:bg-(--status-warning)/85"
          >
            {isSubmitting() ? "Submitting..." : "Submit report"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default FeedbackFlagDialog
