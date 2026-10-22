import { KeyRound } from "@/components/v2/V2AppIcons"

import { V2AppMark } from "@/components/v2/V2Brand"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

interface ProviderKeyRecoveryDialogProps {
  open: boolean
  providerName: string
  onOpenChange: (open: boolean) => void
  onReconnect: () => void
}

export function ProviderKeyRecoveryDialog(
  props: ProviderKeyRecoveryDialogProps
) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        class="v2-message-dialog max-w-md gap-0 overflow-hidden rounded-3xl border p-0 shadow-2xl"
        hideCloseButton
        style={{
          background: "var(--v2-surface, var(--background))",
          "border-color": "var(--v2-line, var(--border))",
        }}
      >
        <div class="flex items-start gap-4 px-6 pb-5 pt-6">
          <div
            class="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border"
            style={{
              background: "var(--v2-raised, var(--card))",
              "border-color": "var(--v2-line, var(--border))",
            }}
            aria-hidden="true"
          >
            <V2AppMark class="h-7 w-7" />
          </div>

          <DialogHeader class="min-w-0 gap-1.5 text-left">
            <p class="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
              Ditto
            </p>
            <DialogTitle class="text-xl leading-tight">
              Reconnect {props.providerName}
            </DialogTitle>
            <DialogDescription class="max-w-[36ch] leading-5">
              This environment can see your saved key, but it can’t unlock it.
              Your message is back in the composer. Re-enter the key once to
              continue here.
            </DialogDescription>
          </DialogHeader>
        </div>

        <button
          type="button"
          class="v2-message-dialog-primary flex min-h-16 w-full items-center gap-3 border-y bg-foreground px-6 py-4 text-left text-background transition-opacity duration-200 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          style={{ "border-color": "var(--v2-line, var(--border))" }}
          onClick={props.onReconnect}
        >
          <KeyRound class="h-5 w-5 shrink-0" aria-hidden="true" />
          <span class="min-w-0">
            <strong class="block text-sm font-semibold">
              Re-enter {props.providerName} key
            </strong>
            <span class="mt-0.5 block text-xs opacity-70">
              Open the provider-key controls in Usage.
            </span>
          </span>
        </button>

        <div class="flex justify-end px-6 py-4">
          <Button
            type="button"
            variant="ghost"
            class="min-h-11 px-4"
            onClick={() => props.onOpenChange(false)}
          >
            Not now
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
