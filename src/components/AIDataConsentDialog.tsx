import { ShieldCheck } from "lucide-solid"
import type { AIDataConsentSurface } from "@/api/aiDataConsent"
import { AIDataConsentDetails } from "@/components/AIDataConsentDetails"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { T } from "@/i18n"
import { cn } from "@/lib/utils"

export { AIDataConsentDetails }

interface AIDataConsentDialogProps {
  open: boolean
  surface: AIDataConsentSurface
  isAccepting: boolean
  error: string | null
  acceptLabel?: string
  onAccept: () => void
  onCancel: () => void
}

export default function AIDataConsentDialog(props: AIDataConsentDialogProps) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open && !props.isAccepting) props.onCancel()
      }}
    >
      <DialogContent
        class="flex max-h-[calc(100dvh-1.5rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[560px]"
        style={{
          "max-height":
            "calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 1.5rem)",
        }}
      >
        <DialogHeader class="shrink-0 px-5 pb-3 pt-5 text-left sm:px-6 sm:pt-6">
          <div class="mb-2 flex h-10 w-10 items-center justify-center rounded-lg border bg-muted/50">
            <ShieldCheck class="h-5 w-5 text-primary" />
          </div>
          <DialogTitle>
            <T>Allow AI processing</T>
          </DialogTitle>
          <DialogDescription class="text-sm leading-6">
            <T>
              Ditto works by sending selected data to AI services when you ask
              it to respond, transcribe, speak, or use live voice.
            </T>
          </DialogDescription>
        </DialogHeader>

        <div
          class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4 sm:px-6"
          style={{ "-webkit-overflow-scrolling": "touch" }}
        >
          <AIDataConsentDetails error={props.error} />
        </div>

        <DialogFooter
          class={cn(
            "shrink-0 border-t bg-background px-5 pb-4 pt-3 sm:px-6",
            "sm:flex-row sm:justify-end"
          )}
          style={{
            "padding-bottom": "calc(1rem + env(safe-area-inset-bottom, 0px))",
          }}
        >
          <Button
            type="button"
            variant="outline"
            onClick={props.onCancel}
            disabled={props.isAccepting}
            class="w-full sm:w-auto"
          >
            <T>Not Now</T>
          </Button>
          <Button
            type="button"
            onClick={props.onAccept}
            disabled={props.isAccepting}
            class="w-full sm:w-auto"
          >
            {props.isAccepting ? (
              <T>Saving...</T>
            ) : (
              (props.acceptLabel ?? <T>Allow AI Processing</T>)
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
