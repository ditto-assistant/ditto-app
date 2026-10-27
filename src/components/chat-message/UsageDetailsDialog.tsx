import type { TokenUsage } from "@/api/LLM"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { T } from "@/i18n"
import { TokenUsageDisplay } from "./TokenUsageDisplay"

interface UsageDetailsDialogProps {
  open: boolean
  usage: TokenUsage
  onClose: () => void
  /** Where focus goes back to when the dialog closes: the ⋯ trigger. */
  returnFocus?: () => HTMLElement | undefined
}

/**
 * A reply's receipt: the model that answered, its tokens and its cost. It is
 * opened from the reply's ⋯ menu rather than shown under every reply, so the
 * conversation itself carries no running meter.
 */
export default function UsageDetailsDialog(props: UsageDetailsDialogProps) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent
        class="v2-message-dialog max-w-sm sm:max-w-md"
        data-testid="usage-details-dialog"
        onCloseAutoFocus={(event) => {
          const returnTarget = props.returnFocus?.()
          if (returnTarget?.isConnected) {
            event.preventDefault()
            returnTarget.focus({ preventScroll: true })
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <T>Usage details</T>
          </DialogTitle>
          <DialogDescription>
            <T>The model, tokens and cost behind this reply.</T>
          </DialogDescription>
        </DialogHeader>
        <TokenUsageDisplay usage={props.usage} detailsOnly />
      </DialogContent>
    </Dialog>
  )
}
