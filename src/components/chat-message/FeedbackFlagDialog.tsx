import { useMessageBack } from "./useMessageBack"
import { Flag } from "@/components/shell/AppIcons"
import { Component, createSignal, For, Show } from "solid-js"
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
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

interface FeedbackFlagDialogProps {
  open: boolean
  /** What is being reported. Defaults to a chat response. */
  title?: string
  /** Anything the reader should know before sending, e.g. what is shared. */
  note?: string
  onSubmit: (reason: FeedbackFlagReason, details?: string) => Promise<boolean>
  onClose: () => void
  /** Stable return target when opened from a menu item that unmounts. */
  returnFocus?: () => HTMLElement | undefined
}

const FLAG_REASON_OPTIONS: { value: FeedbackFlagReason; label: string }[] = [
  { value: "inappropriate", label: msg("Inappropriate") },
  { value: "harmful", label: msg("Harmful") },
  { value: "offensive", label: msg("Offensive") },
  { value: "other", label: msg("Other") },
]

const FeedbackFlagDialog: Component<FeedbackFlagDialogProps> = (props) => {
  useMessageBack(() => props.open)
  const t = useT()
  const [selectedReason, setSelectedReason] =
    createSignal<FeedbackFlagReason>("inappropriate")
  const [details, setDetails] = createSignal("")
  const [isSubmitting, setIsSubmitting] = createSignal(false)
  const [failed, setFailed] = createSignal(false)

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      props.onClose()
      setFailed(false)
      setDetails("")
      setSelectedReason("inappropriate")
    }
  }

  const handleSubmit = async () => {
    setIsSubmitting(true)
    setFailed(false)
    try {
      const success = await props.onSubmit(selectedReason(), details())
      if (success) {
        setDetails("")
        setSelectedReason("inappropriate")
      } else {
        setFailed(true)
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={handleOpenChange}>
      <DialogContent
        class="message-dialog max-w-sm sm:max-w-md"
        onCloseAutoFocus={(event) => {
          const target = props.returnFocus?.()
          if (target?.isConnected) {
            event.preventDefault()
            target.focus({ preventScroll: true })
          }
        }}
      >
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2">
            <Flag class="h-5 w-5 text-muted-foreground" />
            {props.title ?? <T>Report response</T>}
          </DialogTitle>
          <DialogDescription>
            <T>
              Report content that may be inappropriate, harmful, or offensive.
            </T>
            <Show when={props.note}> {props.note}</Show>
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
                  class="justify-start"
                  aria-pressed={
                    selectedReason() === option.value ? "true" : "false"
                  }
                  onClick={() => setSelectedReason(option.value)}
                  disabled={isSubmitting()}
                >
                  {t(option.label)}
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
            placeholder={t(msg("Optional details"))}
            value={details()}
            onInput={(event) => setDetails(event.currentTarget.value)}
            disabled={isSubmitting()}
          />
        </div>

        {/* The open dialog covers toasts, so it shows its own failure. */}
        <Show when={failed()}>
          <p role="alert" class="text-sm text-destructive">
            <T>Failed to submit report</T>
          </p>
        </Show>

        <DialogFooter class="flex-row gap-2 sm:flex-row">
          <Button
            variant="outline"
            onClick={() => {
              setFailed(false)
              props.onClose()
            }}
            disabled={isSubmitting()}
            class="flex-1"
          >
            <T>Cancel</T>
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={isSubmitting()}
            class="flex-1"
          >
            {isSubmitting() ? <T>Submitting...</T> : <T>Submit report</T>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default FeedbackFlagDialog
